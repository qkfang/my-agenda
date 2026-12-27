import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, parseAction } from "../dist/actions.js";
import { googleWriter } from "../dist/googleWriter.js";
import { graphWriter } from "../dist/graphWriter.js";
import { toItems } from "../dist/items.js";

const mailbox = { name: "home", provider: "outlook", address: "me@hotmail.com" };
const event = { subject: "Dinner", start: "2026-12-28T08:00:00Z", end: "2026-12-28T09:00:00Z", isAllDay: false, location: "" };
const graphEvent = (id, subject) => ({ id, subject,
  start: { dateTime: "2026-12-28T08:00:00.0000000" }, end: { dateTime: "2026-12-28T09:00:00.0000000" } });

// Records each request and answers from a list of [method, path pattern, body, status].
function server(...routes) {
  const requests = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    requests.push({ method, url, body: init.body && JSON.parse(init.body) });
    const route = routes.find(([verb, pattern]) => verb === method && pattern.test(url.pathname));
    assert.ok(route, `unexpected ${method} ${url.pathname}`);
    const [, , body, status = 200] = route;
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { requests, options: { fetch } };
}

function memoryStore() {
  const items = toItems({
    pulledAt: "2026-12-26T00:00:00Z",
    emails: [{ id: "m1", receivedAt: "2026-12-25T10:00:00Z", categories: [], isRead: false,
      folder: { id: "inbox", name: "Inbox" } }],
    calendars: [{ id: "c1", name: "Home", events: [{ id: "e1", start: "2026-12-27T01:00:00Z" }] }],
  }, mailbox);
  const saved = new Map(items.map((item) => [item.id, item]));
  const archived = [];
  return {
    saved, archived, email: items[0], event: items[1],
    read: async (id, type) => (saved.get(id)?.type === type ? saved.get(id) : undefined),
    create: async (item) => !saved.has(item.id) && Boolean(saved.set(item.id, item)),
    replace: async (item) => { saved.set(item.id, item); },
    archive: async (item, deletedAt) => { archived.push({ ...item, deletedAt }); saved.delete(item.id); },
  };
}

function spamStore(junk) {
  const kept = new Map([[junk.id, junk]]);
  const backups = [];
  return {
    kept, backups,
    read: async (id) => kept.get(id),
    archive: async (item, deletedAt) => { backups.push({ ...item, deletedAt }); kept.delete(item.id); },
  };
}

const run = (store, writer, body) =>
  applyAction(parseAction(body), { store, open: async () => ({ writer, mailbox }), now: new Date("2026-12-26T05:00:00Z") });

test("rejects malformed actions before any mailbox is opened", () => {
  const id = "a".repeat(64);
  const create = { type: "calendar", action: "create", mailbox: "home", calendarId: "c1" };
  for (const body of [undefined, { type: "email", action: "send", id }, { type: "email", action: "delete", id: "../x" },
    { type: "email", action: "read", id: "../x", value: true }, { type: "email", action: "read", id, value: "yes" },
    { type: "email", action: "addCategory", id, category: " " },
    { ...create, event: { ...event, end: event.start } },
    { ...create, event: { ...event, start: "2026-02-30T00:00:00Z" } },
    { ...create, event: { ...event, isAllDay: true } }]) {
    assert.throws(() => parseAction(body), (error) => error.status === 400, JSON.stringify(body));
  }
});

test("adds a category and moves mail in Outlook, then updates the saved item", async () => {
  const store = memoryStore();
  const { requests, options } = server(
    ["GET", /messages\/m1$/, { categories: ["Old"] }],
    ["PATCH", /messages\/m1$/, {}],
    ["GET", /mailFolders\/deleteditems$/, { id: "bin" }],
    ["GET", /mailFolders\/(drafts|sentitems|outbox)$/, undefined, 404],
    ["GET", /mailFolders$/, { value: [{ id: "bin", displayName: "Deleted Items" }, { id: "f1", displayName: "Bills" }] }],
    ["POST", /messages\/m1\/move$/, {}],
  );
  const writer = graphWriter("token", options);

  const { item } = await run(store, writer,
    { type: "email", action: "addCategory", id: store.email.id, category: "Travel" });
  assert.deepEqual(item.data.categories, ["Old", "Travel"]);
  assert.deepEqual(requests.at(-1).body, { categories: ["Old", "Travel"] });
  assert.notEqual(item.contentHash, store.email.contentHash);
  assert.equal(item.fetchedAt, store.email.fetchedAt);

  await assert.rejects(run(store, writer, { type: "email", action: "move", id: store.email.id, folderId: "bin" }),
    (error) => error.status === 400);
  await run(store, writer, { type: "email", action: "move", id: store.email.id, folderId: "f1" });
  assert.deepEqual(requests.at(-1).body, { destinationId: "f1" });
  assert.deepEqual(store.saved.get(store.email.id).data.folder, { id: "f1", name: "Bills" });
});

test("creates, edits and deletes calendar events, but never ones with attendees", async () => {
  const store = memoryStore();
  let attendees = [];
  const { requests, options } = server(
    ["GET", /calendars$/, { value: [{ id: "c1", name: "Home", canEdit: true }, { id: "h", name: "Holidays", canEdit: false }] }],
    ["POST", /calendars\/c1\/events$/, graphEvent("e2", "Dinner"), 201],
    ["PATCH", /events\/e1$/, {}],
    ["DELETE", /events\/e1$/, undefined, 204],
  );
  const fetch = options.fetch;
  options.fetch = async (input, init) => {
    const url = new URL(input);
    if ((init.method ?? "GET") === "GET" && url.pathname.endsWith("/events/e1")) {
      return Response.json(url.search.includes("attendees") ? { attendees } : graphEvent("e1", "Dinner"));
    }
    return fetch(input, init);
  };
  const writer = graphWriter("token", options);
  const create = { type: "calendar", action: "create", mailbox: "home", event };

  await assert.rejects(run(store, writer, { ...create, calendarId: "h" }), (error) => error.status === 400);
  const { item } = await run(store, writer, { ...create, calendarId: "c1" });
  assert.deepEqual([item.sourceId, item.data.subject, item.data.calendar.name], ["e2", "Dinner", "Home"]);
  assert.equal(store.saved.size, 3);
  assert.equal(requests.at(-1).body.attendees, undefined);

  const updated = await run(store, writer, { type: "calendar", action: "update", id: store.event.id, event });
  assert.deepEqual([updated.item.id, updated.item.dateTime], [store.event.id, event.start]);

  attendees = [{ emailAddress: { address: "ann@example.com" } }];
  for (const action of [{ action: "update", event }, { action: "delete" }]) {
    await assert.rejects(run(store, writer, { type: "calendar", id: store.event.id, ...action }),
      (error) => error.status === 409);
  }
  attendees = [];
  assert.deepEqual(await run(store, writer, { type: "calendar", action: "delete", id: store.event.id }), { deleted: true });
  assert.ok(!store.saved.has(store.event.id));
});

test("deletes the saved record of an event that has gone from the calendar", async () => {
  const body = (store) => ({ type: "calendar", action: "delete", id: store.event.id });

  const orphaned = memoryStore();
  orphaned.saved.set(orphaned.event.id,
    { ...orphaned.event, data: { ...orphaned.event.data, categories: ["Orphan"] } });
  const open = async () => assert.fail("an orphan needs no mailbox");
  assert.deepEqual(await applyAction(parseAction(body(orphaned)), { store: orphaned, open }), { deleted: true });
  assert.deepEqual([orphaned.saved.has(orphaned.event.id), orphaned.archived.length], [false, 1]);

  // Not yet labelled, the mailbox says it has gone.
  const unmarked = memoryStore();
  const { options } = server(["GET", /events\/e1$/, {}, 404]);
  assert.deepEqual(await run(unmarked, graphWriter("token", options), body(unmarked)), { deleted: true });
  assert.ok(!unmarked.saved.has(unmarked.event.id));

  // Google keeps reading a deleted event as cancelled.
  const google = server(["GET", /events\/e1$/, { status: "cancelled" }], ["GET", /events\/e2$/, {}, 410]);
  const writer = googleWriter("token", google.options);
  assert.equal(await writer.findEvent("me@gmail.com/e1"), undefined);
  assert.equal(await writer.findEvent("me@gmail.com/e2"), undefined);
});

test("creates a repeating event, and saves its first occurrence rather than the series", async () => {
  // 9am on 1 March in Sydney, which is still February in UTC.
  const birthday = { ...event, start: "2027-02-28T22:00:00Z", end: "2027-02-28T23:00:00Z" };
  const create = { type: "calendar", action: "create", mailbox: "home", calendarId: "c1" };
  const repeat = { every: "year", timeZone: "Australia/Sydney" };
  const calendars = ["GET", /calendars$/, { value: [{ id: "c1", name: "Home" }] }];

  const store = memoryStore();
  const outlook = server(calendars,
    ["POST", /calendars\/c1\/events$/, graphEvent("series", "Dinner"), 201],
    ["GET", /events\/series\/instances$/, { value: [{ ...graphEvent("first", "Dinner"), seriesMasterId: "series" }] }]);
  const { item } = await run(store, graphWriter("token", outlook.options),
    { ...create, event: { ...birthday, repeat } });
  assert.deepEqual([item.sourceId, item.data.seriesMasterId], ["first", "series"]);
  const sent = outlook.requests.find(({ method }) => method === "POST").body;
  assert.deepEqual(sent.start, { dateTime: "2027-03-01T09:00:00", timeZone: "Australia/Sydney" });
  assert.deepEqual(sent.recurrence, {
    pattern: { type: "absoluteYearly", interval: 1, dayOfMonth: 1, month: 3 },
    range: { type: "noEnd", startDate: "2027-03-01", recurrenceTimeZone: "Australia/Sydney" },
  });

  const google = server(
    ["POST", /events$/, { id: "series" }],
    ["GET", /events\/series\/instances$/,
      { items: [{ id: "series_1", recurringEventId: "series", start: { dateTime: birthday.start },
        end: { dateTime: birthday.end } }] }]);
  const first = await googleWriter("token", google.options).createEvent("c1",
    parseAction({ ...create, event: { ...birthday, repeat: { ...repeat, every: "week", until: "2028-03-01" } } }).event);
  assert.equal(first.id, "c1/series_1");
  assert.equal(google.requests[0].body.start.timeZone, "Australia/Sydney");
  assert.deepEqual(google.requests[0].body.recurrence,
    ["RRULE:FREQ=WEEKLY;BYDAY=MO;WKST=SU;UNTIL=20280301T125959Z"]);

  // Created but not readable: the error says not to retry, which would make a second series.
  const unread = server(calendars, ["POST", /events$/, graphEvent("series", "Dinner"), 201],
    ["GET", /instances$/, { value: [] }]);
  await assert.rejects(run(store, graphWriter("token", unread.options), { ...create, event: { ...birthday, repeat } }),
    (error) => error.status === 502 && error.message.includes("do not retry"));

  for (const bad of [{}, { every: "fortnight" }, { every: "year", timeZone: "Sydney time" },
    { every: "day", until: "2027-02-28", timeZone: "Australia/Sydney" }, { every: "day", until: "2027-02-30" }]) {
    assert.throws(() => parseAction({ ...create, event: { ...birthday, repeat: bad } }),
      (error) => error.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => parseAction({ type: "calendar", action: "update", id: "a".repeat(64),
    event: { ...birthday, repeat } }), (error) => error.status === 400);
});

test("sends Outlook's repeat patterns and endings to Outlook and Gmail", async () => {
  // Monday 28 December, and Thursday 31 December: the last Thursday and last weekday of the month.
  const on = (date, repeat) => parseAction({ type: "calendar", action: "create", mailbox: "home", calendarId: "c1",
    event: { ...event, start: `${date}T08:00:00Z`, end: `${date}T09:00:00Z`, repeat } }).event;
  const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday"];

  for (const [date, repeat, pattern, range, rule] of [
    ["2026-12-28", { every: "day", interval: 3, until: "2027-01-31" },
      { type: "daily", interval: 3 }, { type: "endDate", endDate: "2027-01-31" },
      "FREQ=DAILY;INTERVAL=3;UNTIL=20270131T235959Z"],
    ["2026-12-28", { every: "week", interval: 2, days: ["friday", "monday"], count: 10 },
      { type: "weekly", interval: 2, daysOfWeek: ["monday", "friday"], firstDayOfWeek: "sunday" },
      { type: "numbered", numberOfOccurrences: 10 }, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;WKST=SU;COUNT=10"],
    ["2026-12-31", { every: "month", interval: 3, week: "last", days: weekdays },
      { type: "relativeMonthly", interval: 3, daysOfWeek: weekdays, index: "last" }, { type: "noEnd" },
      "FREQ=MONTHLY;INTERVAL=3;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"],
    ["2026-12-28", { every: "month" },
      { type: "absoluteMonthly", interval: 1, dayOfMonth: 28 }, { type: "noEnd" }, "FREQ=MONTHLY"],
    ["2026-12-31", { every: "year", week: "last" },
      { type: "relativeYearly", interval: 1, daysOfWeek: ["thursday"], index: "last", month: 12 }, { type: "noEnd" },
      "FREQ=YEARLY;BYMONTH=12;BYDAY=TH;BYSETPOS=-1"],
  ]) {
    const input = on(date, repeat);
    const outlook = server(["POST", /events$/, graphEvent("s", "Dinner"), 201],
      ["GET", /instances$/, { value: [graphEvent("first", "Dinner")] }]);
    await graphWriter("token", outlook.options).createEvent("c1", input);
    const sent = outlook.requests[0].body.recurrence;
    assert.deepEqual(sent, { pattern, range: { startDate: date, recurrenceTimeZone: "UTC", ...range } });

    const gmail = server(["POST", /events$/, { id: "s" }],
      ["GET", /instances$/, { items: [{ id: "s_1", start: { dateTime: input.start }, end: { dateTime: input.end } }] }]);
    await googleWriter("token", gmail.options).createEvent("c1", input);
    assert.deepEqual(gmail.requests[0].body.recurrence, [`RRULE:${rule}`]);
  }

  for (const bad of [
    { every: "day", interval: 0 }, { every: "day", count: 1.5 }, { every: "day", count: 2, until: "2027-01-01" },
    { every: "day", days: ["monday"] }, { every: "week", days: [] }, { every: "week", days: ["tuesday"] },
    { every: "week", week: "first" }, { every: "month", week: "second" }, { every: "month", dayOfMonth: 5 },
  ]) {
    assert.throws(() => on("2026-12-28", bad), (error) => error.status === 400, JSON.stringify(bad));
  }
});

test("deleting an email only moves it to the bin, in Outlook and Gmail", async () => {
  const store = memoryStore();
  const outlook = server(["POST", /messages\/m1\/move$/, {}]);
  assert.deepEqual(await run(store, graphWriter("token", outlook.options),
    { type: "email", action: "delete", id: store.email.id }), { deleted: true });
  assert.deepEqual(outlook.requests.map(({ method, body }) => [method, body]),
    [["POST", { destinationId: "deleteditems" }]]);
  assert.ok(!store.saved.has(store.email.id));
  assert.deepEqual(store.archived, [{ ...store.email, deletedAt: "2026-12-26T05:00:00.000Z" }]);

  const gmail = server(["POST", /messages\/m1\/trash$/, {}]);
  await googleWriter("token", gmail.options).deleteMessage("m1");
  assert.equal(gmail.requests.length, 1);
});

test("deletes nothing without an archive, and keeps the item when the mailbox refuses", async () => {
  const store = memoryStore();
  const body = { type: "email", action: "delete", id: store.email.id };
  const { requests, options } = server(["POST", /messages\/m1\/move$/, {}, 403]);
  const writer = graphWriter("token", options);

  await assert.rejects(run({ ...store, archive: undefined }, writer, body), (error) => error.status === 500);
  assert.equal(requests.length, 0);

  await assert.rejects(run(store, writer, body), (error) => error.status === 409);
  assert.ok(store.saved.has(store.email.id));
  assert.equal(store.archived.length, 0);
});

test("uses Gmail labels for categories and folders, without sending updates", async () => {
  const { requests, options } = server(
    ["GET", /labels$/, { labels: [{ id: "Label_1", name: "Travel", type: "user" }] }],
    ["POST", /labels$/, { id: "Label_2" }],
    ["POST", /messages\/m1\/modify$/, {}],
    ["GET", /messages\/m1$/, { labelIds: ["INBOX", "Label_2"] }],
    ["GET", /events\/e1$/, {}],
    ["DELETE", /events\/e1$/, undefined, 204],
  );
  const writer = googleWriter("token", options);

  assert.deepEqual(await writer.setCategory("m1", "Bills", true), ["Bills"]);
  await writer.move("m1", { id: "Label_1", name: "Travel" }, "inbox");
  assert.deepEqual(requests.at(-1).body, { addLabelIds: ["Label_1"], removeLabelIds: ["INBOX"] });
  await writer.deleteEvent("me@gmail.com/e1");
  assert.equal(requests.at(-1).url.searchParams.get("sendUpdates"), "none");
});

test("records an agent's decision on the item, with the label as the mailbox has it", async () => {
  const store = memoryStore();
  const { options } = server(
    ["GET", /labels$/, { labels: [{ id: "Label_1", name: "clean", type: "user" }] }],
    ["POST", /messages\/m1\/modify$/, {}],
    ["GET", /messages\/m1$/, { labelIds: ["INBOX", "Label_1"] }],
  );
  const request = { type: "email", action: "addCategory", id: store.email.id, category: "Clean",
    agent: { name: "email-agent", reasoning: "An advert.", model: "gpt-x", sessionId: "s1" } };

  const { item } = await run(store, googleWriter("token", options), request);
  assert.deepEqual(item.agent, { name: "email-agent", reasoning: "An advert.", model: "gpt-x", sessionId: "s1",
    decision: "Clean", label: "clean", decidedAt: "2026-12-26T05:00:00.000Z" });
  assert.deepEqual(store.saved.get(store.email.id).agent, item.agent);
  assert.throws(() => parseAction({ ...request, category: "Travel" }), (error) => error.status === 400);
});

test("an email that is not spam moves to the Inbox, in the mailbox and in the saved items", async () => {
  const store = memoryStore();
  const [junk] = toItems({
    pulledAt: "2026-12-26T00:00:00Z", calendars: [],
    emails: [{ id: "s1", receivedAt: "2026-12-25T10:00:00Z", folder: { id: "junkemail", name: "Junk Email" } }],
  }, mailbox);
  const labelled = { ...junk, agent: { name: "spam-agent", decision: "Normal" } };
  const spam = spamStore(labelled);
  const { kept, backups } = spam;
  const act = (writer, from = spam) => applyAction(parseAction({ type: "email", action: "notSpam", id: junk.id }),
    { store, spam: from, open: async () => ({ writer, mailbox }), now: new Date("2026-12-26T05:00:00Z") });

  const refused = server(["POST", /reportMessage$/, {}], ["POST", /messages\/s1\/move$/, {}, 403]);
  await assert.rejects(act(graphWriter("token", refused.options)), (error) => error.status === 409);
  await assert.rejects(act(undefined, { ...spam, archive: undefined }), (error) => error.status === 500);
  assert.deepEqual([kept.size, backups.length, store.saved.has(junk.id)], [1, 0, false]);

  const outlook = server(["POST", /messages\/s1\/(move|reportMessage)$/, {}]);
  const { item } = await act(graphWriter("token", outlook.options));
  assert.deepEqual(outlook.requests.map(({ url, body }) => [url.pathname, body]), [
    ["/v1.0/me/messages/s1/reportMessage", { ReportAction: "notJunk", IsMessageMoveRequested: false }],
    ["/v1.0/me/messages/s1/move", { destinationId: "inbox" }],
  ]);
  assert.deepEqual([item.id, item.data.folder, item.agent], [junk.id, { id: "inbox", name: "Inbox" }, undefined]);
  assert.deepEqual(store.saved.get(junk.id), item);
  assert.deepEqual(backups, [{ ...labelled, deletedAt: "2026-12-26T05:00:00.000Z" }]);
  assert.equal(kept.size, 0);

  const gmail = server(["POST", /messages\/s1\/modify$/, {}]);
  await googleWriter("token", gmail.options).notSpam("s1");
  assert.deepEqual(gmail.requests[0].body, { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] });
});

test("deleting spam or reporting it as phishing moves it to the bin and archives the saved copy", async () => {
  const [junk] = toItems({
    pulledAt: "2026-12-26T00:00:00Z", calendars: [],
    emails: [{ id: "s1", receivedAt: "2026-12-25T10:00:00Z", folder: { id: "junkemail", name: "Junk Email" } }],
  }, mailbox);
  const setUp = () => {
    const store = memoryStore();
    const spam = spamStore(junk);
    const act = (action, writer, items = store) => applyAction(parseAction({ type: "email", action, id: junk.id }),
      { store: items, spam, open: async () => ({ writer, mailbox }), now: new Date("2026-12-26T05:00:00Z") });
    return { store, act, ...spam };
  };
  const binned = { destinationId: "deleteditems" };

  for (const [action, expected] of [
    ["deleteSpam", [["/v1.0/me/messages/s1/move", binned]]],
    ["reportPhishing", [
      ["/v1.0/me/messages/s1/reportMessage", { ReportAction: "phish", IsMessageMoveRequested: false }],
      ["/v1.0/me/messages/s1/move", binned],
    ]],
  ]) {
    const { store, kept, backups, act } = setUp();
    // Also with the other emails, as when it was moved to spam after being pulled from the Inbox.
    const listed = { ...junk, agent: { name: "email-agent", decision: "Clean" } };
    if (action === "reportPhishing") store.saved.set(junk.id, listed);
    const outlook = server(["POST", /messages\/s1\/(move|reportMessage)$/, {}]);
    assert.deepEqual(await act(action, graphWriter("token", outlook.options)), { deleted: true });
    assert.deepEqual(outlook.requests.map(({ url, body }) => [url.pathname, body]), expected);
    const deletedAt = "2026-12-26T05:00:00.000Z";
    assert.deepEqual(backups, [{ ...junk, deletedAt }]);
    assert.deepEqual(store.archived, action === "reportPhishing" ? [{ ...listed, deletedAt }] : []);
    assert.deepEqual([kept.size, store.saved.has(junk.id)], [0, false]);
  }

  // Nothing is deleted when it cannot be reported, or cannot be kept.
  const { store, kept, backups, act } = setUp();
  const refused = server(["POST", /reportMessage$/, {}, 403]);
  await assert.rejects(act("reportPhishing", graphWriter("token", refused.options)), (error) => error.status === 409);
  const gmail = server();
  await assert.rejects(act("reportPhishing", googleWriter("token", gmail.options)), (error) => error.status === 501);
  await assert.rejects(act("deleteSpam", undefined, { ...store, archive: undefined }), (error) => error.status === 500);
  assert.deepEqual([refused.requests.length, gmail.requests.length, kept.size, backups.length], [1, 0, 1, 0]);
});

test("explains a refused change without retrying it", async () => {
  const { requests, options } = server(["PATCH", /messages\/m1$/, { private: "detail" }, 403]);
  await assert.rejects(graphWriter("token", options).setRead("m1", true),
    (error) => error.status === 409 && !error.message.includes("detail"));
  assert.equal(requests.length, 1);
});
