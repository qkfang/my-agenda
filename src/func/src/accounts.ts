import { IntegrationError } from "./errors.js";

export const PROVIDERS = ["outlook", "microsoft365", "gmail"] as const;
export type Provider = typeof PROVIDERS[number];

export interface Account {
  /** Identifies the mailbox in blob names, Cosmos DB items and requests. */
  name: string;
  provider: Provider;
  clientId: string;
}

/** A mailbox in the config container. The address is saved for those added from the Control plane. */
export type SavedAccount = Account & { address?: string };

export interface AccountStore {
  list(): Promise<SavedAccount[]>;
  /** Returns false when the name is taken. */
  create(account: SavedAccount): Promise<boolean>;
  /** Adds the mailbox, or replaces the one with its name. */
  save(account: SavedAccount): Promise<void>;
}

/** Saves a mailbox from a register script, keeping what else is known about one already there. */
export async function registerAccount(account: Account, store: AccountStore): Promise<void> {
  if (!/^[a-z0-9-]{1,40}$/.test(account.name)) {
    throw new IntegrationError("A name needs 1-40 lowercase letters, digits or hyphens.", 400);
  }
  if (!PROVIDERS.includes(account.provider)) {
    throw new IntegrationError(`A provider is one of: ${PROVIDERS.join(", ")}.`, 400);
  }
  if (!account.clientId) throw new IntegrationError("A client ID is required.", 400);
  const existing = (await store.list()).find(({ name }) => name === account.name);
  if (existing && existing.provider !== account.provider) {
    throw new IntegrationError(`Mailbox "${account.name}" is already saved as ${existing.provider}.`, 409);
  }
  if (existing?.clientId !== account.clientId) await store.save({ ...existing, ...account });
}

/** Without a name, returns the only mailbox. */
export function findAccount(accounts: Account[], name?: string): Account {
  const account = name ? accounts.find((item) => item.name === name) : accounts.length === 1 ? accounts[0] : undefined;
  if (account) return account;
  if (!accounts.length) throw new IntegrationError("No mailbox is connected yet.", 404);
  const names = accounts.map((item) => item.name).join(", ");
  throw new IntegrationError(`Choose one of these mailboxes: ${names}.`, name ? 404 : 400);
}
