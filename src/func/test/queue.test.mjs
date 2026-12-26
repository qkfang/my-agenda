import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAction } from "../dist/actions.js";
import { IntegrationError } from "../dist/errors.js";
import { toItems } from "../dist/items.js";
import { decide, enqueue, parseRequester, runAction, runWaiting } from "../dist/queue.js";

const mailbox = { name: "home", provider: "outlook", address: "me@hotmail.com" };
const now = new Date("2026-12-26T05:00:00Z");

function setup({ fail } = {}) {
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
    if (fail) throw new IntegrationError("Outlook refused.", 409);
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
  assert.deepEqual([done.action.status, done.item.data.isRead], ["done", true]);

  const proposed = await request(agent);
  assert.deepEqual([proposed.status, proposed.requestedBy, proposed.target.subject], ["pending", "triage", "Bill"]);
  assert.equal(await runAction(proposed.id, worker), undefined);
  assert.equal(changes.length, 1);

  await decide(proposed.id, true, queue);
  await runAction(proposed.id, worker);
  assert.equal(changes.length, 2);

  const unwanted = await request(agent);
  await decide(unwanted.id, false, queue);
  await runWaiting(worker);
  assert.equal(saved.get(unwanted.id).status, "rejected");
  assert.equal(changes.length, 2);
  await assert.rejects(decide(unwanted.id, true, queue), (error) => error.status === 409);
});

test("an action is carried out once, even with two workers, and a failure is not retried", async () => {
  const { changes, worker, request } = setup();
  const { id } = await request({ source: "web" });
  await Promise.all([runAction(id, worker), runAction(id, worker)]);
  assert.equal(changes.length, 1);

  const broken = setup({ fail: true });
  const queued = await broken.request({ source: "web" });
  const outcome = await runAction(queued.id, broken.worker);
  assert.deepEqual([outcome.action.status, outcome.action.error], ["failed", "Outlook refused."]);
  assert.equal(await runAction(queued.id, broken.worker), undefined);
});

test("the timer runs what was left waiting and closes interrupted changes without repeating them", async () => {
  const { saved, changes, queue, worker, request } = setup();
  const interrupted = await request({ source: "web" });
  await queue.replace({ ...interrupted, status: "running" });
  const waiting = await request({ source: "web" });

  await runWaiting(worker);
  assert.deepEqual([saved.get(interrupted.id).status, saved.get(waiting.id).status], ["running", "done"]);

  await runWaiting({ ...worker, now: new Date(now.getTime() + 16 * 60_000) });
  assert.equal(saved.get(interrupted.id).status, "failed");
  assert.equal(changes.length, 1);
});
