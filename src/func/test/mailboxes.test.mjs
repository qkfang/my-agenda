import assert from "node:assert/strict";
import { test } from "node:test";
import { listMailboxes, recordPull } from "../dist/mailboxes.js";

const home = { name: "home", provider: "outlook", clientId: "c" };
const work = { name: "work", provider: "microsoft365", clientId: "c" };

function memoryStore() {
  const saved = new Map();
  return {
    saved,
    read: async (name) => saved.get(name),
    list: async () => [...saved.values()],
    save: async (status) => { saved.set(status.id, status); },
  };
}

test("a failed pull keeps the last fetch, and a later success clears the error", async () => {
  const store = memoryStore();
  const success = (pulledAt) => ({ pulledAt, address: "me@hotmail.com", emails: 2, events: 3 });

  await recordPull(home, success("2026-12-26T00:00:00.000Z"), store);
  await recordPull(home, { error: "Sign in again." }, store, new Date("2026-12-26T01:00:00Z"));
  assert.deepEqual(store.saved.get("home"), {
    id: "home", type: "mailbox", provider: "outlook", address: "me@hotmail.com", emails: 2, events: 3,
    lastFetchedAt: "2026-12-26T00:00:00.000Z", lastAttemptAt: "2026-12-26T01:00:00.000Z", lastError: "Sign in again.",
  });

  await recordPull(home, success("2026-12-26T02:00:00.000Z"), store);
  assert.equal(store.saved.get("home").lastFetchedAt, "2026-12-26T02:00:00.000Z");
  assert.ok(!("lastError" in store.saved.get("home")));
});

test("lists every configured mailbox, without removed ones or database fields", async () => {
  const listed = listMailboxes([home, work], [
    { id: "work", type: "mailbox", provider: "microsoft365", lastError: "No sign-in.", _etag: "x" },
    { id: "removed", type: "mailbox", provider: "gmail" },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(listed)), [
    { name: "home", provider: "outlook" },
    { name: "work", provider: "microsoft365", lastError: "No sign-in." },
  ]);
});
