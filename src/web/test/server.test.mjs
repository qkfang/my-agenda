import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createWebServer, parseFilter } from "../dist/server.js";
import { listQuery } from "../dist/store.js";

const id = "a".repeat(64);
const store = {
  mailboxes: async () => [{ name: "home" }],
  list: async () => [{ id }],
  get: async (itemId, type) => (itemId === id && type === "email" ? { id, data: {} } : undefined),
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
  for (const path of ["/", "/api/items", `/api/items/email/${id}`, "/api/mailboxes"]) {
    for (const headers of [{}, { "x-ms-client-principal-id": "someone" }]) {
      assert.equal((await fetch(base + path, { headers })).status, 403, path);
    }
    assert.equal((await fetch(base + path, { headers: { "x-ms-client-principal-id": "me" } })).status, 200, path);
  }
  const unconfigured = await start({ hosted: true });
  assert.equal((await fetch(unconfigured, { headers: { "x-ms-client-principal-id": "" } })).status, 403);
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
});
