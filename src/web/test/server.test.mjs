import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createWebServer, parseFilter } from "../dist/server.js";
import { spamQuery, listQuery, summaryQueries } from "../dist/store.js";

const id = "a".repeat(64);
const store = {
  summary: async (range, labels) => ({ emails: [], events: [], totals: {}, asked: { range, labels } }),
  mailboxes: async () => [{ name: "home" }],
  list: async () => [{ id }],
  get: async (itemId, type) => (itemId === id && type === "email" ? { id, data: {} } : undefined),
  approvals: async () => ({ pending: [{ id: "p1" }], failed: [], recent: [] }),
};
const servers = [];
after(() => servers.forEach((server) => server.close()));

async function start(options) {
  const server = createWebServer(store, options);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

test("when hosted, only the allowed signed-in user gets the page or data", async () => {
  const base = await start({ hosted: true, allowedUserId: "me" });
  for (const path of ["/", "/api/items", `/api/items/email/${id}`, "/api/mailboxes", "/api/approvals",
    "/api/summary?from=2026-12-25T13:00:00Z&to=2026-12-26T13:00:00Z&fromDay=2026-12-26&toDay=2026-12-27"]) {
    const other = { "x-ms-client-principal-id": "someone" };
    assert.equal((await fetch(base + path, { headers: other })).status, 403, path);
    assert.equal((await fetch(base + path, { headers: { "x-ms-client-principal-id": "me" } })).status, 200, path);
  }
  const unconfigured = await start({ hosted: true });
  assert.equal((await fetch(unconfigured, { headers: { "x-ms-client-principal-id": "someone" } })).status, 403);
});

test("when hosted, visitors who are not signed in get only the login screen", async () => {
  const functionApp = { url: "https://func.example", key: "secret", fetch: async () => assert.fail("must not call") };
  const base = await start({ hosted: true, allowedUserId: "me", functionApp });

  const login = await fetch(base);
  assert.equal(login.status, 200);
  assert.match(await login.text(), /href="\/\.auth\/login\/aad\?/);
  assert.equal((await fetch(`${base}/style.css`)).status, 200);

  for (const path of ["/app.js", "/calendar.js", "/api/items", `/api/items/email/${id}`, "/api/mailboxes", "/api/approvals",
    "/api/control/mailboxes", "/api/options?mailbox=home", "/constructor"]) {
    assert.equal((await fetch(base + path)).status, 401, path);
  }
  const post = await fetch(`${base}/api/actions`,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "{}" });
  assert.equal(post.status, 401);
});

test("serves only the listed files and well-formed record requests", async () => {
  const base = await start({ hosted: false });
  assert.match((await fetch(base)).headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal((await fetch(`${base}/api/items/email/${id}`)).status, 200);
  for (const path of ["/package.json", "/..%2fpackage.json", "/api/items/other/" + id, "/api/items/calendar/" + id,
    "/constructor"]) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
});

test("forwards changes to the Function App only for requests made by this site", async () => {
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url, init) => {
    sent.push({ url, init });
    return Response.json({ error: "Sign in again." }, { status: 409 });
  } };
  const base = await start({ hosted: false, functionApp });
  const post = (headers, body = "{}") => fetch(`${base}/api/actions`, { method: "POST", headers, body });
  const own = { "Content-Type": "application/json", Origin: base };

  for (const headers of [{ "Content-Type": "application/json" }, { ...own, Origin: "https://evil.example" },
    { ...own, "Content-Type": "text/plain" }]) {
    assert.equal((await post(headers)).status, 403);
  }
  assert.equal((await post(own, "x".repeat(20_000))).status, 413);
  assert.equal(sent.length, 0);

  const reply = await post(own, '{"action":"read"}');
  assert.deepEqual([reply.status, await reply.json()], [409, { error: "Sign in again." }]);
  const decide = (headers) => fetch(`${base}/api/decisions`, { method: "POST", headers, body: "{}" });
  assert.equal((await decide({ ...own, Origin: "https://evil.example" })).status, 403);
  await decide(own);
  await fetch(`${base}/api/options?mailbox=a%26b`);
  assert.deepEqual(sent.map(({ url, init }) => [url, init.method, init.headers["x-functions-key"]]), [
    ["https://func.example/api/actions", "POST", "secret"],
    ["https://func.example/api/decisions", "POST", "secret"],
    ["https://func.example/api/options?account=a%26b", "GET", "secret"],
  ]);

  const readOnly = await start({ hosted: false });
  assert.equal((await fetch(`${readOnly}/api/options?mailbox=home`)).status, 501);
});

test("the control plane lists mailboxes and pulls one at a time, only for this site", async () => {
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url, init) => {
    sent.push([url, init.method]);
    return Response.json([]);
  } };
  const base = await start({ hosted: false, functionApp });
  const post = (path, origin = base) => fetch(base + path,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: "{}" });

  assert.equal((await post("/api/control/pull?mailbox=home", "https://evil.example")).status, 403);
  assert.equal((await post("/api/control/pull")).status, 400);
  assert.equal((await fetch(`${base}/api/control/pull?mailbox=home`)).status, 404);
  assert.equal(sent.length, 0);

  assert.equal((await fetch(`${base}/api/control/mailboxes`)).status, 200);
  assert.equal((await post("/api/control/pull?mailbox=a%26b")).status, 200);
  assert.deepEqual(sent, [
    ["https://func.example/api/mailboxes", "GET"],
    ["https://func.example/api/pull?account=a%26b", "POST"],
  ]);
});

test("starts and follows agent runs, only for this site and well-formed run IDs", async () => {
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url, init) => {
    sent.push([url, init.method, init.body]);
    return Response.json({ id: "caresp_1", status: "queued" }, { status: 202 });
  } };
  const base = await start({ hosted: false, functionApp });
  const post = (origin) => fetch(`${base}/api/control/triage`,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: '{"task":"triage"}' });

  assert.equal((await post("https://evil.example")).status, 403);
  for (const query of ["", "?id=..%2Fpull", "?id=a%3Fb"]) {
    assert.equal((await fetch(`${base}/api/control/triage${query}`)).status, 400, query);
  }
  assert.equal(sent.length, 0);

  assert.equal((await post(base)).status, 202);
  await fetch(`${base}/api/control/triage?id=caresp_1`);
  assert.deepEqual(sent, [
    ["https://func.example/api/triage", "POST", '{"task":"triage"}'],
    ["https://func.example/api/triage/caresp_1", "GET", undefined],
  ]);

  // Far more email IDs than other requests are allowed to carry.
  const many = JSON.stringify({ task: "triage", filter: { ids: Array(1000).fill("a".repeat(64)) } });
  const large = await fetch(`${base}/api/control/triage`,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: many });
  assert.equal(large.status, 202);
  assert.equal(sent.at(-1)[2], many);
});

test("forwards the assistant chat only for this site and well-formed run IDs", async () => {
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url, init) => {
    sent.push([url, init.method, init.body]);
    return Response.json({ id: "caresp_1", status: "queued" }, { status: 202 });
  } };
  const base = await start({ hosted: false, functionApp });
  const post = (origin) => fetch(`${base}/api/chat`,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: '{"message":"Hi"}' });

  assert.equal((await post("https://evil.example")).status, 403);
  assert.equal((await fetch(`${base}/api/chat?id=..%2Fpull`)).status, 400);
  assert.equal(sent.length, 0);

  assert.equal((await post(base)).status, 202);
  await fetch(`${base}/api/chat?id=caresp_1`);
  await fetch(`${base}/api/chat`);
  assert.deepEqual(sent, [
    ["https://func.example/api/chat", "POST", '{"message":"Hi"}'],
    ["https://func.example/api/chat/caresp_1", "GET", undefined],
    ["https://func.example/api/chat", "GET", undefined],
  ]);
});

test("reads the saved tag colors, asking the Function App while there are none", async () => {
  let saved;
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url) => {
    sent.push(url);
    return Response.json({ mailboxes: ["#111"] });
  } };
  store.colors = async () => saved;
  const base = await start({ hosted: false, functionApp });
  const colors = async () => (await fetch(`${base}/api/colors`)).json();

  assert.deepEqual(await colors(), { mailboxes: ["#111"] });
  saved = { mailboxes: ["#222"] };
  assert.deepEqual(await colors(), saved);
  assert.deepEqual(sent, ["https://func.example/api/colors"]);

  const save = (origin) => fetch(`${base}/api/control/colors`,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: "{}" });
  assert.equal((await save("https://evil.example")).status, 403);
  assert.equal(sent.length, 1);
  assert.equal((await save(base)).status, 200);
  assert.equal(sent[1], "https://func.example/api/colors");
});

test("forwards mailbox sign-ins only for requests made by this site", async () => {
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url) => {
    sent.push(url);
    return Response.json({});
  } };
  const base = await start({ hosted: false, functionApp });
  const post = (path, origin) => fetch(base + path,
    { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: "{}" });

  for (const path of ["/api/control/connect", "/api/control/connect/finish"]) {
    assert.equal((await post(path, "https://evil.example")).status, 403);
    assert.equal((await post(path, base)).status, 200);
  }
  assert.deepEqual(sent, ["https://func.example/api/connect", "https://func.example/api/connect/finish"]);
});

test("serves an email's HTML as a locked-down page, or an empty one without it", async () => {
  const email = { mailbox: { name: "a&b" }, sourceId: "m/1=", data: {} };
  const emails = { ...store, get: async (itemId, type) => (itemId === id && type === "email" ? email : undefined) };
  const sent = [];
  let reply = () => Response.json({ html: "<p>Hi</p>" });
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url) => {
    sent.push(url);
    return reply();
  } };
  const server = createWebServer(emails, { hosted: false, functionApp });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const path = `http://127.0.0.1:${server.address().port}/api/items/email/${id}/html`;

  const page = await fetch(path);
  assert.match(await page.text(), /^<!doctype html><meta name="rich-email">.*<p>Hi<\/p>$/s);
  const policy = page.headers.get("content-security-policy");
  assert.match(policy, /default-src 'none'.*sandbox allow-same-origin/);
  assert.doesNotMatch(policy, /allow-scripts|script-src/);
  assert.deepEqual(sent, ["https://func.example/api/body?account=a%26b&id=m%2F1%3D"]);

  for (const without of [() => Response.json({}), () => Response.json({ error: "Gone." }, { status: 404 })]) {
    reply = without;
    const empty = await fetch(path);
    assert.deepEqual([empty.status, await empty.text()], [200, ""]);
  }
  assert.equal((await fetch(path.replace("/email/", "/calendar/"))).status, 404);
});

const days = { from: "2026-12-25T13:00:00Z", to: "2026-12-26T13:00:00Z", fromDay: "2026-12-26", toDay: "2026-12-27" };

test("the summary needs a date range and counts emails per label and without one", async () => {
  const base = await start({ hosted: false });
  for (const bad of [{}, { ...days, to: "tomorrow" }, { ...days, toDay: "" }]) {
    assert.equal((await fetch(`${base}/api/summary?${new URLSearchParams(bad)}`)).status, 400);
  }
  const { asked } = await (await fetch(`${base}/api/summary?${new URLSearchParams(days)}`)).json();

  const { totals } = summaryQueries(asked.range, asked.labels);
  assert.deepEqual(Object.keys(totals), ["All", "Action", "Info", "Clean", "None"]);
  assert.doesNotMatch(totals.All.query, /EXISTS/);
  assert.match(totals.Action.query, /AND EXISTS\(/);
  assert.match(totals.None.query, /AND NOT EXISTS\(/);
  assert.deepEqual(totals.None.parameters.map(({ value }) => value), ["Action", "Info", "Clean"]);
});

test("a date range takes emails by time, and all-day events by date", () => {
  const list = (type) => listQuery(parseFilter(new URLSearchParams({ type, ...days })));
  const values = ({ parameters }) => Object.fromEntries(parameters.slice(3).map(({ name, value }) => [name, value]));

  const emails = list("email");
  assert.match(emails.query, /c\.dateTime >= @start AND c\.dateTime < @end/);
  assert.deepEqual(values(emails), { "@start": days.from, "@end": days.to });

  const events = list("calendar");
  assert.match(events.query, /c\.data\.isAllDay = true AND c\.dateTime < @endDay AND \(c\.data\["end"\] > @startDay/);
  assert.match(events.query, /!= true AND c\.dateTime < @end AND \(c\.data\["end"\] > @start /);
  assert.deepEqual(values(events), {
    "@start": days.from, "@end": days.to, "@startDay": "2026-12-26T00:00:00Z", "@endDay": "2026-12-27T00:00:00Z",
  });
});

test("lists spam apart from the agenda, and follows spam agent runs with the spam agent", async () => {
  const asked = [];
  const sent = [];
  const spamStore = { ...store, spam: {
    list: async (filter) => { asked.push(filter); return [{ id }]; },
    get: async (itemId) => (itemId === id ? { id, data: {} } : undefined),
  } };
  const functionApp = { url: "https://func.example", key: "secret", fetch: async (url) => {
    sent.push(url);
    return Response.json({ id: "r1", status: "queued" });
  } };
  const server = createWebServer(spamStore, { hosted: false, functionApp });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  assert.equal((await fetch(`${base}/api/spam?mailbox=home&label=none&offset=-1`)).status, 200);
  assert.equal((await fetch(`${base}/api/spam?label=Clean`)).status, 200);
  assert.deepEqual(asked, [{ mailbox: "home", label: "none", offset: 0, limit: 50 }, { offset: 0, limit: 50 }]);
  assert.equal((await fetch(`${base}/api/spam/${id}`)).status, 200);
  assert.equal((await fetch(`${base}/api/spam/${"b".repeat(64)}`)).status, 404);
  const { query, parameters } = spamQuery({ mailbox: "x' OR 1=1", label: "Spam", offset: 0, limit: 50 });
  assert.ok(!query.includes("OR 1=1"));
  assert.deepEqual(parameters.map(({ name }) => name), ["@offset", "@limit", "@mailbox", "@label"]);

  await fetch(`${base}/api/control/triage?id=r1&task=spam`);
  await fetch(`${base}/api/control/triage?id=r1&task=other`);
  assert.deepEqual(sent, ["https://func.example/api/triage/r1?task=spam", "https://func.example/api/triage/r1"]);

  const without = await start({ hosted: false });
  assert.equal((await fetch(`${without}/api/spam`)).status, 501);
});

test("filters are passed to Cosmos DB as parameters", () => {
  const filter = parseFilter(new URLSearchParams(
    { type: "calendar", mailbox: "home", q: "x' OR 1=1", upcoming: "true", order: "oldest", offset: "-5" },
  ), new Date("2026-12-26T01:02:03.456Z"));
  const { query, parameters } = listQuery(filter);

  assert.ok(!query.includes("OR 1=1"));
  assert.match(query, /ORDER BY c\.dateTime ASC OFFSET @offset LIMIT @limit$/);
  assert.deepEqual(Object.fromEntries(parameters.map(({ name, value }) => [name, value])), {
    "@offset": 0, "@limit": 50, "@type": "calendar", "@mailbox": "home",
    "@from": "2026-12-26T01:02:03Z", "@search": "x' OR 1=1",
  });
  assert.ok(!listQuery(parseFilter(new URLSearchParams({ type: "bad" }))).query.includes("WHERE"));
  assert.match(listQuery(parseFilter(new URLSearchParams("type=calendar&order=newest"))).query, /c\.dateTime ASC/);
  assert.match(listQuery(parseFilter(new URLSearchParams("type=email"))).query, /c\.dateTime DESC/);

  const labelled = listQuery(parseFilter(new URLSearchParams("category=Clean&category=Action&category=Other")));
  assert.match(labelled.query, /FROM label IN c\.data\.categories WHERE [^)]*@category0, true\) OR [^)]*@category1, true\)\)/);
  assert.deepEqual(labelled.parameters.slice(2).map(({ value }) => value), ["Action", "Clean"]);

  const kept = listQuery(parseFilter(new URLSearchParams("category=Info&noDrawer=true"))).query;
  assert.match(kept, /EXISTS\(.* AND NOT \(IS_STRING\(c\.data\.folder\.name\) AND .*'\/Drawer', true\)\)\) ORDER BY/);
  assert.ok(!labelled.query.includes("Drawer"));
});
