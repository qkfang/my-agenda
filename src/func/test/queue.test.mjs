import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAction } from "../dist/actions.js";
import { IntegrationError } from "../dist/errors.js";
import { toItems } from "../dist/items.js";
import {
  decide, enqueue, parseDecision, parseRequester, runAction, runFromFeed, runWaiting, waitForAction,
} from "../dist/queue.js";

const mailbox = { name: "home", provider: "outlook", address: "me@hotmail.com" };
const now = new Date("2026-12-26T05:00:00Z");

function setup({ failures = 0 } = {}) {
  const [email] = toItems({
    pulledAt: "2026-12-26T00:00:00Z",
    emails: [{ id: "m1", receivedAt: "2026-12-25T10:00:00Z", subject: "Bill", isRead: false }],
    calendars: [],
  }, mailbox);
  const items = { read: async () => email, replace: async () => {} };

  // Like Cosmos DB, a replace only succeeds with the ETag that was read.
  const saved = new Map();
  let version = 0;
  const put = (action) => {
    const stored = { ...action, _etag: String(++version) };
    saved.set(action.id, stored);
    return { ...stored };
  };
  const queue = {
    create: async (action) => put(action),
    read: async (id) => saved.has(id) ? { ...saved.get(id) } : undefined,
    replace: async (action) => saved.get(action.id)?._etag === action._etag ? put(action) : undefined,
    list: async (status) => [...saved.values()].filter((action) => action.status === status),
  };

  const changes = [];
  const writer = { setRead: async (id, value) => {
    if (failures-- > 0) throw new IntegrationError("Outlook refused.", 409);
    changes.push([id, value]);
  } };
  const worker = { queue, store: items, open: async () => ({ writer, mailbox }), report: (error) => error, now };
  const request = (requester) => enqueue(
    parseAction({ type: "email", action: "read", id: email.id, value: true }), requester, { queue, items }, now);
  return { saved, changes, queue, worker, request };
}

const agent = parseRequester({ requestedBy: "triage", reason: "Already paid" });

test("web changes run at once, but an agent's wait for approval and rejected ones never run", async () => {
  const { saved, changes, queue, worker, request } = setup();

  const web = await request({ source: "web" });
  const done = await runAction(web.id, worker);
  assert.deepEqual([done.status, done.itemId], ["done", web.action.id]);

  const proposed = await request(agent);
  assert.deepEqual([proposed.status, proposed.requestedBy, proposed.target.subject], ["pending", "triage", "Bill"]);
  assert.equal(await runAction(proposed.id, worker), undefined);
  assert.equal(changes.length, 1);

  await decide(proposed.id, "approve", queue);
  await runAction(proposed.id, worker);
  assert.equal(changes.length, 2);

  const unwanted = await request(agent);
  await decide(unwanted.id, "reject", queue);
  await runWaiting(worker);
  assert.equal(saved.get(unwanted.id).status, "rejected");
  assert.equal(changes.length, 2);
  await assert.rejects(decide(unwanted.id, "approve", queue), (error) => error.status === 409);
});

test("only the assistant's new events and tasks are approved at once", async () => {
  const { queue } = setup();
  const event = { subject: "Lunch", start: "2026-12-27T01:00:00Z", end: "2026-12-27T02:00:00Z", isAllDay: false };
  const create = parseAction({ type: "calendar", action: "create", mailbox: "home", calendarId: "c1", event });
  const draft = parseAction({
    type: "email", action: "draft", mailbox: "home", draft: { to: [], cc: [], subject: "Hi", body: "Hello" },
  });
  const task = parseAction({ type: "task", action: "create", mailbox: "home", task: { title: "Milk" } });
  const remove = parseAction({ type: "task", action: "delete", id: "a".repeat(64) });
  const tasks = { read: async () => ({ mailbox, data: {} }) };
  const request = async (action, requestedBy) => {
    const queued = await enqueue(action, parseRequester({ requestedBy }), { queue, items: {}, tasks }, now);
    return [queued.status, queued.immediate];
  };

  assert.deepEqual(await request(create, "assistant-agent"), ["approved", true]);
  assert.deepEqual(await request(task, "assistant-agent"), ["approved", true]);
  assert.deepEqual(await request(task, "triage"), ["pending", false]);
  assert.deepEqual(await request(remove, "assistant-agent"), ["pending", false]);
  assert.deepEqual(await request(create, "triage"), ["pending", false]);
  assert.deepEqual(await request(draft, "assistant-agent"), ["pending", false]);
});

test("an email that cannot be reported as not spam still moves, and the action says why", async () => {
  const { queue, worker } = setup();
  const email = await worker.store.read();
  const spam = { read: async () => email, archive: async () => {} };
  const moved = [];
  const writer = {
    reportNotSpam: async () => { throw new IntegrationError("Outlook refused.", 409); },
    notSpam: async (id) => moved.push(id),
  };
  const store = { read: async () => undefined, create: async () => true, archive: async () => {} };
  const { id } = await enqueue(parseAction({ type: "email", action: "notSpam", id: email.id }), { source: "web" },
    { queue, items: store, spam }, now);

  const done = await runAction(id, { ...worker, store, spam, open: async () => ({ writer, mailbox }) });
  assert.deepEqual([done.status, done.reportError, moved], ["done", "Outlook refused.", ["m1"]]);
});

test("only a failed action can be retried, and it then runs at once", async () => {
  const { changes, queue, worker, request } = setup({ failures: 1 });
  const proposed = await request(agent);
  await assert.rejects(decide(proposed.id, "retry", queue), (error) => error.status === 409);
  await decide(proposed.id, "approve", queue);
  await runAction(proposed.id, worker);

  const retried = await decide(proposed.id, "retry", queue);
  assert.deepEqual([retried.status, retried.immediate, retried.error, retried.errorStatus],
    ["approved", true, undefined, undefined]);
  await runFromFeed([retried], worker);
  assert.equal(changes.length, 0);
  assert.equal((await runAction(proposed.id, worker)).status, "done");
  assert.equal(changes.length, 1);
  await assert.rejects(decide(proposed.id, "retry", queue), (error) => error.status === 409);
});

test("only a failed action can be cleared, and it then never runs again", async () => {
  const { saved, changes, queue, worker, request } = setup({ failures: 1 });
  const { id } = await request(agent);
  assert.deepEqual(parseDecision({ id, decision: "clear" }), { id, decision: "clear" });
  assert.throws(() => parseDecision({ id, decision: "toString" }), (error) => error.status === 400);
  await assert.rejects(decide(id, "clear", queue), (error) => error.status === 409);
  await decide(id, "approve", queue);
  await runAction(id, worker);

  const cleared = await decide(id, "clear", queue);
  assert.deepEqual([cleared.status, cleared.error, cleared.errorStatus], ["cleared", "Outlook refused.", 409]);
  await runFromFeed([cleared], worker);
  await runWaiting({ ...worker, now: new Date(now.getTime() + 16 * 60_000) });
  assert.equal(saved.get(id).status, "cleared");
  assert.equal(changes.length, 0);
  await assert.rejects(decide(id, "retry", queue), (error) => error.status === 409);
});

test("an action is carried out once, even with two workers, and a failure is not retried", async () => {
  const { changes, worker, request } = setup();
  const { id } = await request({ source: "web" });
  await Promise.all([runAction(id, worker), runAction(id, worker)]);
  assert.equal(changes.length, 1);

  const broken = setup({ failures: 1 });
  const queued = await broken.request({ source: "web" });
  const outcome = await runAction(queued.id, broken.worker);
  assert.deepEqual([outcome.status, outcome.error, outcome.errorStatus], ["failed", "Outlook refused.", 409]);
  assert.equal(await runAction(queued.id, broken.worker), undefined);
});

test("the change feed skips immediate changes and runs those approved after review", async () => {
  const { changes, queue, worker, request } = setup();
  const web = await request({ source: "web" });
  const proposed = await request(agent);
  assert.deepEqual([web.immediate, proposed.immediate], [true, false]);

  await runFromFeed([web, proposed], worker);
  assert.equal(changes.length, 0);

  const approved = await decide(proposed.id, "approve", queue);
  const short = { timeout: 20, interval: 5 };
  // Without a worker, the request gives up and reports the change as still queued.
  assert.equal((await waitForAction(approved.id, queue, short)).status, "approved");

  const waiting = waitForAction(approved.id, queue, { timeout: 5000, interval: 5 });
  await runFromFeed([web, approved], worker);
  assert.equal((await waiting).status, "done");
  assert.equal((await queue.read(web.id)).status, "approved");

  // The feed also reports the worker's own updates, which must not run again.
  await runFromFeed([await queue.read(approved.id)], worker);
  assert.equal(changes.length, 1);
});

test("the timer runs what was left waiting and closes interrupted changes without repeating them", async () => {
  const { saved, changes, queue, worker, request } = setup();
  const interrupted = await request({ source: "web" });
  await queue.replace({ ...interrupted, status: "running" });
  const waiting = await request({ source: "web" });

  // An immediate change that was only just added is left to its request.
  await runWaiting(worker);
  assert.deepEqual([saved.get(interrupted.id).status, saved.get(waiting.id).status], ["running", "approved"]);

  await runWaiting({ ...worker, now: new Date(now.getTime() + 16 * 60_000) });
  assert.deepEqual([saved.get(interrupted.id).status, saved.get(waiting.id).status], ["failed", "done"]);
  assert.equal(changes.length, 1);
});
