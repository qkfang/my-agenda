import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTriage, readTriage, runTriage, startTriage } from "../dist/agent.js";

const id = "a".repeat(64);

function service(reply, status = 200) {
  const sent = [];
  return {
    sent,
    endpoint: "https://agent.example/openai",
    token: async () => "token",
    fetch: async (url, init) => {
      sent.push({ url, init });
      return Response.json(reply, { status });
    },
  };
}

const completed = (text) => ({ id: "caresp_1", status: "completed", agent_session_id: "s1",
  output: [{ type: "message", content: [{ type: "output_text", text }] }] });

test("keeps a well-formed filter and rejects anything that would widen the search", () => {
  const request = { task: "triage", filter: { mailbox: "home", since: "2026-01-31", unreadOnly: false }, limit: 5 };
  assert.deepEqual(parseTriage(request), request);
  assert.deepEqual(parseTriage({ task: "triage", filter: { ids: [id] } }).filter, { ids: [id] });
  assert.equal(parseTriage({ task: "triage", filter: { ids: Array(200).fill(id) }, limit: 200 }).filter.ids.length, 200);

  for (const extra of [{ filter: { mailBox: "home" } }, { filter: { ids: [] } }, { filter: { ids: ["1"] } },
    { filter: { since: "yesterday" } }, { filter: { unreadOnly: "yes" } }, { filters: {} }, { limit: 0 }]) {
    assert.throws(() => parseTriage({ task: "triage", ...extra }), (error) => error.status === 400, JSON.stringify(extra));
  }
  assert.throws(() => parseTriage({ task: "delete" }), (error) => error.status === 400);
  // The spam agent takes fewer conditions.
  assert.deepEqual(parseTriage({ task: "spam", filter: { mailbox: "home" } }), { task: "spam", filter: { mailbox: "home" } });
  assert.throws(() => parseTriage({ task: "spam", filter: { search: "x" } }), (error) => error.status === 400);
});

test("starts a background session with the request as the agent's input", async () => {
  const agent = service({ id: "caresp_1", status: "in_progress", agent_session_id: "s1", output: [] });
  const request = { task: "triage", filter: { ids: [id] } };

  assert.deepEqual(await startTriage(request, agent), { id: "caresp_1", status: "in_progress", sessionId: "s1" });
  const [{ url, init }] = agent.sent;
  assert.equal(url, "https://agent.example/openai/responses?api-version=v1");
  assert.equal(init.headers.Authorization, "Bearer token");
  const body = JSON.parse(init.body);
  assert.deepEqual([body.background, body.store, JSON.parse(body.input)], [true, true, request]);
});

test("returns the agent's report, and explains a run that gave none", async () => {
  const done = await readTriage("caresp_1", service(completed('{"matched":2}')));
  assert.deepEqual([done.status, done.report], ["completed", { matched: 2 }]);

  for (const reply of [completed('{"error":"Bad filter."}'), completed("Sure, done!"), { id: "x", status: "failed" }]) {
    const run = await readTriage("caresp_1", service(reply));
    assert.equal(run.status, "failed");
    assert.ok(run.error);
  }
  await assert.rejects(readTriage("caresp_1", service({}, 404)), (error) => error.status === 404);
  assert.throws(() => readTriage("../agents", service({})), (error) => error.status === 400);
});

test("waits for a run to end, but not forever", async () => {
  const request = { task: "triage", filter: { ids: [id] } };
  const running = { id: "caresp_1", status: "in_progress" };
  let time = 0;
  const sleep = async (ms) => { time += ms; };
  const replies = [running, running, completed('{"matched":1}')];
  const agent = { ...service(), fetch: async () => Response.json(replies.shift()) };
  assert.equal((await runTriage(request, agent, sleep, () => time)).status, "completed");
  assert.equal(replies.length, 0);

  time = 0;
  assert.equal((await runTriage(request, service(running), sleep, () => time)).status, "in_progress");
  assert.equal(time, 5 * 60_000);
});
