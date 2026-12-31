// Microsoft To Do tasks of Outlook and Hotmail mailboxes: pulls, changes and their saved copies.
import { allows } from "./accounts.js";
import type { Account } from "./accounts.js";
import { invalid } from "./actions.js";
import { IntegrationError } from "./errors.js";
import { getAll, GRAPH } from "./graph.js";
import { sendJson } from "./http.js";
import type { RequestOptions } from "./http.js";
import { changeItem, replaceItem, saveItems, toItem } from "./items.js";
import type { AgendaItem, ItemStore, Mailbox } from "./items.js";

const MAX_NOTES = 20_000;
const IMPORTANCE = ["low", "normal", "high"] as const;

/** Outlook and Hotmail mailboxes with the Task scope. */
export const hasTasks = (account: Pick<Account, "provider" | "scopes">) => allows(account, "Task");

export type TaskList = { id: string; name: string; isDefault: boolean };

/** What to set on a task. A field left out stays as it is; a null "due" removes the date. */
export type TaskInput = {
  title?: string;
  /** A date such as 2026-12-27. */
  due?: string | null;
  notes?: string;
  importance?: typeof IMPORTANCE[number];
};

export type TaskAction =
  /** Without "listId" or "list" (a list's name), the task goes in the default list. */
  | { type: "task"; action: "create"; mailbox: string; listId?: string; list?: string; task: TaskInput & { title: string } }
  | { type: "task"; action: "update"; id: string; task: TaskInput }
  | { type: "task"; action: "complete"; id: string; value: boolean }
  | { type: "task"; action: "delete"; id: string };

export function taskInput(value: unknown): TaskInput {
  const task = (value ?? {}) as Record<string, unknown>;
  const result: TaskInput = {};
  if (task.title !== undefined) {
    const title = typeof task.title === "string" ? task.title.trim() : "";
    if (!title || title.length > 255 || /[\u0000-\u001f]/.test(title)) {
      throw invalid("\"title\" needs 1-255 characters on one line");
    }
    result.title = title;
  }
  if (task.due !== undefined) {
    const { due } = task;
    if (due === null || due === "") result.due = null;
    else if (typeof due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(due) && !Number.isNaN(Date.parse(due)) &&
        new Date(due).toISOString().startsWith(due)) result.due = due;
    else throw invalid("\"due\" must be a date such as 2026-12-27");
  }
  if (task.notes !== undefined) {
    const notes = typeof task.notes === "string" ? task.notes.replace(/\r\n?/g, "\n").trim() : undefined;
    if (notes === undefined || notes.length > MAX_NOTES || /[\u0000-\u0008\u000b-\u001f]/.test(notes)) {
      throw invalid(`"notes" needs up to ${MAX_NOTES} characters of plain text`);
    }
    result.notes = notes;
  }
  if (task.importance !== undefined) {
    const importance = IMPORTANCE.find((each) => each === task.importance);
    if (!importance) throw invalid(`"importance" must be one of ${IMPORTANCE.join(", ")}`);
    result.importance = importance;
  }
  return result;
}

interface GraphList { id: string; displayName?: string; wellknownListName?: string }
export interface GraphTask {
  id: string;
  title?: string;
  status?: string;
  importance?: string;
  dueDateTime?: { dateTime: string };
  completedDateTime?: { dateTime: string };
  createdDateTime?: string;
  body?: { content?: string };
}

// To Do keeps a due date as midnight in the zone it was set in, which Graph may give in UTC. Adding
// 13 hours finds the date again for zones from UTC-10 to UTC+13.
const dueDate = (dateTime: string) =>
  new Date(Date.parse(`${dateTime.slice(0, 19)}Z`) + 13 * 3_600_000).toISOString().slice(0, 10);

export function toTaskItem(mailbox: Mailbox, list: TaskList, task: GraphTask, now: string): AgendaItem {
  const due = task.dueDateTime && dueDate(task.dueDateTime.dateTime);
  const completed = task.completedDateTime?.dateTime.slice(0, 10);
  const data = {
    subject: task.title ?? "",
    list: { id: list.id, name: list.name },
    status: task.status ?? "notStarted",
    isCompleted: task.status === "completed",
    importance: task.importance ?? "normal",
    ...(due && { due }),
    ...(completed && { completed }),
    body: task.body?.content?.slice(0, MAX_NOTES) ?? "",
  };
  const dateTime = due ? `${due}T00:00:00Z` : task.createdDateTime ?? now;
  return toItem(mailbox, "task", task.id, dateTime, data, now);
}

function graphChanges({ title, due, notes, importance }: TaskInput) {
  return {
    ...(title !== undefined && { title }),
    ...(due !== undefined && { dueDateTime: due && { dateTime: `${due}T00:00:00`, timeZone: "UTC" } }),
    ...(notes !== undefined && { body: { content: notes, contentType: "text" } }),
    ...(importance !== undefined && { importance }),
  };
}

export function graphTasks(token: string, options: RequestOptions = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  const tasksIn = (listId: string) => `me/todo/lists/${encodeURIComponent(listId)}/tasks`;
  const task = (listId: string, id: string) => `${tasksIn(listId)}/${encodeURIComponent(id)}`;
  const send = async (method: string, path: string, body?: unknown) =>
    await sendJson("Microsoft To Do", method, GRAPH + path, headers, body, options) as GraphTask;

  return {
    /** The default list first. */
    async lists(): Promise<TaskList[]> {
      const lists = await getAll<GraphList>("me/todo/lists", token, options);
      return lists
        .map(({ id, displayName, wellknownListName }) =>
          ({ id, name: displayName ?? "", isDefault: wellknownListName === "defaultList" }))
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    },
    tasks: (listId: string) => getAll<GraphTask>(`${tasksIn(listId)}?$top=100`, token, options),
    // A new task has no due date to remove.
    create: (listId: string, { due, ...input }: TaskInput) =>
      send("POST", tasksIn(listId), graphChanges({ ...input, ...(due && { due }) })),
    update: (listId: string, id: string, input: TaskInput) => send("PATCH", task(listId, id), graphChanges(input)),
    complete: (listId: string, id: string, done: boolean) =>
      send("PATCH", task(listId, id), { status: done ? "completed" : "notStarted" }),
    async remove(listId: string, id: string) {
      await send("DELETE", task(listId, id));
    },
  };
}

export type TaskWriter = ReturnType<typeof graphTasks>;

/** The tasks container, kept apart from the agenda. */
export interface TaskStore extends ItemStore {
  /** Moves a task to the archive container, so nothing is lost. */
  archive(item: AgendaItem, deletedAt: string): Promise<void>;
  /** A mailbox's saved tasks. */
  ofMailbox(mailbox: string): Promise<AgendaItem[]>;
}

/** Saves every task of every list, and archives the saved ones that are no longer in To Do. */
export async function syncTasks(
  mailbox: Mailbox, writer: Pick<TaskWriter, "lists" | "tasks">, store: TaskStore, now = new Date(),
) {
  const pulledAt = now.toISOString();
  const items: AgendaItem[] = [];
  for (const list of await writer.lists()) {
    items.push(...(await writer.tasks(list.id)).map((task) => toTaskItem(mailbox, list, task, pulledAt)));
  }
  const counts = await saveItems(items, store);
  const listed = new Set(items.map((item) => item.id));
  let removed = 0;
  for (const item of await store.ofMailbox(mailbox.name)) {
    // One changed since the pull started, such as a new task, may be too new to be listed.
    if (listed.has(item.id) || item.updatedAt >= pulledAt) continue;
    await store.archive(item, pulledAt);
    removed++;
  }
  return { pulledAt, tasks: items.length, items: { ...counts, removed } };
}

export interface TaskDependencies {
  /** Missing when there is no container for tasks. */
  tasks?: TaskStore | undefined;
  /** Signs in to the mailbox with access to its tasks. */
  openTasks?(mailbox: string): Promise<{ writer: TaskWriter; mailbox: Mailbox }>;
  now?: Date;
}

export async function applyTaskAction(action: TaskAction, { tasks, openTasks, now = new Date() }: TaskDependencies) {
  if (!tasks || !openTasks) throw new IntegrationError("The tasks container is not set up. Run deploy.ps1.", 500);
  const changedAt = now.toISOString();

  if (action.action === "create") {
    const { writer, mailbox } = await openTasks(action.mailbox);
    const lists = await writer.lists();
    const name = action.list?.toLowerCase();
    const list = action.listId !== undefined ? lists.find((each) => each.id === action.listId)
      : name !== undefined ? lists.find((each) => each.name.toLowerCase() === name)
      : lists[0];
    if (!list) throw invalid("this mailbox has no such task list");
    const item = toTaskItem(mailbox, list, await writer.create(list.id, action.task), changedAt);
    if (!await tasks.create(item)) return { item: await replaceItem(item, tasks) };
    return { item };
  }

  const item = await tasks.read(action.id, "task");
  if (!item) throw new IntegrationError("That task is not saved.", 404);
  const { writer } = await openTasks(item.mailbox.name);
  const { list } = item.data as { list: TaskList };

  if (action.action === "delete") {
    await writer.remove(list.id, item.sourceId);
    await tasks.archive(item, changedAt);
    return { deleted: true };
  }
  const task = action.action === "complete"
    ? await writer.complete(list.id, item.sourceId, action.value)
    : await writer.update(list.id, item.sourceId, action.task);
  const { data } = toTaskItem(item.mailbox, list, task, changedAt);
  const changed = changeItem({ ...item, data }, {}, changedAt);
  const due = (data as { due?: string }).due;
  const updated = { ...changed, ...(due && { dateTime: `${due}T00:00:00Z` }) };
  return { item: await replaceItem(updated, tasks) };
}
