import { app } from "@azure/functions";
import type { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { findAccount, loadAccounts } from "./accounts.js";
import type { Account } from "./accounts.js";
import { IntegrationError } from "./errors.js";
import { pullAccount } from "./pull.js";
import { snapshotFile } from "./storage.js";

const headers = { "Cache-Control": "no-store" };

// Library errors can quote tokens or mailbox content, so only their type is logged.
function report(error: unknown, context: InvocationContext, account?: string): IntegrationError {
  const safe = error instanceof IntegrationError
    ? error
    : new IntegrationError("The mail integration failed; check its configuration and logs.", 500);
  context.error(safe.message, { account, errorType: error instanceof Error ? error.name : "Unknown" });
  return safe;
}

/** Pulls each mailbox in turn, so one broken sign-in does not stop the others. */
async function pull(accounts: Account[], context: InvocationContext) {
  const results: object[] = [];
  const failures: IntegrationError[] = [];
  for (const account of accounts) {
    try {
      results.push(await pullAccount(account));
    } catch (error) {
      const safe = report(error, context, account.name);
      failures.push(safe);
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

app.http("mailPull", {
  route: "pull",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async (request, context) => {
    const accounts = await loadAccounts();
    const name = request.query.get("account");
    const { results, failures } = await pull(name ? [findAccount(accounts, name)] : accounts, context);
    const status = failures.length === results.length ? failures[0]!.status : 200;
    return { status, jsonBody: { accounts: results } };
  }),
});

app.http("mailSnapshot", {
  route: "snapshot",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async (request) => {
    const account = findAccount(await loadAccounts(), request.query.get("account") ?? undefined);
    const body = await snapshotFile(account.name).read();
    if (body === undefined) throw new IntegrationError("No snapshot yet; run a pull first.", 404);
    return { body, headers: { "Content-Type": "application/json" } };
  }),
});

app.timer("mailScheduledPull", {
  schedule: "0 0 * * * *",
  handler: async (_timer, context) => {
    const { results, failures } = await pull(await loadAccounts(), context);
    context.log("Mail pull finished.", results);
    if (failures[0]) throw failures[0];
  },
});
