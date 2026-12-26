import type { Account } from "./accounts.js";
import { createClient, getAccessToken } from "./auth.js";
import { getGoogleToken, pullGoogle } from "./google.js";
import { pullSnapshot } from "./graph.js";
import { saveItems, toItems } from "./items.js";
import { itemStore, snapshotFile, tokenFile } from "./storage.js";

async function read(account: Account) {
  const file = tokenFile(account.name);
  if (account.provider === "gmail") {
    const { token, address } = await getGoogleToken(account.clientId, file, account.name);
    return { address, snapshot: await pullGoogle(token) };
  }
  const { token, address } = await getAccessToken(createClient(account), file, account.name);
  return { address, snapshot: await pullSnapshot(token) };
}

export async function pullAccount(account: Account) {
  const { address, snapshot } = await read(account);
  const store = itemStore();
  const mailbox = { name: account.name, provider: account.provider, address };
  const items = store && await saveItems(toItems(snapshot, mailbox), store);
  await snapshotFile(account.name).write(JSON.stringify(snapshot));
  return {
    account: account.name,
    ...(items && { items }),
    pulledAt: snapshot.pulledAt,
    emails: snapshot.emails.length,
    calendars: snapshot.calendars.length,
    events: snapshot.calendars.reduce((sum, calendar) => sum + calendar.events.length, 0),
  };
}
