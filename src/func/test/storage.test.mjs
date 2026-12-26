import assert from "node:assert/strict";
import { test } from "node:test";
import { SecretClient } from "@azure/keyvault-secrets";
import { tokenFile } from "../dist/storage.js";

test("keeps a mailbox's sign-in as one Key Vault secret", async (t) => {
  process.env.MAIL_KEY_VAULT_URL = "https://kv.vault.azure.net";
  t.after(() => delete process.env.MAIL_KEY_VAULT_URL);
  const secrets = new Map();
  t.mock.method(SecretClient.prototype, "getSecret", async (name) => {
    if (secrets.has(name)) return { value: secrets.get(name) };
    throw Object.assign(new Error("SecretNotFound"), { statusCode: 404 });
  });
  t.mock.method(SecretClient.prototype, "setSecret", async (name, value) => { secrets.set(name, value); });

  const file = tokenFile("home");
  assert.equal(await file.read(), undefined);
  await file.write('{"a":1}');
  assert.deepEqual([...secrets], [["mail-auth-home", '{"a":1}']]);
  assert.equal(await file.read(), '{"a":1}');
});

test("does not treat a refused Key Vault read as a missing sign-in", async (t) => {
  process.env.MAIL_KEY_VAULT_URL = "https://kv.vault.azure.net";
  t.after(() => delete process.env.MAIL_KEY_VAULT_URL);
  t.mock.method(SecretClient.prototype, "getSecret", async () => {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  });
  await assert.rejects(tokenFile("home").read(), /Forbidden/);
});
