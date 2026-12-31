import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { findAccount, scopesOf } from "./accounts.js";
import { connect, createClient, signInScopes } from "./auth.js";
import { connectGoogle } from "./google.js";
import { accountStore, tokenFile } from "./storage.js";

async function openBrowser(url: string): Promise<void> {
  console.log(`Sign in in your browser. If none opens, go to:\n\n${url}\n`);
  const [command, ...args] =
    process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] :
    process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

async function googleSecret(): Promise<string> {
  if (process.env.GOOGLE_CLIENT_SECRET) return process.env.GOOGLE_CLIENT_SECRET;
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const secret = (await input.question("Google OAuth client secret: ")).trim();
    if (!secret) throw new Error("A client secret is required.");
    return secret;
  } finally {
    input.close();
  }
}

try {
  const store = accountStore();
  if (!store) throw new Error("Set COSMOS_ENDPOINT, COSMOS_DATABASE and COSMOS_CONFIG_CONTAINER.");
  const account = findAccount(await store.list(), process.argv[2]);
  const file = tokenFile(account.name);
  // Fail before sign-in if the token storage cannot be reached.
  await file.read();
  console.log(`Connecting mailbox "${account.name}" (${account.provider}).`);
  const address = account.provider === "gmail"
    ? await connectGoogle(account.clientId, await googleSecret(), file, openBrowser, {}, scopesOf(account))
    : await connect(createClient(account), file, openBrowser, signInScopes(account));
  console.log(`Connected ${address} as "${account.name}".`);
} catch (error) {
  console.error(`Could not connect: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
}
