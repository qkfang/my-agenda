import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { readData } from "../dist/data.js";
import { toRequest, toResult } from "../dist/mcp.js";
import {
  emailSearchQuery, facetQuery, listQuery, parseFilter, parseTaskFilter, spamQuery, summaryQueries, taskQuery,
} from "../dist/queries.js";
import { APIS } from "../dist/tools.js";

const id = "a".repeat(64);
const days = { from: "2026-12-25T13:00:00Z", to: "2026-12-26T13:00:00Z", fromDay: "2026-12-26", toDay: "2026-12-27" };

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

  const spam = spamQuery({ mailbox: "x' OR 1=1", label: "Spam", offset: 0, limit: 50 });
  assert.ok(!spam.query.includes("OR 1=1"));
  assert.deepEqual(spam.parameters.map(({ name }) => name), ["@offset", "@limit", "@mailbox", "@label"]);
});

test("the summary counts emails per label and without one", () => {
  const { totals } = summaryQueries(days, ["Action", "Info", "Clean"]);
  assert.deepEqual(Object.keys(totals), ["All", "Action", "Info", "Clean", "None"]);
  assert.doesNotMatch(totals.All.query, /EXISTS/);
  assert.match(totals.Action.query, /AND EXISTS\(/);
  assert.match(totals.None.query, /AND NOT EXISTS\(/);
  assert.deepEqual(totals.None.parameters.map(({ value }) => value), ["Action", "Info", "Clean"]);
});

test("an agent's email search applies every condition, and pages only when asked", () => {
  const { query, parameters } = emailSearchQuery({
    ids: [id], search: "x' OR 1=1", category: "Action", unreadOnly: true, unlabelledOnly: true,
  });
  assert.ok(!query.includes("OR 1=1"));
  assert.match(query, /ARRAY_CONTAINS\(@ids, c\.id\).*CONTAINS\(c\.data\.body, @search, true\)/);
  assert.match(query, /c\.data\.isRead = false AND NOT EXISTS\(.*ORDER BY c\.dateTime DESC$/);
  // The two category conditions must not share parameter names.
  const names = parameters.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
  assert.match(emailSearchQuery({ limit: 5 }).query, /OFFSET @offset LIMIT @limit$/);
});

test("lists filter by folder, tag and no category, with parameters", () => {
  const list = (text) => listQuery(parseFilter(new URLSearchParams(text)));
  const values = ({ parameters }) => parameters.slice(2).map(({ value }) => value);

  const chosen = list("type=email&folder=x'%20OR%201=1&tag=Family&noDrawer=true&category=None&category=Info");
  assert.ok(!chosen.query.includes("OR 1=1"));
  assert.deepEqual(values(chosen), ["email", "Info", "Action", "Info", "Clean", "x' OR 1=1", "Family"]);
  // "No category" is of emails only.
  assert.match(chosen.query,
    /\(EXISTS\(.*\) OR \(c\.type = 'email' AND NOT EXISTS\(.*\)\)\) AND \(STRINGEQUALS\(c\.data\.folder\.name, @folder/);
  assert.match(chosen.query, /FROM tag IN c\.tags WHERE STRINGEQUALS\(tag, @tag, true\)/);
  // A chosen folder is shown even if it is Drawer, and Inbox takes emails without one.
  assert.ok(!chosen.query.includes("'Drawer'"));
  assert.match(list("folder=Inbox").query, /NOT IS_STRING\(c\.data\.folder\.name\)\) OR STRINGEQUALS/);
  assert.match(taskQuery(parseTaskFilter(new URLSearchParams("tag=a&notes=true"))).query,
    /c\.data\.body AS notes FROM c WHERE .*@tag/);
});

test("counts what each navigation entry would show, keeping the other filters", async () => {
  const rows = [
    { folder: "Inbox", categories: ["Info"], tags: ["Trip"] },
    { folder: "Bills", categories: ["Action"], tags: ["trip", "Pay"] },
    { folder: "Inbox/Drawer", categories: [] },
    {},
  ];
  const asked = [];
  const facets = async (filter) => { asked.push(facetQuery(filter).query); return rows; };
  const stores = dependencies({ facets, spam: { facets: async () => [{ label: "Spam", tags: ["a"] }, {}] } });

  const found = await read("facets/items", { query: "type=email&folder=Bills&noDrawer=true" }, stores);
  // Folders ignore the chosen folder; the rest count within it.
  assert.deepEqual(found.folders.map(({ name, count }) => [name, count]),
    [["Bills", 1], ["Inbox", 2], ["Inbox/Drawer", 1]]);
  assert.deepEqual(found.categories.map(({ count }) => count), [1, 0, 0, 0]);
  assert.deepEqual(found.tags, [{ name: "Pay", count: 1 }, { name: "trip", count: 1 }]);
  assert.ok(!/@folder|OFFSET|Drawer/.test(asked[0]));

  const all = await read("facets/items", { query: "type=email&noDrawer=true&tag=TRIP" }, stores);
  assert.deepEqual(all.categories.map(({ count }) => count), [1, 1, 0, 0]);
  assert.deepEqual(all.tags, [{ name: "Pay", count: 1 }, { name: "Trip", count: 2 }]);
  assert.deepEqual((await read("facets/spam", { query: "label=Spam" }, stores)).labels.map(({ count }) => count),
    [1, 0, 1]);
});

test("without a type, events are not counted in folders or categories", async () => {
  const rows = [
    { type: "email", categories: [] },
    { type: "calendar", tags: ["Trip"] },
    { type: "calendar", categories: ["Orphan"] },
  ];
  const stores = dependencies({ facets: async () => rows });
  const count = async (query) => read("facets/items", { query }, stores);

  const found = await count("");
  assert.deepEqual(found.folders, [{ name: "Inbox", count: 1 }]);
  assert.deepEqual(found.categories.map(({ count }) => count), [0, 0, 0, 1]);
  assert.deepEqual(found.tags, [{ name: "Trip", count: 1 }]);
  for (const query of ["folder=Inbox", "category=None"]) assert.deepEqual((await count(query)).tags, [], query);
});

function dependencies(data = {}) {
  return { data: () => data, colors: async () => ({ mailboxes: [] }), status: async () => [{ name: "home" }] };
}
const read = (path, { query, method = "GET", body } = {}, stores = dependencies()) =>
  readData({ method, path, query: new URLSearchParams(query), body }, stores);
const rejects = (promise, status) => assert.rejects(promise, (error) => error.status === status);

test("data APIs read saved items, and say what is missing or wrong", async () => {
  const stores = dependencies({
    get: async (itemId, type) => (itemId === id && type === "email" ? { id } : undefined),
    list: async () => Array(50).fill({ id }),
  });
  assert.deepEqual(await read(`items/email/${id}`, {}, stores), { id });
  await rejects(read(`items/calendar/${id}`, {}, stores), 404);
  await rejects(read("items/email/short", {}, stores), 404);
  assert.equal((await read("items", { query: "offset=100" }, stores)).next, 150);
  await rejects(read("summary", {}, stores), 400);
  // Without a spam container.
  await rejects(read("spam", {}, stores), 501);
  await rejects(read("nothing", {}, stores), 404);
  assert.deepEqual(await read("status"), [{ name: "home" }]);
});

test("a group is listed by the names of its mailboxes, and shown on the saved ones", async () => {
  const asked = [];
  const list = async (filter) => { asked.push(filter); return []; };
  const stores = {
    ...dependencies({ list, spam: { list }, tasks: { list }, mailboxes: async () => [{ name: "a" }, { name: "b" }] }),
    status: async () => [{ name: "a", group: "Focus" }, { name: "b" }, { name: "c", group: "Focus" }],
  };

  for (const path of ["items", "spam", "tasks"]) await read(path, { query: "group=Focus" }, stores);
  await read("items", { query: "group=Spare" }, stores);
  assert.deepEqual(asked.map(({ mailboxes }) => mailboxes), [["a", "c"], ["a", "c"], ["a", "c"], []]);
  for (const filter of asked.slice(0, 3)) {
    const toQuery = [listQuery, spamQuery, taskQuery][asked.indexOf(filter)];
    const { query, parameters } = toQuery(filter);
    assert.match(query, /ARRAY_CONTAINS\(@mailboxes, c\.mailbox\.name\)/);
    assert.deepEqual(parameters.find(({ name }) => name === "@mailboxes").value, ["a", "c"]);
  }
  await rejects(read("items", { query: "group=Other" }, stores), 400);
  assert.deepEqual(await read("mailboxes", {}, stores), [{ name: "a", group: "Focus" }, { name: "b" }]);
});

test("posted searches take only the agents' filter conditions", async () => {
  const asked = [];
  const stores = dependencies({
    searchEmails: async (search) => { asked.push(search); return []; },
    spam: { search: async (filter) => { asked.push(filter); return []; } },
  });
  const post = (path, body) => read(path, { method: "POST", body }, stores);

  await post("emails/search", { mailbox: "home", offset: 20 });
  await post("emails/search", { ids: [id] });
  await post("spam/search", { unlabelledOnly: true });
  assert.deepEqual(asked, [
    { mailbox: "home", offset: 20, limit: 1_000_000 }, { ids: [id] }, { unlabelledOnly: true },
  ]);
  for (const bad of [{ mailBox: "home" }, { limit: 0 }, { offset: "1" }]) {
    await rejects(post("emails/search", bad), 400);
  }
  await rejects(post("spam/search", { search: "x" }), 400);
  await rejects(post("items", {}), 404);
});

const tool = (api, name) => [APIS[api].route, APIS[api].tools.find((each) => each.name === name)];

test("a tool call becomes its API's request", async () => {
  const items = toRequest(...tool("mailData", "list_items"),
    { category: ["Action", "Info"], noDrawer: true, q: "a&b=c", offset: 50, mailbox: "" });
  assert.equal(items.method, "GET");
  assert.equal(items.params.path, "items");
  assert.deepEqual(items.query.getAll("category"), ["Action", "Info"]);
  assert.deepEqual([items.query.get("noDrawer"), items.query.get("q"), items.query.has("mailbox")],
    ["true", "a&b=c", false]);

  const item = toRequest(...tool("mailData", "get_item"), { type: "email", id });
  assert.equal(item.params.path, `items/email/${id}`);
  assert.equal(item.query.size, 0);

  const run = toRequest(...tool("mailTriageStatus", "get_triage_run"), { id: "r1", task: "spam" });
  assert.deepEqual([run.params.id, run.query.get("task")], ["r1", "spam"]);

  const pull = toRequest(...tool("mailPull", "pull_mail"), { account: "home", folder: "spam" });
  assert.equal(pull.method, "POST");
  assert.equal(pull.query.get("account"), "home");
  assert.deepEqual(await pull.json(), { folder: "spam" });
});

test("a tool's reply is the API's body, errors included", () => {
  assert.equal(toResult({ jsonBody: { a: 1 } }), '{"a":1}');
  assert.equal(toResult({ body: '{"raw":true}' }), '{"raw":true}');
  assert.equal(toResult({ status: 404, jsonBody: { error: "Not found." } }), '{"error":"Not found."}');
});

test("every API has MCP tools with their own names, and is registered", async () => {
  const names = Object.values(APIS).flatMap(({ tools }) => tools.map(({ name }) => name));
  assert.equal(new Set(names).size, names.length);
  const source = await readFile(new URL("../src/functions.ts", import.meta.url), "utf8");
  assert.deepEqual([...source.matchAll(/^api\("(\w+)"/gm)].map((match) => match[1]).sort(), Object.keys(APIS).sort());
});
