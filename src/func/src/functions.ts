import { app } from "@azure/functions";
import type { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { DefaultAzureCredential } from "@azure/identity";
import { findAccount, loadAccounts, mergeAccounts } from "./accounts.js";
import type { Account } from "./accounts.js";
import { parseAction, text } from "./actions.js";
import { parseTriage, readTriage, startTriage } from "./agent.js";
import type { AgentService } from "./agent.js";
import { createClient, finishSignIn, parseRedirectUri, startSignIn } from "./auth.js";
import { IntegrationError } from "./errors.js";
import { parseMailRange } from "./graph.js";
import type { MailRange } from "./graph.js";
import { listMailboxes, recordPull } from "./mailboxes.js";
import type { PullOutcome } from "./mailboxes.js";
import { openMailbox, pullAccount } from "./pull.js";
import { addMailbox, newMailbox } from "./newMailbox.js";
import { decide, enqueue, parseDecision, parseRequester, runAction, runFromFeed, runWaiting, waitForAction } from "./queue.js";
import type { QueuedAction, Worker } from "./queue.js";
import { accountStore, actionStore, itemStore, snapshotFile, statusStore, tokenFile } from "./storage.js";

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
async function record(account: Account, outcome: PullOutcome, context: InvocationContext) {
  try {
    const store = statusStore();
    if (store) await recordPull(account, outcome, store);
  } catch (error) {
    report(error, context, account.name);
  }
}

/** Every mailbox: those published in data/accounts.json and those added from the Control plane. */
async function allAccounts() {
  return mergeAccounts(await loadAccounts(), await accountStore()?.list() ?? []);
}

/** Pulls each mailbox in turn, so one broken sign-in does not stop the others. */
async function pull(accounts: Account[], context: InvocationContext, range?: MailRange) {
  const results: object[] = [];
  const failures: IntegrationError[] = [];
  for (const account of accounts) {
    try {
      const result = await pullAccount(account, range);
      await record(account, result, context);
      results.push(result);
    } catch (error) {
      const safe = report(error, context, account.name);
      failures.push(safe);
      await record(account, { error: safe.message }, context);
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
  return { queue, items };
}

function worker(context: InvocationContext): Worker {
  const { queue, items } = stores();
  const open = async (name: string) => openMailbox(findAccount(await allAccounts(), name), true);
  return { queue, store: items, open, report: (error) => report(error, context) };
}

/** The result of an approved change for the web app, waiting briefly if a worker is still on it. */
async function outcome(id: string): Promise<HttpResponseInit> {
  const { queue, items } = stores();
  const action = await waitForAction(id, queue);
  if (action?.status === "failed") {
    return { status: action.errorStatus ?? 500, jsonBody: { action, error: action.error } };
  }
  if (action?.status !== "done") return { status: 202, jsonBody: { action } };
  if (action.action.action === "delete") return { jsonBody: { action, deleted: true } };
  return { jsonBody: { action, item: await items.read(action.itemId!, action.action.type) } };
}

const requestBody = (request: HttpRequest) => request.json().catch(() => undefined);

app.http("mailPull", {
  route: "pull",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request, context) => {
    // The body can say which emails to read; the hourly pull and an empty request read the latest.
    const range = parseMailRange(await requestBody(request));
    const accounts = await allAccounts();
    const name = request.query.get("account");
    const { results, failures } = await pull(name ? [findAccount(accounts, name)] : accounts, context, range);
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

/**
 * A Control plane sign-in: to a listed mailbox, with the address it signed in as before, or when the
 * request names a "provider", to one being added.
 */
async function signInRequest(request: HttpRequest) {
  const body = (await requestBody(request) ?? {}) as Record<string, unknown>;
  const redirectUri = parseRedirectUri(body.redirectUri);
  const accounts = await allAccounts();
  if (body.provider !== undefined) return { body, redirectUri, accounts, added: newMailbox(body, accounts) };
  const account = findAccount(accounts, text(body.account, "account", 40));
  if (account.provider === "gmail") {
    throw new IntegrationError(`Sign in to Gmail with .\\script\\register-gmail.ps1 -Name ${account.name}.`, 400);
  }
  const address = (await statusStore()?.read(account.name))?.address;
  return { body, redirectUri, accounts, account, address };
}

app.http("mailConnect", {
  route: "connect",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const { added, account, redirectUri, address } = await signInRequest(request);
    return { jsonBody: await startSignIn(createClient(added ?? account), redirectUri, address) };
  }),
});

app.http("mailConnectFinish", {
  route: "connect/finish",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const { body, added, account, accounts, redirectUri, address } = await signInRequest(request);
    const reply = { code: text(body.code, "code", 8000), verifier: text(body.verifier, "verifier", 128, 43), redirectUri };
    if (!added) {
      const file = tokenFile(account.name);
      return { jsonBody: { address: await finishSignIn(createClient(account), file, reply, address) } };
    }
    const store = accountStore();
    const statuses = statusStore();
    if (!store || !statuses) throw new IntegrationError("Cosmos DB is not configured.", 500);
    // Held until the address shows what the mailbox is called.
    let signIn = "";
    const held = { read: async () => undefined, write: async (value: string) => { signIn = value; } };
    const signedIn = await finishSignIn(createClient(added), held, reply);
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
    const action = parseAction(body);
    const requester = parseRequester(body);
    if (action.action === "create") findAccount(await allAccounts(), action.mailbox);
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

function agentService(): AgentService {
  const endpoint = process.env.AGENT_ENDPOINT;
  if (!endpoint) throw new IntegrationError("The email agent is not configured.", 501);
  credential ??= new DefaultAzureCredential();
  const azure = credential;
  return { endpoint, token: async () => (await azure.getToken("https://ai.azure.com/.default")).token };
}

app.http("mailTriage", {
  route: "triage",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request) => {
    const triage = parseTriage(await requestBody(request));
    if (triage.filter.mailbox) findAccount(await allAccounts(), triage.filter.mailbox);
    return { status: 202, jsonBody: await startTriage(triage, agentService()) };
  }),
});

app.http("mailTriageStatus", {
  route: "triage/{id}",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async (request) => ({ jsonBody: await readTriage(request.params.id ?? "", agentService()) })),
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
