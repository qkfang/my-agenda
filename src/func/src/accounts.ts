import { IntegrationError } from "./errors.js";

export const PROVIDERS = ["outlook", "microsoft365", "gmail"] as const;
export type Provider = typeof PROVIDERS[number];

export interface Account {
  /** Identifies the mailbox in blob names, Cosmos DB items and requests. */
  name: string;
  provider: Provider;
  clientId: string;
}

/** What a mailbox can be grouped as, to filter a large amount of mail: those to attend to, and the rest. */
export const GROUPS = ["Focus", "Spare"] as const;
export type Group = typeof GROUPS[number];

/** A mailbox in the config container. The address is saved for those added from the Control plane. */
export type SavedAccount = Account & { address?: string; group?: Group; addedAt?: string };

export interface AccountStore {
  list(): Promise<SavedAccount[]>;
  /** Returns false when the name is taken. */
  create(account: SavedAccount): Promise<boolean>;
  /** Adds the mailbox, or replaces the one with its name. */
  save(account: SavedAccount): Promise<void>;
}

/** Names starting with "_" are left for the app's own blobs. */
export function checkName(name: unknown): asserts name is string {
  if (typeof name !== "string" || !/^[a-z0-9-][a-z0-9_-]{0,39}$/.test(name)) {
    throw new IntegrationError(
      "A name needs 1-40 lowercase letters, digits, hyphens or underscores, and cannot start with an underscore.", 400);
  }
}

/** Saves a mailbox from a register script, keeping what else is known about one already there. */
export async function registerAccount(account: Account, store: AccountStore): Promise<void> {
  checkName(account.name);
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

export function parseGroup(value: unknown): Group {
  const group = GROUPS.find((item) => item === value);
  if (!group) throw new IntegrationError(`A group is one of: ${GROUPS.join(", ")}.`, 400);
  return group;
}

/** Puts a mailbox in a group, or with an empty one takes it out of its group. */
export async function setGroup(name: string, group: unknown, store: AccountStore): Promise<void> {
  const chosen = group === "" ? undefined : parseGroup(group);
  const { group: _, ...account } = findAccount(await store.list(), name) as SavedAccount;
  await store.save({ ...account, ...(chosen && { group: chosen }) });
}

/** Without a name, returns the only mailbox. */
export function findAccount(accounts: Account[], name?: string): Account {
  const account = name ? accounts.find((item) => item.name === name) : accounts.length === 1 ? accounts[0] : undefined;
  if (account) return account;
  if (!accounts.length) throw new IntegrationError("No mailbox is connected yet.", 404);
  const names = accounts.map((item) => item.name).join(", ");
  throw new IntegrationError(`Choose one of these mailboxes: ${names}.`, name ? 404 : 400);
}
