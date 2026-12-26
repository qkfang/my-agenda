import { AuthError, InteractionRequiredAuthError, PublicClientApplication } from "@azure/msal-node";
import type { IPublicClientApplication } from "@azure/msal-node";
import { IntegrationError } from "./errors.js";
import type { TextFile } from "./storage.js";

export const SCOPES = [
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Calendars.Read",
];

export function createClient(clientId = process.env.HOTMAIL_CLIENT_ID): PublicClientApplication {
  if (!clientId) throw new IntegrationError("HOTMAIL_CLIENT_ID is not configured.", 500);
  return new PublicClientApplication({
    auth: { clientId, authority: "https://login.microsoftonline.com/consumers" },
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
    successTemplate: "Hotmail sign-in finished. You can close this tab and return to the terminal.",
    errorTemplate: "Hotmail sign-in failed. Return to the terminal for details.",
  });
  if (!account) throw new Error("Microsoft did not return an account.");
  await file.write(client.getTokenCache().serialize());
  return account.username;
}

export async function getAccessToken(client: IPublicClientApplication, file: TextFile): Promise<string> {
  const saved = await file.read();
  if (!saved) throw reconnect("Hotmail is not connected yet");
  const cache = client.getTokenCache();
  cache.deserialize(saved);
  const [account] = await cache.getAllAccounts();
  if (!account) throw reconnect("The saved Hotmail sign-in is empty");
  try {
    const { accessToken } = await client.acquireTokenSilent({ account, scopes: SCOPES });
    // Each refresh returns a newer refresh token; saving it keeps the sign-in alive.
    const updated = cache.serialize();
    if (updated !== saved) await file.write(updated);
    return accessToken;
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError ||
        (error instanceof AuthError && error.errorCode === "invalid_grant")) {
      throw reconnect("The Hotmail sign-in expired or was revoked");
    }
    throw error;
  }
}

function reconnect(reason: string): IntegrationError {
  return new IntegrationError(`${reason}. Run "npm run connect" to sign in.`, 409);
}
