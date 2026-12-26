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
    await store.save({ ...base, address, emails, events, lastFetchedAt: pulledAt });
  }
}

/** Every configured mailbox, including those never pulled. Removed mailboxes are left out. */
export function listMailboxes(accounts: Account[], statuses: MailboxStatus[]) {
  return accounts.map(({ name, provider }) => {
    const status = statuses.find((item) => item.id === name);
    const { address, lastFetchedAt, lastAttemptAt, lastError, emails, events } = status ?? {};
    return { name, provider, address, lastFetchedAt, lastAttemptAt, lastError, emails, events };
  });
}
