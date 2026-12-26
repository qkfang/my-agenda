import assert from "node:assert/strict";
import { test } from "node:test";
import { saveItems, toItems } from "../dist/items.js";

const snapshot = (pulledAt, subject = "Lunch") => ({
  pulledAt,
  emails: [{ id: "AAk/a?b#c", receivedAt: "2026-12-25T10:00:00Z", subject: "Hi", body: "x".repeat(500_000) }],
  calendars: [{ id: "c1", name: "Family", events: [{ id: "e1", start: "2026-12-27T01:00:00Z", subject }] }],
});
const mailbox = { name: "home", provider: "outlook", address: "me@hotmail.com" };

function memoryStore() {
  const saved = new Map();
  return {
    saved,
    read: async (id) => saved.get(id),
    create: async (item) => !saved.has(item.id) && Boolean(saved.set(item.id, item)),
    replace: async (item) => { saved.set(item.id, item); },
  };
}

test("turns emails and calendar events into items with a safe ID, mailbox, type, source and times", () => {
  const [email, event] = toItems(snapshot("2026-12-26T00:00:00Z"), mailbox);

  assert.match(email.id, /^[0-9a-f]{64}$/);
  assert.deepEqual([email.type, email.source, email.sourceId, email.dateTime],
    ["email", "outlook", "AAk/a?b#c", "2026-12-25T10:00:00Z"]);
  assert.deepEqual(email.mailbox, mailbox);
  // The same source ID in another mailbox is a different item.
  assert.notEqual(toItems(snapshot("2026-12-26T00:00:00Z"), { ...mailbox, name: "work" })[0].id, email.id);
  assert.equal(email.data.body.length, 400_000);
  assert.deepEqual([event.type, event.dateTime, event.fetchedAt],
    ["calendar", "2026-12-27T01:00:00Z", "2026-12-26T00:00:00Z"]);
  assert.deepEqual(event.data.calendar, { id: "c1", name: "Family" });
});

test("keeps the agent's review when a pull rewrites a changed item", async () => {
  const store = memoryStore();
  await saveItems(toItems(snapshot("2026-12-26T00:00:00Z"), mailbox), store);
  const [id, event] = [...store.saved].find(([, item]) => item.type === "calendar");
  store.saved.set(id, { ...event, agent: { decision: "Info" } });

  await saveItems(toItems(snapshot("2026-12-26T01:00:00Z", "Dinner"), mailbox), store);
  assert.deepEqual([store.saved.get(id).data.subject, store.saved.get(id).agent], ["Dinner", { decision: "Info" }]);
});

test("creates new items once and rewrites only changed ones, keeping the first fetch time", async () => {
  const store = memoryStore();
  const save = (pulledAt, subject) => saveItems(toItems(snapshot(pulledAt, subject), mailbox), store);

  assert.deepEqual(await save("2026-12-26T00:00:00Z"), { created: 2, updated: 0, unchanged: 0 });
  assert.deepEqual(await save("2026-12-26T01:00:00Z"), { created: 0, updated: 0, unchanged: 2 });
  assert.deepEqual(await save("2026-12-26T02:00:00Z", "Dinner"), { created: 0, updated: 1, unchanged: 1 });

  assert.equal(store.saved.size, 2);
  const event = [...store.saved.values()].find((item) => item.type === "calendar");
  assert.deepEqual([event.data.subject, event.fetchedAt, event.updatedAt],
    ["Dinner", "2026-12-26T00:00:00Z", "2026-12-26T02:00:00Z"]);
});
