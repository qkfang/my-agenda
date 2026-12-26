import { app } from "@azure/functions";
import type { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { DefaultAzureCredential } from "@azure/identity";
import { findAccount, loadAccounts, mergeAccounts } from "./accounts.js";
import type { Account } from "./accounts.js";
import { parseAction, text, withCalendar } from "./actions.js";
import { parseTriage, readTriage, startTriage } from "./agent.js";
import type { AgentService } from "./agent.js";
import { openChat, parseChat, sendChat } from "./assistant.js";
import { createClient, finishSignIn, parseRedirectUri, startSignIn } from "./auth.js";
import { configuredColors, parseColors } from "./colors.js";
import { IntegrationError } from "./errors.js";
import { finishGoogleSignIn, parseWebClient, startGoogleSignIn } from "./google.js";
import { parseMailRange, parseSpam } from "./graph.js";
import type { MailRange } from "./graph.js";
import { listMailboxes, recordPull, recordSpamPull } from "./mailboxes.js";
import type { StatusStore } from "./mailboxes.js";
import { openMailbox, pullAccount, pullSpamAccount } from "./pull.js";
import { addMailbox, newMailbox } from "./newMailbox.js";
import { decide, enqueue, parseDecision, parseRequester, runAction, runFromFeed, runWaiting, waitForAction } from "./queue.js";
import type { QueuedAction, Worker } from "./queue.js";
import {
  accountStore, actionStore, chatStore, colorStore, googleClientFile, itemStore, snapshotFile, spamStore, statusStore,
  tokenFile,
} from "./storage.js";
import type { TextFile } from "./storage.js";
import { labelSpam, parseSpamLabel } from "./spam.js";

const headers = { "Cache-Control": "no-store" };

// Library errors can quote tokens or mailbox content, so only their type is logged.
function report(error: unknown, context: InvocationContext, account?: string): IntegrationError {
  const safe = error instanceof IntegrationError
    ? error
    : new IntegrationError("The mail integration failed; check its configuration and logs.", 500);
  context.error(safe.message, { account, errorType: error instanceof Error ? error.name : "Unknown" });
  return safe;
}

/** The status is only for display, so failing to save it does not fail the pull. */
async function record(account: Account, save: (store: StatusStore) => Promise<void>, context: InvocationContext) {
  try {
    const store = statusStore();
    if (store) await save(store);
  } catch (error) {
    report(error, context, account.name);
  }
}

/** Every mailbox: those published in data/accounts.json and those added from the Control plane. */
async function allAccounts() {
  return mergeAccounts(await loadAccounts(), await accountStore()?.list() ?? []);
}

/** Pulls each mailbox in turn, so one broken sign-in does not stop the others. */
async function pull(accounts: Account[], context: InvocationContext, range?: MailRange, spam = false) {
  const results: object[] = [];
  const failures: IntegrationError[] = [];
  for (const account of accounts) {
    try {
      if (spam) {
        const result = await pullSpamAccount(account, range);
        await record(account, (store) => recordSpamPull(account, result, store), context);
        results.push(result);
      } else {
        const result = await pullAccount(account, range);
        await record(account, (store) => recordPull(account, result, store), context);
        results.push(result);
      }
    } catch (error) {
      const safe = report(error, context, account.name);
      failures.push(safe);
      const note = spam ? recordSpamPull : recordPull;
      await record(account, (store) => note(account, { error: safe.message }, store), context);
      results.push({ account: account.name, error: safe.message });
    }
  }
  return { results, failures };
}

function http(handler: (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit>) {
  return async (request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> => {
    try {
      const response = await handler(request, context);
      return { ...response, headers: { ...headers, ...response.headers } };
    } catch (error) {
      const safe = report(error, context);
      return { status: safe.status, headers, jsonBody: { error: safe.message } };
    }
  };
}

function stores() {
  const queue = actionStore();
  const items = itemStore();
  if (!queue || !items) throw new IntegrationError("Cosmos DB is not configured.", 500);
  return { queue, items, spam: spamStore() };
}

function worker(context: InvocationContext): Worker {
  const { queue, items, spam } = stores();
  const open = async (name: string) => openMailbox(findAccount(await allAccounts(), name), true);
  return { queue, store: items, spam, open, report: (error) => report(error, context) };
}

/** The result of an approved change for the web app, waiting briefly if a worker is still on it. */
async function outcome(id: string): Promise<HttpResponseInit> {
  const { queue, items } = stores();
  const action = await waitForAction(id, queue);
  if (action?.status === "failed") {
    return { status: action.errorStatus ?? 500, jsonBody: { action, error: action.error } };
  }
  if (action?.status !== "done") return { status: 202, jsonBody: { action } };
  if (["delete", "deleteSpam", "reportPhishing"].includes(action.action.action)) {
    return { jsonBody: { action, deleted: true } };
  }
  if (action.action.action === "draft") return { jsonBody: { action, drafted: true } };
  return { jsonBody: { action, item: await items.read(action.itemId!, action.action.type) } };
}

const requestBody = (request: HttpRequest) => request.json().catch(() => undefined);

app.http("mailPull", {
  route: "pull",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request, context) => {
    // The body can say which emails to read; the hourly pull and an empty request read the latest.
    const body = await requestBody(request);
    const range = parseMailRange(body);
    const spam = parseSpam(body);
    const accounts = await allAccounts();
    const name = request.query.get("account");
    const { results, failures } = await pull(name ? [findAccount(accounts, name)] : accounts, context, range, spam);
    const status = failures.length === results.length ? failures[0]!.status : 200;
    return { status, jsonBody: { accounts: results } };
  }),
});

app.http("mailMailboxes", {
  route: "mailboxes",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async () => {
    const statuses = await statusStore()?.list() ?? [];
    return { jsonBody: listMailboxes(await allAccounts(), statuses) };
  }),
});

// POST saves the Control plane's changes. The web app reads the config container itself, and uses GET
// only until the colors are first saved.
app.http("mailColors", {
  route: "colors",
  methods: ["GET", "POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const store = colorStore();
    if (!store) throw new IntegrationError("Cosmos DB is not configured.", 500);
    if (request.method === "GET") return { jsonBody: await configuredColors(store) };
    const colors = parseColors(await requestBody(request));
    await store.save(colors);
    return { jsonBody: colors };
  }),
});

async function googleClient() {
  const json = await googleClientFile().read();
  return json === undefined ? undefined : parseWebClient(json);
}

/**
 * A Control plane sign-in: to a listed mailbox, with the address it signed in as before, or when the
 * request names a "provider", to one being added.
 */
async function signInRequest(request: HttpRequest) {
  const body = (await requestBody(request) ?? {}) as Record<string, unknown>;
  const redirectUri = parseRedirectUri(body.redirectUri);
  const accounts = await allAccounts();
  if (body.provider !== undefined) {
    const google = body.provider === "gmail" ? await googleClient() : undefined;
    return { body, redirectUri, accounts, google, added: newMailbox(body, accounts, google?.clientId) };
  }
  const account = findAccount(accounts, text(body.account, "account", 40));
  const google = account.provider === "gmail" ? await googleClient() : undefined;
  // A refresh token only works with the client that made it, and the script's is another one.
  if (account.provider === "gmail" && google?.clientId !== account.clientId) {
    throw new IntegrationError(`Sign in to this mailbox with .\\script\\register-gmail.ps1 -Name ${account.name}.`, 400);
  }
  const address = (await statusStore()?.read(account.name))?.address;
  return { body, redirectUri, accounts, google, account, address };
}

app.http("mailConnect", {
  route: "connect",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const { added, account, google, redirectUri, address } = await signInRequest(request);
    const mailbox = added ?? account;
    return {
      jsonBody: mailbox.provider === "gmail"
        ? startGoogleSignIn(mailbox.clientId, redirectUri, address)
        : await startSignIn(createClient(mailbox), redirectUri, address),
    };
  }),
});

app.http("mailConnectFinish", {
  route: "connect/finish",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const { body, added, account, accounts, google, redirectUri, address } = await signInRequest(request);
    const reply = { code: text(body.code, "code", 8000), verifier: text(body.verifier, "verifier", 128, 43), redirectUri };
    const finish = (mailbox: Pick<Account, "clientId" | "provider">, file: TextFile, expected?: string) =>
      mailbox.provider === "gmail"
        ? finishGoogleSignIn(mailbox.clientId, google!.clientSecret, file, reply, expected)
        : finishSignIn(createClient(mailbox), file, reply, expected);
    if (!added) return { jsonBody: { address: await finish(account, tokenFile(account.name), address) } };
    const store = accountStore();
    const statuses = statusStore();
    if (!store || !statuses) throw new IntegrationError("Cosmos DB is not configured.", 500);
    // Held until the address shows what the mailbox is called.
    let signIn = "";
    const held = { read: async () => undefined, write: async (value: string) => { signIn = value; } };
    const signedIn = await finish(added, held);
    const name = await addMailbox(added, { address: signedIn, signIn },
      { accounts, statuses: await statuses.list(), store, tokenFile });
    return { jsonBody: { account: name, address: signedIn } };
  }),
});

app.http("mailSnapshot", {
  route: "snapshot",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async (request) => {
    const account = findAccount(await allAccounts(), request.query.get("account") ?? undefined);
    const body = await snapshotFile(account.name).read();
    if (body === undefined) throw new IntegrationError("No snapshot yet; run a pull first.", 404);
    return { body, headers: { "Content-Type": "application/json" } };
  }),
});

app.http("mailOptions", {
  route: "options",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async (request) => {
    const account = findAccount(await allAccounts(), request.query.get("account") ?? undefined);
    const { writer } = await openMailbox(account, false);
    const [folders, calendars] = await Promise.all([writer.folders(), writer.calendars()]);
    return { jsonBody: { folders, calendars } };
  }),
});

// Read when an email is opened; only the plain text is saved.
app.http("mailBody", {
  route: "body",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async (request) => {
    const account = findAccount(await allAccounts(), request.query.get("account") ?? undefined);
    const id = text(request.query.get("id"), "id", 1024);
    const { writer } = await openMailbox(account, false);
    return { jsonBody: { html: await writer.html(id) } };
  }),
});

// Changes from the web app, which has already signed the user in.
app.http("mailActions", {
  route: "actions",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request, context) => {
    const action = parseAction(await requestBody(request));
    const { id } = await enqueue(action, { source: "web" }, stores());
    // Immediate: run now, not when the change feed reports it.
    await runAction(id, worker(context));
    return outcome(id);
  }),
});

// Changes suggested by agents. Give an agent this function's own key, so it cannot approve them.
app.http("mailProposals", {
  route: "proposals",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const body = await requestBody(request);
    const open = async (name: string) => openMailbox(findAccount(await allAccounts(), name), false);
    const action = parseAction(await withCalendar(body, open));
    const requester = parseRequester(body);
    if (action.action === "create" || action.action === "draft") findAccount(await allAccounts(), action.mailbox);
    return { status: 202, jsonBody: { action: await enqueue(action, requester, stores()) } };
  }),
});

app.http("mailDecisions", {
  route: "decisions",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request, context) => {
    const { id, decision } = parseDecision(await requestBody(request));
    const action = await decide(id, decision, stores().queue);
    if (decision === "reject") return { jsonBody: { action } };
    if (decision === "retry") await runAction(id, worker(context));
    return outcome(id);
  }),
});

let credential: DefaultAzureCredential | undefined;

function agentService(setting = "AGENT_ENDPOINT"): AgentService {
  const endpoint = process.env[setting];
  if (!endpoint) throw new IntegrationError("The agent is not configured. Run deploy.ps1.", 501);
  credential ??= new DefaultAzureCredential();
  const azure = credential;
  return { endpoint, token: async () => (await azure.getToken("https://ai.azure.com/.default")).token };
}

const agentSetting = (task: string | null) => task === "spam" ? "SPAM_AGENT_ENDPOINT" : "AGENT_ENDPOINT";

app.http("mailTriage", {
  route: "triage",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const triage = parseTriage(await requestBody(request));
    if (triage.filter.mailbox) findAccount(await allAccounts(), triage.filter.mailbox);
    return { status: 202, jsonBody: await startTriage(triage, agentService(agentSetting(triage.task))) };
  }),
});

app.http("mailTriageStatus", {
  route: "triage/{id}",
  methods: ["GET"],
  authLevel: "function",
  // A run is only known to the agent that was asked for it.
  handler: http(async (request) => ({
    jsonBody: await readTriage(request.params.id ?? "", agentService(agentSetting(request.query.get("task")))),
  })),
});

// Labels from the spam agent. It is given this function's own key, which can do nothing else.
app.http("mailSpamLabels", {
  route: "spam-labels",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const label = parseSpamLabel(await requestBody(request));
    const store = spamStore();
    if (!store) throw new IntegrationError("The spam container is not set up. Run deploy.ps1.", 500);
    await labelSpam(label, store);
    return { jsonBody: { id: label.id, label: label.label } };
  }),
});

function chatDependencies() {
  const chats = chatStore();
  const queue = actionStore();
  if (!chats || !queue) throw new IntegrationError("Chats are not set up. Run deploy.ps1.", 500);
  return { chats, queue, agent: () => agentService("ASSISTANT_AGENT_ENDPOINT") };
}

app.http("mailChats", {
  route: "chat",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async () => ({ jsonBody: await chatDependencies().chats.list() })),
});

app.http("mailChat", {
  route: "chat",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const chat = parseChat(await requestBody(request));
    return { status: 202, jsonBody: await sendChat(chat, chatDependencies()) };
  }),
});

app.http("mailChatStatus", {
  route: "chat/{id}",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async (request) => ({ jsonBody: await openChat(request.params.id ?? "", chatDependencies()) })),
});

// The worker: Cosmos DB's change feed calls it when queued actions are added or changed.
app.cosmosDB("mailActionFeed", {
  connection: "COSMOS_CONNECTION",
  databaseName: "%COSMOS_DATABASE%",
  containerName: "%COSMOS_ACTIONS_CONTAINER%",
  leaseContainerName: "leases",
  feedPollDelay: 1000,
  handler: async (documents: unknown[], context: InvocationContext) => {
    try {
      await runFromFeed(documents as QueuedAction[], worker(context));
    } catch (error) {
      // The feed moves on; the timer below picks up anything still approved.
      report(error, context);
    }
  },
});

app.timer("mailActionSweep", {
  schedule: "0 */5 * * * *",
  handler: async (_timer, context) => {
    if (actionStore() && itemStore()) await runWaiting(worker(context));
  },
});

app.timer("mailScheduledPull", {
  schedule: "0 0 * * * *",
  handler: async (_timer, context) => {
    const { results, failures } = await pull(await allAccounts(), context);
    context.log("Mail pull finished.", results);
    if (failures[0]) throw failures[0];
  },
});
