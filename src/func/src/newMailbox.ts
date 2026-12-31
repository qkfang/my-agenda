// Adds a mailbox from the Control plane: what it needs before the sign-in, and saving it after.
import { checkName, parseScopes, PROVIDERS } from "./accounts.js";
import type { Account, AccountStore, Provider, SavedAccount, Scope } from "./accounts.js";
import { IntegrationError } from "./errors.js";
import type { MailboxStatus } from "./mailboxes.js";
import type { TextFile } from "./storage.js";

export type NewMailbox = { provider: Provider; clientId: string; name?: string; scopes?: Scope[] };

/** Checks the request before the user is sent to sign in. */
export function newMailbox(
  { provider: requested, name, scopes: chosen }: Record<string, unknown>, accounts: Account[], googleClientId?: string,
): NewMailbox {
  const provider = PROVIDERS.find((item) => item === requested);
  if (!provider) throw new IntegrationError("Choose an account type.", 400);
  // All Microsoft mailboxes of one type share an app registration, which only the register script can create.
  const clientId = provider === "gmail"
    ? googleClientId
    : accounts.find((account) => account.provider === provider)?.clientId;
  if (!clientId) {
    const script = provider === "outlook" ? "register-outlook.ps1" : "register-m365.ps1";
    throw new IntegrationError(provider === "gmail"
      ? "Gmail sign-in is not set up: save a Google OAuth client in Key Vault first (see README, Mailboxes)."
      : `Add the first mailbox of this type with .\\script\\${script}.`, 400);
  }
  const mailbox = { provider, clientId, ...(chosen !== undefined && { scopes: parseScopes(chosen, provider) }) };
  if (name === undefined || name === "") return mailbox;
  checkName(name);
  if (accounts.some((account) => account.name === name)) {
    throw new IntegrationError(`There is already a mailbox named "${name}".`, 409);
  }
  return { ...mailbox, name };
}

/** For example "hotmail-jo" for jo@hotmail.com, numbered if that is taken. */
export function mailboxName(address: string, accounts: Account[]): string {
  const [local = "", domain = ""] = address.toLowerCase().split("@");
  const base = `${domain.split(".")[0]}-${local}`.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "mailbox";
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? "" : `-${number}`;
    const name = base.slice(0, 40 - suffix.length).replace(/-$/, "") + suffix;
    if (!accounts.some((account) => account.name === name)) return name;
  }
}

/** Saves a mailbox that has just signed in, and returns its name. */
export async function addMailbox(
  { provider, clientId, name, scopes }: NewMailbox,
  { address, signIn }: { address: string; signIn: string },
  { accounts, statuses, store, tokenFile }: {
    accounts: SavedAccount[];
    statuses: MailboxStatus[];
    store: AccountStore;
    tokenFile(name: string): TextFile;
  },
): Promise<string> {
  // The same address under two names would save every email and event twice.
  const same = (other?: string) => other?.toLowerCase() === address.toLowerCase();
  // A Microsoft account can use a Gmail address, which is a separate mailbox from the Gmail one.
  const existing = accounts.find((account) => (account.provider === "gmail") === (provider === "gmail") &&
    (same(account.address) || same(statuses.find((status) => status.id === account.name)?.address)));
  if (existing) throw new IntegrationError(`${address} is already connected as "${existing.name}".`, 409);

  const account = {
    name: name ?? mailboxName(address, accounts), provider, clientId, address, ...(scopes && { scopes }),
  };
  // The record claims the name first, so another mailbox's sign-in is never overwritten.
  if (!await store.create(account)) {
    throw new IntegrationError(`There is already a mailbox named "${account.name}".`, 409);
  }
  await tokenFile(account.name).write(signIn);
  return account.name;
}
