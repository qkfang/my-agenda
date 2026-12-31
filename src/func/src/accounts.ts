import { IntegrationError } from "./errors.js";

export const PROVIDERS = ["outlook", "microsoft365", "gmail"] as const;
export type Provider = typeof PROVIDERS[number];

/** What a mailbox's sign-in can be allowed to use, besides "General": who signed in, which every one has. */
export const SCOPES = ["Email", "Calendar", "Task"] as const;
export type Scope = typeof SCOPES[number];

export interface Account {
  /** Identifies the mailbox in blob names, Cosmos DB items and requests. */
  name: string;
  provider: Provider;
  clientId: string;
  /** The chosen scopes. Left out for all that the provider has. */
  scopes?: Scope[];
}

/** Tasks are Microsoft To Do, which only personal Microsoft accounts are asked for. */
const providerScopes = (provider: Provider): readonly Scope[] =>
  provider === "outlook" ? SCOPES : SCOPES.filter((scope) => scope !== "Task");

export function scopesOf({ provider, scopes }: Pick<Account, "provider" | "scopes">): Scope[] {
  return providerScopes(provider).filter((scope) => !scopes || scopes.includes(scope));
}

export const allows = (account: Pick<Account, "provider" | "scopes">, scope: Scope) =>
  scopesOf(account).includes(scope);

/** Whether a pull of this folder has anything to read from the mailbox. */
export function pulls(account: Account, folder: "inbox" | "spam" | "tasks"): boolean {
  if (folder === "tasks") return allows(account, "Task");
  return allows(account, "Email") || (folder === "inbox" && allows(account, "Calendar"));
}

/** A list or comma-separated text of scopes. "General" may be among them, as every sign-in has it. */
export function parseScopes(value: unknown, provider: Provider): Scope[] {
  const list = typeof value === "string" ? value.split(",") : value;
  const names = Array.isArray(list)
    ? list.map((each) => String(each).trim()).filter((each) => each && each !== "General") : undefined;
  const offered = providerScopes(provider);
  if (!names || names.some((name) => !offered.includes(name as Scope))) {
    throw new IntegrationError(`The scopes of a ${provider} mailbox are: General, ${offered.join(", ")}.`, 400);
  }
  return offered.filter((scope) => names.includes(scope));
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

/** Chooses what a mailbox is used for. A scope it has not allowed yet needs a new sign-in. */
export async function setScopes(name: string, value: unknown, store: AccountStore): Promise<Scope[]> {
  const account = findAccount(await store.list(), name) as SavedAccount;
  const scopes = parseScopes(value, account.provider);
  await store.save({ ...account, scopes });
  return scopes;
}

/** Without a name, returns the only mailbox. */
export function findAccount(accounts: Account[], name?: string): Account {
  const account = name ? accounts.find((item) => item.name === name) : accounts.length === 1 ? accounts[0] : undefined;
  if (account) return account;
  if (!accounts.length) throw new IntegrationError("No mailbox is connected yet.", 404);
  const names = accounts.map((item) => item.name).join(", ");
  throw new IntegrationError(`Choose one of these mailboxes: ${names}.`, name ? 404 : 400);
}
