import assert from "node:assert/strict";
import { test } from "node:test";
import { SecretClient } from "@azure/keyvault-secrets";
import { containerStore, tokenFile } from "../dist/storage.js";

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

test("gives every mailbox name its own valid secret name", async (t) => {
  process.env.MAIL_KEY_VAULT_URL = "https://kv.vault.azure.net";
  t.after(() => delete process.env.MAIL_KEY_VAULT_URL);
  const secrets = [];
  t.mock.method(SecretClient.prototype, "setSecret", async (name) => { secrets.push(name); });

  const names = ["my-box", "my--box", "my-0box", "my_box", "my__box", "my_-box", "my-_box", "my_0box", "a_".repeat(20)];
  for (const name of names) await tokenFile(name).write("{}");
  assert.deepEqual([secrets[0], secrets[3]], ["mail-auth-my-box", "mailbox-auth-my--box"]);
  assert.equal(new Set(secrets).size, names.length);
  for (const secret of secrets) assert.match(secret, /^[a-z0-9-]{1,127}$/);
});

test("does not treat a refused Key Vault read as a missing sign-in", async (t) => {
  process.env.MAIL_KEY_VAULT_URL = "https://kv.vault.azure.net";
  t.after(() => delete process.env.MAIL_KEY_VAULT_URL);
  t.mock.method(SecretClient.prototype, "getSecret", async () => {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  });
  await assert.rejects(tokenFile("home").read(), /Forbidden/);
});

test("an item leaves its container only once its copy is archived, and never overwrites another copy", async () => {
  const at = "2026-12-26T05:00:00.000Z";
  const item = { id: "a", type: "email", data: { subject: "Prize", body: "Click here" } };
  const copies = new Map();
  const archive = { items: { upsert: async (copy) => { copies.set(copy.id, copy); } } };
  const container = (id) => {
    const saved = new Set([item.id]);
    return { id, saved, item: (itemId) => ({ delete: async () => {
      if (!saved.delete(itemId)) throw Object.assign(new Error("Not found"), { code: 404 });
    } }) };
  };
  const events = container("events");
  const spam = container("spam");

  const failing = { items: { upsert: async () => { throw new Error("Unavailable"); } } };
  await assert.rejects(containerStore(spam, failing).archive(item, at), /Unavailable/);
  assert.equal(spam.saved.size, 1);

  for (const from of [events, spam, spam]) await containerStore(from, archive).archive(item, at);
  assert.deepEqual([events.saved.size, spam.saved.size], [0, 0]);
  assert.deepEqual([...copies.values()].map(({ id, ...copy }) => copy), ["events", "spam"].map((archivedFrom) =>
    ({ type: "email", data: item.data, itemId: "a", archivedFrom, deletedAt: at })));
  assert.equal(containerStore(spam).archive, undefined);
});
