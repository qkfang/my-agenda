import { scopesOf } from "./accounts.js";
import type { Account, Provider, SavedAccount } from "./accounts.js";

/** One item in the config container: how the last pull of a mailbox went. */
export type MailboxStatus = {
  /** The account name in the config container. */
  id: string;
  type: "mailbox";
  provider: Provider;
  /** The address that signed in at the last successful pull. */
  address?: string;
  /** When the last successful pull started, in UTC. */
  lastFetchedAt?: string;
  lastAttemptAt: string;
  /** Why the last pull failed; left out after a successful one. */
  lastError?: string;
  emails?: number;
  events?: number;
  /** The same for the last pull of the spam folder, which is separate. */
  spam?: { lastFetchedAt?: string; lastError?: string; emails?: number };
  /** The same for the last pull of the tasks. */
  tasks?: { lastFetchedAt?: string; lastError?: string; count?: number };
};

export interface StatusStore {
  read(name: string): Promise<MailboxStatus | undefined>;
  list(): Promise<MailboxStatus[]>;
  save(status: MailboxStatus): Promise<void>;
}

export type PullOutcome =
  | { pulledAt: string; address: string; emails: number; events: number }
  | { error: string };

export async function recordPull(account: Account, outcome: PullOutcome, store: StatusStore, now = new Date()) {
  const base = { id: account.name, type: "mailbox" as const, provider: account.provider, lastAttemptAt: now.toISOString() };
  if ("error" in outcome) {
    // A failure keeps the time and counts of the last successful pull.
    const { lastError: _, ...previous } = await store.read(account.name) ?? {} as Partial<MailboxStatus>;
    await store.save({ ...previous, ...base, lastError: outcome.error });
  } else {
    const { pulledAt, address, emails, events } = outcome;
    const { spam, tasks } = await store.read(account.name) ?? {};
    await store.save({
      ...base, address, emails, events, lastFetchedAt: pulledAt, ...(spam && { spam }), ...(tasks && { tasks }),
    });
  }
}

/** Notes a spam pull, leaving what is known about the pulls of the mailbox. */
export async function recordSpamPull(
  account: Account, outcome: { pulledAt: string; emails: number } | { error: string },
  store: StatusStore, now = new Date(),
) {
  const status = await store.read(account.name) ??
    { id: account.name, type: "mailbox" as const, provider: account.provider, lastAttemptAt: now.toISOString() };
  const { lastError: _, ...previous } = status.spam ?? {};
  const spam = "error" in outcome
    ? { ...previous, lastError: outcome.error }
    : { lastFetchedAt: outcome.pulledAt, emails: outcome.emails };
  await store.save({ ...status, spam });
}

/** Notes a task pull, leaving what is known about the pulls of the mailbox. */
export async function recordTaskPull(
  account: Account, outcome: { pulledAt: string; tasks: number } | { error: string },
  store: StatusStore, now = new Date(),
) {
  const status = await store.read(account.name) ??
    { id: account.name, type: "mailbox" as const, provider: account.provider, lastAttemptAt: now.toISOString() };
  const { lastError: _, ...previous } = status.tasks ?? {};
  const tasks = "error" in outcome
    ? { ...previous, lastError: outcome.error }
    : { lastFetchedAt: outcome.pulledAt, count: outcome.tasks };
  await store.save({ ...status, tasks });
}

/**
 * Every configured mailbox, including those never pulled. Removed mailboxes are left out, as is
 * what was known of a scope since turned off.
 */
export function listMailboxes(accounts: SavedAccount[], statuses: MailboxStatus[]) {
  return accounts.map((account) => {
    const { name, provider, group } = account;
    const status = statuses.find((item) => item.id === name);
    const { address, lastFetchedAt, lastAttemptAt, lastError, emails, events, spam, tasks } = status ?? {};
    const scopes = scopesOf(account);
    const email = scopes.includes("Email");
    const calendar = scopes.includes("Calendar");
    return {
      name, provider, group, scopes, address, lastFetchedAt, lastAttemptAt,
      lastError: email || calendar ? lastError : undefined,
      emails: email ? emails : undefined,
      events: calendar ? events : undefined,
      spam: email ? spam : undefined,
      tasks: scopes.includes("Task") ? tasks : undefined,
    };
  });
}
