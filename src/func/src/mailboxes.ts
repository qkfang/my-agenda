import type { Account, Provider } from "./accounts.js";

/** One item in the config container: how the last pull of a mailbox went. */
export type MailboxStatus = {
  /** The account name in data/accounts.json. */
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
  /** The same for the last pull of the junk folder, which is separate. */
  junk?: { lastFetchedAt?: string; lastError?: string; emails?: number };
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
    const junk = (await store.read(account.name))?.junk;
    await store.save({ ...base, address, emails, events, lastFetchedAt: pulledAt, ...(junk && { junk }) });
  }
}

/** Notes a junk pull, leaving what is known about the pulls of the mailbox. */
export async function recordJunkPull(
  account: Account, outcome: { pulledAt: string; emails: number } | { error: string },
  store: StatusStore, now = new Date(),
) {
  const status = await store.read(account.name) ??
    { id: account.name, type: "mailbox" as const, provider: account.provider, lastAttemptAt: now.toISOString() };
  const { lastError: _, ...previous } = status.junk ?? {};
  const junk = "error" in outcome
    ? { ...previous, lastError: outcome.error }
    : { lastFetchedAt: outcome.pulledAt, emails: outcome.emails };
  await store.save({ ...status, junk });
}

/** Every configured mailbox, including those never pulled. Removed mailboxes are left out. */
export function listMailboxes(accounts: Account[], statuses: MailboxStatus[]) {
  return accounts.map(({ name, provider }) => {
    const status = statuses.find((item) => item.id === name);
    const { address, lastFetchedAt, lastAttemptAt, lastError, emails, events, junk } = status ?? {};
    return { name, provider, address, lastFetchedAt, lastAttemptAt, lastError, emails, events, junk };
  });
}
