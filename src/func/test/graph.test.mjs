import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMailRange, parseFolder, pullSnapshot, pullSpam, pullWindow } from "../dist/graph.js";
import { graphWriter } from "../dist/graphWriter.js";

const now = new Date("2026-12-26T00:00:00Z");
const page = (value, next) => Response.json({ value, ...(next && { "@odata.nextLink": next }) });
const message = (id) => ({ id, receivedDateTime: "2026-12-25T10:00:00Z" });

function graph(respond) {
  const requests = [];
  const sleeps = [];
  const pull = () => pullSnapshot("token", {
    now,
    sleep: async (ms) => { sleeps.push(ms); },
    fetch: async (input, init) => {
      const url = new URL(input);
      requests.push({ url, init });
      return respond(url, requests.length);
    },
  });
  return { pull, requests, sleeps };
}

test("pulls every page of recent Inbox mail and every calendar's next 30 days in UTC", async () => {
  const next = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$skiptoken=a%2Bb";
  const { pull, requests } = graph((url) => {
    if (url.searchParams.has("$skiptoken")) return page([message("m2")]);
    if (url.pathname.endsWith("/inbox/messages")) {
      return page([{ ...message("m1"), subject: "Hi", body: { contentType: "text", content: "Hello" },
        from: { emailAddress: { name: "Ann", address: "ann@example.com" } } }], next);
    }
    if (url.pathname.endsWith("/calendars")) return page([{ id: "a/b=", name: "Calendar" }, { id: "c2", name: "Family" }]);
    if (url.pathname.includes("c2")) return page([]);
    return page([{ id: "e1", subject: "Lunch", location: { displayName: "Cafe" },
      start: { dateTime: "2026-12-27T01:00:00.0000000", timeZone: "UTC" },
      end: { dateTime: "2026-12-27T02:00:00.0000000", timeZone: "UTC" } }]);
  });
  const snapshot = await pull();

  assert.deepEqual(snapshot.emails.map((email) => email.id), ["m1", "m2"]);
  assert.equal(snapshot.emails[0].body, "Hello");
  assert.deepEqual(snapshot.emails[0].from, { name: "Ann", address: "ann@example.com" });
  assert.deepEqual(snapshot.calendars.map((calendar) => [calendar.name, calendar.events.length]),
    [["Calendar", 1], ["Family", 0]]);
  assert.equal(snapshot.calendars[0].events[0].start, "2026-12-27T01:00:00Z");
  assert.equal(snapshot.calendars[0].events[0].location, "Cafe");

  const [mail, second, , view] = requests;
  assert.equal(mail.url.searchParams.get("$filter"), "receivedDateTime ge 2026-12-19T00:00:00.000Z");
  assert.equal(mail.init.headers.Authorization, "Bearer token");
  assert.match(mail.init.headers.Prefer, /outlook\.timezone="UTC"/);
  assert.match(view.init.headers.Prefer, /IdType="ImmutableId"/);
  assert.equal(second.url.href, next);
  assert.ok(view.url.pathname.includes("/calendars/a%2Fb%3D/calendarView"));
  assert.equal(view.url.searchParams.get("startDateTime"), "2026-12-26T00:00:00.000Z");
  assert.equal(view.url.searchParams.get("endDateTime"), "2027-01-25T00:00:00.000Z");
});

test("reads only the emails received in the dates asked for", async () => {
  const range = parseMailRange({ since: "2026-11-01T00:00:00Z", before: "2026-12-01T00:00:00Z" });
  const urls = [];
  const snapshot = await pullSnapshot("token", { now, fetch: async (input) => {
    urls.push(new URL(input));
    return page([]);
  } }, range);

  assert.equal(urls[0].searchParams.get("$filter"),
    "receivedDateTime ge 2026-11-01T00:00:00.000Z and receivedDateTime lt 2026-12-01T00:00:00.000Z");
  assert.deepEqual([snapshot.window.mailStart, snapshot.window.mailEnd],
    ["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"]);
  // With only an end, the week before it.
  assert.equal(pullWindow(now, { before: "2026-12-01T00:00:00Z" }).mailStart, "2026-11-24T00:00:00.000Z");
  assert.deepEqual(parseMailRange(undefined), {});
  for (const bad of [{ since: "yesterday" }, { since: "2026-02-30T00:00:00Z" },
    { since: "2026-12-01T00:00:00Z", before: "2026-11-01T00:00:00Z" }]) {
    assert.throws(() => parseMailRange(bad), (error) => error.status === 400, JSON.stringify(bad));
  }
});

test("a spam pull reads only the Junk Email folder, for the dates asked for", async () => {
  const urls = [];
  const spam = await pullSpam("token", { now, fetch: async (input) => {
    urls.push(new URL(input));
    return page([message("j1")]);
  } }, { since: "2026-12-01T00:00:00Z" });

  assert.equal(urls.length, 1);
  assert.equal(urls[0].pathname, "/v1.0/me/mailFolders/junkemail/messages");
  assert.equal(urls[0].searchParams.get("$filter"), "receivedDateTime ge 2026-12-01T00:00:00.000Z");
  assert.deepEqual([spam.emails[0].id, spam.emails[0].folder], ["j1", { id: "junkemail", name: "Junk Email" }]);
  assert.deepEqual([parseFolder({ folder: "spam" }), parseFolder({ folder: "tasks" }), parseFolder(undefined)],
    ["spam", "tasks", "inbox"]);
  assert.throws(() => parseFolder({ folder: "drafts" }), (error) => error.status === 400);
});

test("reads an email's HTML on demand, with its attached images embedded", async () => {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ path: url.pathname.split("/messages/")[1], prefer: init.headers.Prefer });
    if (url.pathname.endsWith("/attachments/a1")) return Response.json({ contentBytes: "UE5H" });
    if (url.pathname.endsWith("/attachments")) {
      return page([{ id: "a1", contentId: "logo@x", contentType: "image/png", size: 3 },
        { id: "a2", contentType: "application/pdf", size: 9 }]);
    }
    if (url.pathname.endsWith("/plain")) return Response.json({ body: { contentType: "text", content: "Hi" } });
    return Response.json({ body: { contentType: "html", content: '<img src="cid:logo@x">' } });
  };
  try {
    const writer = graphWriter("token");
    assert.equal(await writer.html("m1"), '<img src="data:image/png;base64,UE5H">');
    assert.deepEqual(requests.map(({ path }) => path), ["m1", "m1/attachments", "m1/attachments/a1"]);
    assert.match(requests[0].prefer, /body-content-type="html".*ImmutableId/);
    assert.equal(await writer.html("plain"), undefined);
  } finally {
    globalThis.fetch = original;
  }
});

test("never sends the token outside Microsoft Graph and stops endless paging", async () => {
  for (const link of ["https://evil.example/v1.0/me", "https://graph.microsoft.com.evil.example/v1.0/me"]) {
    const { pull, requests } = graph(() => page([], link));
    await assert.rejects(pull(), /unexpected link/);
    assert.equal(requests.length, 1);
  }
  const { pull } = graph((url) => page([], url.href));
  await assert.rejects(pull(), /Too many results/);
});

test("waits as told when throttled, but gives up on long waits and repeated failures", async () => {
  const recovering = graph((_url, count) => count === 1
    ? new Response("", { status: 429, headers: { "Retry-After": "3" } }) : page([]));
  assert.equal((await recovering.pull()).emails.length, 0);
  assert.deepEqual(recovering.sleeps, [3000]);

  const long = graph(() => new Response("", { status: 429, headers: { "Retry-After": "600" } }));
  await assert.rejects(long.pull(), (error) => error.status === 503);
  assert.equal(long.requests.length, 1);

  const down = graph(() => new Response("", { status: 503 }));
  await assert.rejects(down.pull(), /HTTP 503/);
  assert.equal(down.requests.length, 4);
});

test("explains refused access without repeating the response, and rejects malformed data", async () => {
  await assert.rejects(graph(() => new Response("private detail", { status: 403 })).pull(),
    (error) => /Sign in to this mailbox again/.test(error.message) && !error.message.includes("private"));
  await assert.rejects(graph(() => Response.json({})).pull(), /invalid response/);
});
