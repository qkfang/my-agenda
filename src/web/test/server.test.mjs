import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createWebServer } from "../dist/server.js";

const id = "a".repeat(64);
const servers = [];
after(() => servers.forEach((server) => server.close()));

/** A Function App that notes what it is asked. */
function fake(reply = () => Response.json({}), options = {}) {
  const sent = [];
  const functionApp = { url: "https://func.example", key: "secret", ...options, fetch: async (url, init) => {
    sent.push({ url: url.replace("https://func.example/api/", ""), init });
    return reply(url);
  } };
  return { functionApp, sent };
}

async function start(options) {
  const server = createWebServer({ functionApp: fake().functionApp, ...options });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

const urls = (sent) => sent.map(({ url }) => url);
const calls = (sent) => sent.map(({ url, init }) => [url, init.method, init.body]);
const json = (origin, body = "{}") =>
  ({ method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body });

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
  // Without its own icon, Android Chrome offers only a shortcut, not an install.
  const icon = await fetch(`${base}/favicon.svg`);
  assert.deepEqual([icon.status, icon.headers.get("content-type")], [200, "image/svg+xml"]);

  for (const path of ["/app.js", "/calendar.js", "/api/items", `/api/items/email/${id}`, "/api/mailboxes",
    "/api/approvals", "/api/control/mailboxes", "/api/options?mailbox=home", "/constructor"]) {
    assert.equal((await fetch(base + path)).status, 401, path);
  }
  assert.equal((await fetch(`${base}/api/actions`, json(base))).status, 401);
});

test("tells the signed-in user when they signed in", async () => {
  const base = await start({ hosted: true, allowedUserId: "me" });
  const me = async (claims) => {
    const principal = claims && Buffer.from(JSON.stringify({ claims })).toString("base64");
    const headers = { "x-ms-client-principal-id": "me", ...(principal && { "x-ms-client-principal": principal }) };
    return (await fetch(`${base}/api/me`, { headers })).json();
  };

  assert.deepEqual(await me([{ typ: "iat", val: "1798416000" }]), { signedInAt: "2026-12-28T00:00:00.000Z" });
  assert.deepEqual(await me([]), {});
  assert.deepEqual(await me(), {});
});

test("puts every page's file into the app page", async () => {
  const base = await start({ hosted: false });
  const html = await (await fetch(base)).text();
  assert.doesNotMatch(html, /<!-- include /);
  for (const page of ["home", "summary", "agenda", "tasks", "spam", "assistant", "approvals", "control"]) {
    assert.match(html, new RegExp(`id="${page}-page"`), page);
  }
});

test("serves only the listed files and well-formed data requests", async () => {
  const { functionApp, sent } = fake();
  const base = await start({ hosted: false, functionApp });
  assert.match((await fetch(base)).headers.get("content-security-policy"), /default-src 'self'/);
  for (const path of ["/package.json", "/..%2fpackage.json", `/api/items/other/${id}`, "/api/items/email/short",
    "/api/events", "/api/status", "/api/data/items", "/constructor"]) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
  assert.equal(sent.length, 0);
});

test("reads saved data from the Function App's data APIs, with the key", async () => {
  const { functionApp, sent } = fake(() => Response.json({ error: "Not found." }, { status: 404 }));
  const base = await start({ hosted: false, functionApp });
  const paths = ["colors", "mailboxes", "approvals", "summary?from=a&to=b", "items?q=a%26b&category=Info",
    `items/calendar/${id}`, "spam?mailbox=home&label=none", `spam/${id}`];

  for (const path of paths) {
    const reply = await fetch(`${base}/api/${path}`);
    assert.deepEqual([reply.status, await reply.json()], [404, { error: "Not found." }], path);
  }
  assert.deepEqual(urls(sent), paths.map((path) => `data/${path}`));
  assert.ok(sent.every(({ init }) => init.method === "GET" && init.headers["x-functions-key"] === "secret"));
});

test("forwards changes to the Function App only for requests made by this site", async () => {
  const { functionApp, sent } = fake(() => Response.json({ error: "Sign in again." }, { status: 409 }));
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
  assert.equal((await fetch(`${base}/api/decisions`, json("https://evil.example"))).status, 403);
  await fetch(`${base}/api/decisions`, json(base));
  await fetch(`${base}/api/options?mailbox=a%26b`);
  assert.deepEqual(sent.map(({ url, init }) => [url, init.method, init.headers["x-functions-key"]]), [
    ["actions", "POST", "secret"],
    ["decisions", "POST", "secret"],
    ["options?account=a%26b", "GET", "secret"],
  ]);
});

test("read-only, only the data APIs are called", async () => {
  const { functionApp, sent } = fake(() => Response.json({ mailbox: { name: "home" }, sourceId: "m1" }),
    { readOnly: true });
  const base = await start({ hosted: false, functionApp });

  assert.equal((await fetch(`${base}/api/actions`, json(base))).status, 501);
  for (const path of ["/api/options?mailbox=home", "/api/control/mailboxes", "/api/chat"]) {
    assert.equal((await fetch(base + path)).status, 501, path);
  }
  assert.equal(await (await fetch(`${base}/api/items/email/${id}/html`)).text(), "");
  await fetch(`${base}/api/items`);
  assert.deepEqual(urls(sent), [`data/items/email/${id}`, "data/items"]);
});

test("the control plane lists mailboxes and pulls one at a time, only for this site", async () => {
  const { functionApp, sent } = fake(() => Response.json([]));
  const base = await start({ hosted: false, functionApp });
  const post = (path, origin = base) => fetch(base + path, json(origin));

  assert.equal((await post("/api/control/pull?mailbox=home", "https://evil.example")).status, 403);
  assert.equal((await post("/api/control/pull")).status, 400);
  assert.equal((await fetch(`${base}/api/control/pull?mailbox=home`)).status, 404);
  assert.equal(sent.length, 0);

  assert.equal((await fetch(`${base}/api/control/mailboxes`)).status, 200);
  assert.equal((await post("/api/control/pull?mailbox=a%26b")).status, 200);
  assert.deepEqual(sent.map(({ url, init }) => [url, init.method]),
    [["mailboxes", "GET"], ["pull?account=a%26b", "POST"]]);
});

test("starts and follows agent runs, only for this site and well-formed run IDs", async () => {
  const { functionApp, sent } = fake(() => Response.json({ id: "caresp_1", status: "queued" }, { status: 202 }));
  const base = await start({ hosted: false, functionApp });
  const post = (origin, body = '{"task":"triage"}') => fetch(`${base}/api/control/triage`, json(origin, body));

  assert.equal((await post("https://evil.example")).status, 403);
  for (const query of ["", "?id=..%2Fpull", "?id=a%3Fb"]) {
    assert.equal((await fetch(`${base}/api/control/triage${query}`)).status, 400, query);
  }
  assert.equal(sent.length, 0);

  assert.equal((await post(base)).status, 202);
  await fetch(`${base}/api/control/triage?id=caresp_1`);
  // Only the spam agent knows its own runs.
  await fetch(`${base}/api/control/triage?id=r1&task=spam`);
  await fetch(`${base}/api/control/triage?id=r1&task=other`);
  assert.deepEqual(calls(sent), [
    ["triage", "POST", '{"task":"triage"}'],
    ["triage/caresp_1", "GET", undefined],
    ["triage/r1?task=spam", "GET", undefined],
    ["triage/r1", "GET", undefined],
  ]);

  // Far more email IDs than other requests are allowed to carry.
  const many = JSON.stringify({ task: "triage", filter: { ids: Array(1000).fill(id) } });
  assert.equal((await post(base, many)).status, 202);
  assert.equal(sent.at(-1).init.body, many);
});

test("forwards the assistant chat only for this site and well-formed run IDs", async () => {
  const { functionApp, sent } = fake(() => Response.json({ id: "caresp_1", status: "queued" }, { status: 202 }));
  const base = await start({ hosted: false, functionApp });
  const post = (origin) => fetch(`${base}/api/chat`, json(origin, '{"message":"Hi"}'));

  assert.equal((await post("https://evil.example")).status, 403);
  assert.equal((await fetch(`${base}/api/chat?id=..%2Fpull`)).status, 400);
  assert.equal(sent.length, 0);

  assert.equal((await post(base)).status, 202);
  await fetch(`${base}/api/chat?id=caresp_1`);
  await fetch(`${base}/api/chat`);
  assert.deepEqual(calls(sent),
    [["chat", "POST", '{"message":"Hi"}'], ["chat/caresp_1", "GET", undefined], ["chat", "GET", undefined]]);
});

test("saves tag colors and forwards mailbox sign-ins only for requests made by this site", async () => {  const { functionApp, sent } = fake();
  const base = await start({ hosted: false, functionApp });

  for (const path of ["/api/control/colors", "/api/control/connect", "/api/control/connect/finish",
    "/api/control/group", "/api/control/scopes"]) {
    assert.equal((await fetch(base + path, json("https://evil.example"))).status, 403);
    assert.equal((await fetch(base + path, json(base))).status, 200);
  }
  assert.deepEqual(urls(sent), ["colors", "connect", "connect/finish", "mailboxes", "mailboxes"]);
});

test("serves an email's HTML as a locked-down page, or an empty one without it", async () => {
  let reply = () => Response.json({ html: "<p>Hi</p>" });
  const { functionApp, sent } = fake((url) => {
    if (url.includes("/body?")) return reply();
    return url.endsWith(id)
      ? Response.json({ mailbox: { name: "a&b" }, sourceId: "m/1=", data: {} })
      : Response.json({ error: "Not found." }, { status: 404 });
  });
  const base = await start({ hosted: false, functionApp });
  const path = `${base}/api/items/email/${id}/html`;

  const page = await fetch(path);
  assert.match(await page.text(), /^<!doctype html><meta name="rich-email">.*<p>Hi<\/p>$/s);
  const policy = page.headers.get("content-security-policy");
  assert.match(policy, /default-src 'none'.*sandbox allow-same-origin/);
  assert.doesNotMatch(policy, /allow-scripts|script-src/);
  assert.deepEqual(urls(sent), [`data/items/email/${id}`, "body?account=a%26b&id=m%2F1%3D"]);

  for (const without of [() => Response.json({}), () => Response.json({ error: "Gone." }, { status: 404 })]) {
    reply = without;
    const empty = await fetch(path);
    assert.deepEqual([empty.status, await empty.text()], [200, ""]);
  }
  assert.equal((await fetch(`${base}/api/items/email/${"b".repeat(64)}/html`)).status, 404);
  assert.equal((await fetch(path.replace("/email/", "/calendar/"))).status, 404);
});

test("forwards tags, spam labels and counts, changes only for this site", async () => {
  const { functionApp, sent } = fake();
  const base = await start({ hosted: false, functionApp });

  for (const path of ["/api/tags", "/api/spam-labels"]) {
    assert.equal((await fetch(base + path, json("https://evil.example"))).status, 403);
    assert.equal((await fetch(base + path, json(base))).status, 200);
  }
  for (const list of ["items", "tasks", "spam"]) await fetch(`${base}/api/facets/${list}?tag=a`);
  assert.equal((await fetch(`${base}/api/facets/chats`)).status, 404);
  assert.deepEqual(urls(sent),
    ["tags", "spam-labels", "data/facets/items?tag=a", "data/facets/tasks?tag=a", "data/facets/spam?tag=a"]);
});

test("reads tasks and a mailbox's task lists from the Function App", async () => {
  const { functionApp, sent } = fake();
  const base = await start({ hosted: false, functionApp });
  for (const path of ["/api/tasks?status=all", `/api/tasks/${id}`, "/api/options?mailbox=home&tasks=true"]) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  assert.deepEqual(urls(sent), ["data/tasks?status=all", `data/tasks/${id}`, "options?account=home&tasks=true"]);
});
