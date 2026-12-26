import { AuthError, InteractionRequiredAuthError, PublicClientApplication } from "@azure/msal-node";
import type { IPublicClientApplication } from "@azure/msal-node";
import type { Account } from "./accounts.js";
import { IntegrationError } from "./errors.js";
import type { TextFile } from "./storage.js";

export const SCOPES = [
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Calendars.Read",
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
): Promise<string> {
  const { account } = await client.acquireTokenInteractive({
    scopes: SCOPES,
    prompt: "select_account",
    openBrowser,
    successTemplate: "Sign-in finished. You can close this tab and return to the terminal.",
    errorTemplate: "Sign-in failed. Return to the terminal for details.",
  });
  if (!account) throw new Error("Microsoft did not return an account.");
  await file.write(client.getTokenCache().serialize());
  return account.username;
}

export async function getAccessToken(
  client: IPublicClientApplication, file: TextFile, name: string,
): Promise<{ token: string; address: string }> {
  const saved = await file.read();
  if (!saved) throw reconnect(name, "is not connected yet");
  const cache = client.getTokenCache();
  cache.deserialize(saved);
  const [account] = await cache.getAllAccounts();
  if (!account) throw reconnect(name, "has an empty saved sign-in");
  try {
    const { accessToken } = await client.acquireTokenSilent({ account, scopes: SCOPES });
    // Each refresh returns a newer refresh token; saving it keeps the sign-in alive.
    const updated = cache.serialize();
    if (updated !== saved) await file.write(updated);
    return { token: accessToken, address: account.username };
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError ||
        (error instanceof AuthError && error.errorCode === "invalid_grant")) {
      throw reconnect(name, "has a sign-in that expired or was revoked");
    }
    throw error;
  }
}

export function reconnect(name: string, reason: string): IntegrationError {
  return new IntegrationError(`Mailbox "${name}" ${reason}. Run "npm run connect -- ${name}" to sign in.`, 409);
}
