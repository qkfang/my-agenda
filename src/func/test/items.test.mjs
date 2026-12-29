import assert from "node:assert/strict";
import { test } from "node:test";
import { markOrphans, saveItems, toItems } from "../dist/items.js";
import { changeTags, parseTagChange } from "../dist/tags.js";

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

test("labels saved events that have gone from the calendar, but not ones only moved out of the pull", async () => {
  const at = (day) => ({ start: `${day}T01:00:00Z`, end: `${day}T02:00:00Z` });
  const pull = (pulledAt, ...ids) => ({
    pulledAt,
    window: { calendarStart: pulledAt, calendarEnd: "2027-01-25T00:00:00Z" },
    emails: [],
    calendars: [{ id: "c1", name: "Family", events: ids.map((id) => ({ id, ...at("2026-12-28") })) }],
  });
  const store = memoryStore();
  store.events = async () => [...store.saved.values()];
  const first = pull("2026-12-26T00:00:00Z", "kept", "gone", "binned", "moved");
  await saveItems(toItems(first, mailbox), store);
  const saved = (id) => [...store.saved.values()].find((item) => item.sourceId === id);
  // "binned" can still be read where it was, as from Outlook's Deleted Items.
  const found = { binned: { id: "binned", ...at("2026-12-28") }, moved: { id: "moved", ...at("2027-03-01") } };
  const looked = [];
  const check = (snapshot) => markOrphans(snapshot, mailbox, store, async (id) => (looked.push(id), found[id]));

  const second = pull("2026-12-26T01:00:00Z", "kept");
  assert.equal(await check(second), 2);
  assert.deepEqual(looked, ["gone", "binned", "moved"]);
  assert.deepEqual(["kept", "gone", "binned", "moved"].map((id) => saved(id).data.categories),
    [undefined, ["Orphan"], ["Orphan"], undefined]);
  assert.equal(saved("moved").dateTime, "2027-03-01T01:00:00Z");

  // Orphans are not looked up again, and one listed again loses the label.
  looked.length = 0;
  const third = pull("2026-12-26T02:00:00Z", "kept", "gone");
  await saveItems(toItems(third, mailbox), store);
  assert.equal(await check(third), 0);
  assert.deepEqual([looked, saved("gone").data.categories], [["moved"], undefined]);
});

test("tags are changed ignoring letter case, and only over the tags they were read with", async () => {
  const store = memoryStore();
  await saveItems(toItems(snapshot("2026-12-26T00:00:00Z"), mailbox), store);
  const [email] = [...store.saved.values()];
  const change = (body) => changeTags(parseTagChange({ type: "email", id: email.id, ...body }), { items: store });

  assert.deepEqual((await change({ add: [" Family ", "trip"] })).tags, ["Family", "trip"]);
  assert.deepEqual((await change({ add: ["FAMILY"], remove: ["Trip"] })).tags, ["Family"]);
  await assert.rejects(change({ tags: ["x"], was: [] }), (error) => error.status === 409);
  assert.deepEqual((await change({ tags: [], was: ["family"] })).tags, []);
  assert.equal("tags" in store.saved.get(email.id), false);
  for (const bad of [{}, { add: ["a,b"] }, { add: [""] }, { tags: "a" }, { type: "chat", add: ["a"] }]) {
    assert.throws(() => parseTagChange({ type: "email", id: email.id, ...bad }), (error) => error.status === 400,
      JSON.stringify(bad));
  }
});

test("a pull keeps the tags, also those set while it was saving", async () => {
  const store = memoryStore();
  await saveItems(toItems(snapshot("2026-12-26T00:00:00Z"), mailbox), store);
  const [id, event] = [...store.saved].find(([, item]) => item.type === "calendar");
  store.saved.set(id, { ...event, tags: ["Family"], _etag: "1" });
  // Another tag arrives between the read and the write, so the first write is refused.
  const replace = store.replace;
  const versions = [];
  store.replace = async (item, ifMatch) => {
    versions.push(ifMatch);
    if (versions.length > 1) return replace(item);
    store.saved.set(id, { ...store.saved.get(id), tags: ["Family", "Trip"], _etag: "2" });
    return false;
  };

  await saveItems(toItems(snapshot("2026-12-26T01:00:00Z", "Dinner"), mailbox), store);
  assert.deepEqual(versions, ["1", "2"]);
  assert.deepEqual([store.saved.get(id).data.subject, store.saved.get(id).tags], ["Dinner", ["Family", "Trip"]]);

  // An email moved out of spam brings its tags to the copy already saved.
  const [emailItem] = toItems(snapshot("2026-12-26T02:00:00Z"), mailbox);
  await saveItems([{ ...emailItem, tags: ["Kept"] }], store);
  assert.deepEqual(store.saved.get(emailItem.id).tags, ["Kept"]);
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
