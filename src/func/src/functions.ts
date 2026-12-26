import { app } from "@azure/functions";
import type { HttpResponseInit, InvocationContext } from "@azure/functions";
import { createClient, getAccessToken } from "./auth.js";
import { IntegrationError } from "./errors.js";
import { pullSnapshot } from "./graph.js";
import { saveItems, toItems } from "./items.js";
import { itemStore, snapshotFile, tokenFile } from "./storage.js";

const headers = { "Cache-Control": "no-store" };

async function pull() {
  const snapshot = await pullSnapshot(await getAccessToken(createClient(), tokenFile));
  const store = itemStore();
  const items = store && await saveItems(toItems(snapshot), store);
  await snapshotFile.write(JSON.stringify(snapshot));
  return {
    ...(items && { items }),
    pulledAt: snapshot.pulledAt,
    emails: snapshot.emails.length,
    calendars: snapshot.calendars.length,
    events: snapshot.calendars.reduce((sum, calendar) => sum + calendar.events.length, 0),
  };
}

// Library errors can quote tokens or mailbox content, so only their type is logged.
function report(error: unknown, context: InvocationContext): IntegrationError {
  const safe = error instanceof IntegrationError
    ? error
    : new IntegrationError("The Hotmail integration failed; check its configuration and logs.", 500);
  context.error(safe.message, { errorType: error instanceof Error ? error.name : "Unknown" });
  return safe;
}

function http(handler: () => Promise<HttpResponseInit>) {
  return async (_request: unknown, context: InvocationContext): Promise<HttpResponseInit> => {
    try {
      const response = await handler();
      return { ...response, headers: { ...headers, ...response.headers } };
    } catch (error) {
      const safe = report(error, context);
      return { status: safe.status, headers, jsonBody: { error: safe.message } };
    }
  };
}

app.http("hotmailPull", {
  route: "hotmail/pull",
  methods: ["POST"],
  authLevel: "function",
  handler: http(async () => ({ jsonBody: await pull() })),
});

app.http("hotmailSnapshot", {
  route: "hotmail/snapshot",
  methods: ["GET"],
  authLevel: "function",
  handler: http(async () => {
    const body = await snapshotFile.read();
    if (body === undefined) throw new IntegrationError("No snapshot yet; run a pull first.", 404);
    return { body, headers: { "Content-Type": "application/json" } };
  }),
});

app.timer("hotmailScheduledPull", {
  schedule: "0 0 * * * *",
  handler: async (_timer, context) => {
    try {
      context.log("Hotmail snapshot saved.", await pull());
    } catch (error) {
      throw report(error, context);
    }
  },
});
