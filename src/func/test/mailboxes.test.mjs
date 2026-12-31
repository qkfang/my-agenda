import assert from "node:assert/strict";
import { test } from "node:test";
import { listMailboxes, recordPull, recordSpamPull } from "../dist/mailboxes.js";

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

test("spam and mailbox pulls keep each other's result", async () => {
  const store = memoryStore();
  const success = { pulledAt: "2026-12-26T00:00:00.000Z", address: "me@hotmail.com", emails: 2, events: 3 };

  await recordPull(home, success, store);
  await recordSpamPull(home, { pulledAt: "2026-12-26T01:00:00.000Z", emails: 9 }, store);
  await recordSpamPull(home, { error: "Sign in again." }, store);
  await recordPull(home, { ...success, emails: 4 }, store);

  const status = store.saved.get("home");
  assert.deepEqual([status.emails, status.lastFetchedAt], [4, success.pulledAt]);
  assert.deepEqual(status.spam,
    { lastFetchedAt: "2026-12-26T01:00:00.000Z", emails: 9, lastError: "Sign in again." });
  assert.ok(!("lastError" in status));
});

test("lists every configured mailbox, without removed ones or database fields", async () => {
  const listed = listMailboxes([{ ...home, group: "Focus" }, work], [
    { id: "work", type: "mailbox", provider: "microsoft365", lastError: "No sign-in.", _etag: "x" },
    { id: "removed", type: "mailbox", provider: "gmail" },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(listed)), [
    { name: "home", provider: "outlook", group: "Focus", scopes: ["Email", "Calendar", "Task"] },
    { name: "work", provider: "microsoft365", scopes: ["Email", "Calendar"], lastError: "No sign-in." },
  ]);
});

test("forgets what was noted of a scope that is turned off", () => {
  const [listed] = listMailboxes([{ ...home, scopes: ["Calendar"] }], [{
    id: "home", emails: 2, events: 3, spam: { emails: 1 }, tasks: { lastError: "No access to tasks." },
  }]);

  assert.deepEqual(JSON.parse(JSON.stringify(listed)),
    { name: "home", provider: "outlook", scopes: ["Calendar"], events: 3 });
});
