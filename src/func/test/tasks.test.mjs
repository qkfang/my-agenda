import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, parseAction } from "../dist/actions.js";
import { signInScopes, TASK_SCOPES } from "../dist/auth.js";
import { taskQuery, parseTaskFilter } from "../dist/queries.js";
import { syncTasks, toTaskItem } from "../dist/tasks.js";

const mailbox = { name: "home", provider: "outlook", address: "me@hotmail.com" };
const list = { id: "L1", name: "Tasks", isDefault: true };

function memoryStore() {
  const items = new Map();
  const archived = [];
  return {
    items, archived,
    async read(id) { return items.get(id); },
    async create(item) {
      if (items.has(item.id)) return false;
      items.set(item.id, item);
      return true;
    },
    async replace(item) { items.set(item.id, item); },
    async archive(item) { archived.push(item); items.delete(item.id); },
    async ofMailbox() { return [...items.values()]; },
  };
}

test("only Outlook and Hotmail sign-ins ask for tasks", () => {
  assert.ok(signInScopes({ provider: "outlook" }).includes(TASK_SCOPES[0]));
  assert.ok(!signInScopes({ provider: "microsoft365" }).includes(TASK_SCOPES[0]));
});

test("a sign-in asks only for the mailbox's scopes", () => {
  const asked = (scopes) => signInScopes({ provider: "outlook", scopes })
    .filter((scope) => scope.startsWith("https:")).map((scope) => scope.split("/").at(-1));

  assert.deepEqual(asked(["Email"]), ["Mail.Read", "Mail.ReadWrite"]);
  assert.deepEqual(asked(["Calendar", "Task"]), ["Calendars.Read", "Calendars.ReadWrite", "Tasks.ReadWrite"]);
  assert.deepEqual(asked([]), []);
});

test("a due date is kept as the day it was set on", () => {
  const due = (dateTime) => toTaskItem(mailbox, list, { id: "1", dueDateTime: { dateTime } }, "now").data.due;
  assert.equal(due("2026-12-27T00:00:00.0000000"), "2026-12-27");
  // Midnight in Sydney, and in New York, given in UTC.
  assert.equal(due("2026-12-26T13:00:00.0000000"), "2026-12-27");
  assert.equal(due("2026-12-27T05:00:00.0000000"), "2026-12-27");
});

test("a pull saves tasks and archives those gone from To Do", async () => {
  const store = memoryStore();
  const writer = (tasks) => ({ lists: async () => [list], tasks: async () => tasks });
  await syncTasks(mailbox, writer([{ id: "a", title: "A" }, { id: "b", title: "B" }]), store,
    new Date("2026-12-26T00:00:00Z"));
  const result = await syncTasks(mailbox, writer([{ id: "a", title: "A", status: "completed" }]), store,
    new Date("2026-12-27T00:00:00Z"));
  assert.deepEqual(result.items, { created: 0, updated: 1, unchanged: 0, removed: 1 });
  assert.deepEqual(store.archived.map((item) => item.data.subject), ["B"]);
});

test("tasks are created, completed, changed and deleted in To Do, then saved", async () => {
  const tasks = memoryStore();
  const calls = [];
  const writer = {
    lists: async () => [list, { id: "L2", name: "Shopping", isDefault: false }],
    create: async (listId, input) => { calls.push(["create", listId, input]); return { id: "t", title: input.title }; },
    update: async (listId, id, input) => ({ id, title: "Milk", dueDateTime: { dateTime: `${input.due}T00:00:00` } }),
    complete: async (listId, id) => ({ id, title: "Milk", status: "completed" }),
    remove: async (listId, id) => { calls.push(["remove", listId, id]); },
  };
  const run = (body) => applyAction(parseAction({ type: "task", ...body }),
    { tasks, openTasks: async () => ({ writer, mailbox }) });

  const { item } = await run({ action: "create", mailbox: "home", list: "shopping", task: { title: "Milk" } });
  assert.deepEqual(calls[0], ["create", "L2", { title: "Milk" }]);
  assert.equal((await run({ action: "complete", id: item.id, value: true })).item.data.isCompleted, true);
  const updated = (await run({ action: "update", id: item.id, task: { due: "2026-12-30" } })).item;
  assert.equal(updated.dateTime, "2026-12-30T00:00:00Z");
  assert.deepEqual(await run({ action: "delete", id: item.id }), { deleted: true });
  assert.deepEqual(calls[1], ["remove", "L2", "t"]);
  assert.equal(tasks.archived.length, 1);
});

test("refuses an invalid task change", () => {
  const id = "a".repeat(64);
  for (const body of [
    { action: "create", mailbox: "home", task: {} },
    { action: "update", id, task: {} },
    { action: "update", id, task: { due: "2026-02-30" } },
    { action: "update", id, task: { importance: "urgent" } },
    { action: "complete", id },
  ]) {
    assert.throws(() => parseAction({ type: "task", ...body }), (error) => error.status === 400);
  }
});

test("lists open tasks unless asked otherwise", () => {
  assert.match(taskQuery(parseTaskFilter(new URLSearchParams())).query, /c\.data\.isCompleted = false/);
  assert.doesNotMatch(taskQuery(parseTaskFilter(new URLSearchParams("status=all"))).query, /isCompleted = /);
});
