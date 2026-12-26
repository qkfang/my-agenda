import { spawn } from "node:child_process";
import { connect, createClient } from "./auth.js";
import { tokenFile } from "./storage.js";

async function openBrowser(url: string): Promise<void> {
  console.log(`Sign in with your Hotmail account. If no browser opens, go to:\n\n${url}\n`);
  const [command, ...args] =
    process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] :
    process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

try {
  const client = createClient();
  // Fail before sign-in if the token storage cannot be reached.
  await tokenFile.read();
  console.log(`Connected ${await connect(client, tokenFile, openBrowser)}.`);
} catch (error) {
  console.error(`Could not connect: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
}
