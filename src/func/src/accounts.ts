import { readFile } from "node:fs/promises";
import { IntegrationError } from "./errors.js";

export const PROVIDERS = ["outlook", "microsoft365", "gmail"] as const;
export type Provider = typeof PROVIDERS[number];

export interface Account {
  /** Identifies the mailbox in blob names, Cosmos DB items and requests. */
  name: string;
  provider: Provider;
  clientId: string;
}

const FILE = new URL("../data/accounts.json", import.meta.url);

export function parseAccounts(text: string): Account[] {
  const invalid = (reason: string) => new IntegrationError(`Invalid data/accounts.json: ${reason}.`, 500);
  let accounts: Account[];
  try {
    accounts = (JSON.parse(text) as { accounts: Account[] }).accounts;
  } catch {
    throw invalid("it is not JSON");
  }
  if (!Array.isArray(accounts) || accounts.length === 0) throw invalid("\"accounts\" must list a mailbox");
  const names = new Set<string>();
  for (const account of accounts) {
    if (!/^[a-z0-9-]{1,40}$/.test(account?.name ?? "")) {
      throw invalid("each name needs 1-40 lowercase letters, digits or hyphens");
    }
    if (names.has(account.name)) throw invalid(`the name "${account.name}" is used twice`);
    names.add(account.name);
    if (!PROVIDERS.includes(account.provider)) {
      throw invalid(`"${account.name}" needs a provider: ${PROVIDERS.join(", ")}`);
    }
    if (typeof account.clientId !== "string" || !account.clientId) throw invalid(`"${account.name}" needs a clientId`);
  }
  return accounts;
}

export async function loadAccounts(): Promise<Account[]> {
  return parseAccounts(await readFile(FILE, "utf8"));
}

/** A mailbox added from the Control plane, kept in the config container. */
export type AddedAccount = Account & { address: string };

export interface AccountStore {
  list(): Promise<AddedAccount[]>;
  /** Returns false when the name is taken. */
  create(account: AddedAccount): Promise<boolean>;
}

/** The published list, then the mailboxes added since. A published name wins. */
export function mergeAccounts(listed: Account[], added: Account[]): Account[] {
  return [...listed, ...added.filter(({ name }) => !listed.some((account) => account.name === name))];
}

/** Without a name, returns the only mailbox. */
export function findAccount(accounts: Account[], name?: string): Account {
  const account = name ? accounts.find((item) => item.name === name) : accounts.length === 1 ? accounts[0] : undefined;
  if (account) return account;
  const names = accounts.map((item) => item.name).join(", ");
  throw new IntegrationError(`Choose one of these mailboxes: ${names}.`, name ? 404 : 400);
}
