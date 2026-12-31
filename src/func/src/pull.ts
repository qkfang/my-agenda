import { allows } from "./accounts.js";
import type { Account, Scope } from "./accounts.js";
import { createClient, getAccessToken, readScopes, TASK_SCOPES, writeScopes } from "./auth.js";
import { IntegrationError } from "./errors.js";
import { getGoogleToken, pullGoogle, pullGoogleSpam } from "./google.js";
import { googleWriter } from "./googleWriter.js";
import { pullSnapshot, pullSpam } from "./graph.js";
import type { MailRange } from "./graph.js";
import { graphWriter } from "./graphWriter.js";
import { markOrphans, saveItems, toItems } from "./items.js";
import type { AgendaItem } from "./items.js";
import { itemStore, snapshotFile, spamStore, taskStore, tokenFile } from "./storage.js";
import { graphTasks, syncTasks } from "./tasks.js";

function checkScope(account: Account, scope: Scope) {
  if (allows(account, scope)) return;
  throw new IntegrationError(`Mailbox "${account.name}" has ${scope} turned off. ` +
    "To use it, tick it on the Control plane, then choose Sign in.", 400);
}

async function signIn(account: Account, scopes = readScopes(account)) {
  const file = tokenFile(account.name);
  // A Google refresh token carries every permission given at sign-in.
  return account.provider === "gmail"
    ? getGoogleToken(account.clientId, file, account.name)
    : getAccessToken(createClient(account), file, account.name, scopes);
}

const writerFor = (account: Account, token: string) =>
  account.provider === "gmail" ? googleWriter(token) : graphWriter(token);

/** A writer for listing folders and calendars, or with write access, for changing them. */
export async function openMailbox(account: Account, write: boolean, scope: "Email" | "Calendar") {
  checkScope(account, scope);
  const { token, address } = await signIn(account, write ? writeScopes(account) : undefined);
  const mailbox = { name: account.name, provider: account.provider, address };
  return { writer: writerFor(account, token), mailbox };
}

/** A writer for a mailbox's tasks. */
export async function openTaskMailbox(account: Account) {
  if (account.provider !== "outlook") {
    throw new IntegrationError("Tasks are only for Outlook and Hotmail mailboxes.", 400);
  }
  checkScope(account, "Task");
  const { token, address } = await signIn(account, TASK_SCOPES);
  const mailbox = { name: account.name, provider: account.provider, address };
  return { writer: graphTasks(token), mailbox };
}

/** Saves a mailbox's tasks in their own container. */
export async function pullTaskAccount(account: Account) {
  const store = taskStore();
  if (!store) throw new IntegrationError("The tasks container is not set up. Run deploy.ps1.", 500);
  const { writer, mailbox } = await openTaskMailbox(account);
  return { account: account.name, address: mailbox.address, ...await syncTasks(mailbox, writer, store) };
}

/** Reads a mailbox's spam into its own container, so it stays out of the agenda and from the agent. */
export async function pullSpamAccount(account: Account, range?: MailRange) {
  const store = spamStore();
  if (!store) throw new IntegrationError("The spam container is not set up. Run deploy.ps1.", 500);
  const { token, address } = await signIn(account);
  const { pulledAt, emails } = await (account.provider === "gmail"
    ? pullGoogleSpam(token, {}, range)
    : pullSpam(token, {}, range));
  const mailbox = { name: account.name, provider: account.provider, address };
  const items = await saveItems(toItems({ pulledAt, emails, calendars: [] }, mailbox), store);
  return { account: account.name, address, items, pulledAt, emails: emails.length };
}

export async function pullAccount(account: Account, range?: MailRange, added?: AgendaItem[]) {
  const { token, address } = await signIn(account);
  const read = { email: allows(account, "Email"), calendar: allows(account, "Calendar") };
  const snapshot = await (account.provider === "gmail"
    ? pullGoogle(token, {}, range, read)
    : pullSnapshot(token, {}, range, read));
  const store = itemStore();
  const mailbox = { name: account.name, provider: account.provider, address };
  const items = store && {
    ...await saveItems(toItems(snapshot, mailbox), store, added),
    // Without the calendars, no saved event is listed, and that says nothing about it.
    orphaned: read.calendar
      ? await markOrphans(snapshot, mailbox, store, writerFor(account, token).findEvent) : 0,
  };
  await snapshotFile(account.name).write(JSON.stringify(snapshot));
  return {
    account: account.name,
    address,
    ...(items && { items }),
    pulledAt: snapshot.pulledAt,
    emails: snapshot.emails.length,
    calendars: snapshot.calendars.length,
    events: snapshot.calendars.reduce((sum, calendar) => sum + calendar.events.length, 0),
  };
}
