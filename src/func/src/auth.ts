import { randomBytes } from "node:crypto";
import {
  AuthError, CryptoProvider, InteractionRequiredAuthError, PublicClientApplication, ResponseMode,
} from "@azure/msal-node";
import type { IPublicClientApplication } from "@azure/msal-node";
import { allows, scopesOf } from "./accounts.js";
import type { Account, Scope } from "./accounts.js";
import { IntegrationError } from "./errors.js";
import type { TextFile } from "./storage.js";

type Chosen = Pick<Account, "provider" | "scopes">;

const GRAPH_SCOPE = "https://graph.microsoft.com/";
const graphScopes = (account: Chosen, names: Partial<Record<Scope, string>>) =>
  scopesOf(account).flatMap((scope) => names[scope] ? [GRAPH_SCOPE + names[scope]] : []);

/** What a pull asks for, so sign-ins made before write access keep working. */
export const readScopes = (account: Chosen) =>
  graphScopes(account, { Email: "Mail.Read", Calendar: "Calendars.Read" });
/** What an action asks for. Neither permission can send mail. */
export const writeScopes = (account: Chosen) =>
  graphScopes(account, { Email: "Mail.ReadWrite", Calendar: "Calendars.ReadWrite" });

/** What the tasks of an Outlook mailbox ask for, apart, so a sign-in without it still reads mail. */
export const TASK_SCOPES = [`${GRAPH_SCOPE}Tasks.ReadWrite`];

/** What every sign-in asks for, the "General" scope. */
const GENERAL_SCOPES = ["openid", "profile", "offline_access"];
const ALL: Chosen = { provider: "outlook" };

/** What a sign-in asks for. */
export const signInScopes = (account: Chosen) => [
  ...GENERAL_SCOPES, ...readScopes(account), ...writeScopes(account), ...(allows(account, "Task") ? TASK_SCOPES : []),
];

export function createClient({ clientId, provider }: Pick<Account, "clientId" | "provider">): PublicClientApplication {
  const tenant = provider === "microsoft365" ? "organizations" : "consumers";
  return new PublicClientApplication({
    auth: { clientId, authority: `https://login.microsoftonline.com/${tenant}` },
  });
}

/** Signs in through the browser with authorization code + PKCE and stores the tokens. */
export async function connect(
  client: IPublicClientApplication,
  file: TextFile,
  openBrowser: (url: string) => Promise<void>,
  scopes = signInScopes(ALL),
): Promise<string> {
  const { account } = await client.acquireTokenInteractive({
    scopes,
    prompt: "select_account",
    openBrowser,
    successTemplate: "Sign-in finished. You can close this tab and return to the terminal.",
    errorTemplate: "Sign-in failed. Return to the terminal for details.",
  });
  if (!account) throw new Error("Microsoft did not return an account.");
  await file.write(client.getTokenCache().serialize());
  return account.username;
}

/** Where Microsoft returns to. It also refuses any address not registered for the app. */
export function parseRedirectUri(value: unknown): string {
  if (typeof value !== "string" || !/^(http:\/\/localhost(:\d{1,5})?|https:\/\/[a-z0-9.-]+)\/$/.test(value)) {
    throw new IntegrationError("Sign in from this site's https or http://localhost address.", 400);
  }
  return value;
}

export type SignInReply = { code: string; verifier: string; redirectUri: string };

/**
 * The first half of a sign-in made in the web app: the Microsoft page to open, and what the
 * browser must keep to finish. Only the browser that started can finish, as it holds the verifier.
 */
export async function startSignIn(
  client: IPublicClientApplication, redirectUri: string, address?: string, scopes = signInScopes(ALL),
) {
  const { verifier, challenge } = await new CryptoProvider().generatePkceCodes();
  const state = randomBytes(24).toString("base64url");
  const url = await client.getAuthCodeUrl({
    scopes,
    redirectUri,
    codeChallenge: challenge,
    codeChallengeMethod: "S256",
    state,
    // A fragment is never sent to a server, so the code stays in the browser until it is posted.
    responseMode: ResponseMode.FRAGMENT,
    // Renewing goes to the mailbox's account; a first sign-in asks which one.
    ...(address ? { loginHint: address } : { prompt: "select_account" }),
  });
  return { url, state, verifier };
}

/** Exchanges the code for tokens and saves them, unless another account than `expected` signed in. */
export async function finishSignIn(
  client: IPublicClientApplication, file: TextFile, { code, verifier, redirectUri }: SignInReply, expected?: string,
  scopes = signInScopes(ALL),
): Promise<string> {
  let result;
  try {
    result = await client.acquireTokenByCode({
      code, codeVerifier: verifier, redirectUri, scopes,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      throw new IntegrationError("Microsoft did not accept the sign-in. Start it again.", 400);
    }
    throw error;
  }
  const address = result.account?.username;
  if (!address) throw new IntegrationError("Microsoft did not return an account.", 502);
  // Another account would file its mail under this mailbox's name.
  if (expected && address.toLowerCase() !== expected.toLowerCase()) {
    throw new IntegrationError(`You signed in as ${address}, but this mailbox is ${expected}. Nothing was changed.`, 409);
  }
  await file.write(client.getTokenCache().serialize());
  return address;
}

export async function getAccessToken(
  client: IPublicClientApplication, file: TextFile, name: string, scopes = readScopes(ALL),
): Promise<{ token: string; address: string }> {
  const saved = await file.read();
  if (!saved) throw reconnect(name, "is not connected yet");
  const cache = client.getTokenCache();
  cache.deserialize(saved);
  const [account] = await cache.getAllAccounts();
  if (!account) throw reconnect(name, "has an empty saved sign-in");
  try {
    const { accessToken } = await client.acquireTokenSilent({ account, scopes });
    // Each refresh returns a newer refresh token; saving it keeps the sign-in alive.
    const updated = cache.serialize();
    if (updated !== saved) await file.write(updated);
    return { token: accessToken, address: account.username };
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError ||
        (error instanceof AuthError && error.errorCode === "invalid_grant")) {
      throw reconnect(name, scopes.every((scope) => scope.endsWith(".Read")) ? "has a sign-in that expired or was revoked"
        : `has not allowed ${scopes === TASK_SCOPES ? "access to tasks" : "changes"} yet, or its sign-in expired`);
    }
    throw error;
  }
}

export function reconnect(name: string, reason: string, how = "Choose Sign in on the Control plane."): IntegrationError {
  return new IntegrationError(`Mailbox "${name}" ${reason}. ${how}`, 409);
}
