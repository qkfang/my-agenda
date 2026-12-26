// For the register scripts. Prints the saved mailboxes, after saving the one given as <name> <provider> <clientId>.
import { registerAccount } from "./accounts.js";
import type { Provider } from "./accounts.js";
import { accountStore } from "./storage.js";

try {
  const store = accountStore();
  if (!store) throw new Error("Set COSMOS_ENDPOINT, COSMOS_DATABASE and COSMOS_CONFIG_CONTAINER.");
  const [name, provider, clientId] = process.argv.slice(2);
  if (name) await registerAccount({ name, provider: provider as Provider, clientId: clientId ?? "" }, store);
  console.log(JSON.stringify(await store.list()));
} catch (error) {
  console.error(error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
}
