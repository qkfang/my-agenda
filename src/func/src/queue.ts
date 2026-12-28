import { randomUUID } from "node:crypto";
import { applyAction, invalid, isSpamAction, text } from "./actions.js";
import type { Action, Dependencies } from "./actions.js";
import { IntegrationError } from "./errors.js";
import type { ItemStore } from "./items.js";

// Longer than the function timeout, so a change still "running" by now was interrupted.
const STALE_AFTER = 15 * 60_000;
// How long the request that added an immediate change has to start it, before the timer does.
const IMMEDIATE_GRACE = 60_000;

export type Status = "pending" | "approved" | "running" | "done" | "failed" | "rejected" | "cleared";

/** The web app's changes are approved at once; an agent's wait for review, except as `autoApproved` says. */
export type Requester = { source: "web" } | { source: "agent"; requestedBy: string; reason?: string };

/** One item in the actions container: a change to a mailbox, and what became of it. */
export type QueuedAction = Requester & {
  id: string;
  status: Status;
  /** Run by the request that added it, so the change feed trigger skips it. */
  immediate: boolean;
  action: Action;
  /** What the change applies to, as it was when requested, for the reviewer. */
  target: {
    mailbox: string;
    subject?: string | undefined;
    sender?: string | undefined;
    preview?: string | undefined;
    dateTime?: string | undefined;
    end?: string | undefined;
    isAllDay?: boolean | undefined;
    location?: string | undefined;
  };
  createdAt: string;
  updatedAt: string;
  /** The saved item the change created or updated. */
  itemId?: string;
  /** Why the change could not be made, and the HTTP status that describes it. */
  error?: string;
  errorStatus?: number;
  /** Why an email moved out of spam could not also be reported as not spam. */
  reportError?: string;
  /** Set by Cosmos DB. */
  _etag?: string;
};

export interface ActionStore {
  create(action: QueuedAction): Promise<QueuedAction>;
  read(id: string): Promise<QueuedAction | undefined>;
  /** Saves only if unchanged since it was read; otherwise returns undefined. */
  replace(action: QueuedAction): Promise<QueuedAction | undefined>;
  /** Oldest first. */
  list(status: Status): Promise<QueuedAction[]>;
  /** What an agent proposed between two times, oldest first. */
  proposals(requestedBy: string, since: string, until: string): Promise<QueuedAction[]>;
}

export function parseRequester(value: unknown): Requester {
  const body = (value ?? {}) as Record<string, unknown>;
  const reason = text(body.reason ?? "", "reason", 500, 0);
  return { source: "agent", requestedBy: text(body.requestedBy, "requestedBy", 60), ...(reason && { reason }) };
}

export type Decision = "approve" | "reject" | "retry" | "clear";

const DECIDED = "That action has already been decided.";
const DECISIONS: Record<Decision, { from: Status; to: Status; refused: string }> = {
  approve: { from: "pending", to: "approved", refused: DECIDED },
  reject: { from: "pending", to: "rejected", refused: DECIDED },
  retry: { from: "failed", to: "approved", refused: "Only a failed action can be retried." },
  clear: { from: "failed", to: "cleared", refused: "Only a failed action can be cleared." },
};

export function parseDecision(value: unknown): { id: string; decision: Decision } {
  const { id, decision } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw invalid("\"id\" is not an action ID");
  if (typeof decision !== "string" || !Object.hasOwn(DECISIONS, decision)) {
    throw invalid("\"decision\" must be approve, reject, retry or clear");
  }
  return { id, decision: decision as Decision };
}

type Items = { items: ItemStore; spam?: ItemStore | undefined; tasks?: ItemStore | undefined };

async function describe(action: Action, { items, spam, tasks }: Items): Promise<QueuedAction["target"]> {
  if (action.type === "task") {
    if (action.action === "create") return { mailbox: action.mailbox, subject: action.task.title };
    const task = await tasks?.read(action.id, "task");
    if (!task) throw new IntegrationError("That task is not saved.", 404);
    const { subject, body } = task.data as { subject?: string; body?: string };
    return { mailbox: task.mailbox.name, subject, preview: body?.slice(0, 200) };
  }
  if (action.action === "create") return { mailbox: action.mailbox };
  if (action.action === "draft") return { mailbox: action.mailbox, subject: action.draft.subject };
  const item = await (isSpamAction(action) ? spam : items)?.read(action.id, action.type);
  if (!item) throw new IntegrationError("That item is not saved.", 404);
  const data = item.data as {
    subject?: string; preview?: string; from?: { address?: string }; end?: string; isAllDay?: boolean; location?: string;
  };
  return {
    mailbox: item.mailbox.name,
    subject: data.subject,
    sender: data.from?.address,
    preview: data.preview,
    dateTime: item.dateTime,
    end: data.end,
    isAllDay: data.isAllDay,
    location: data.location,
  };
}

/** A new event or task from the assistant involves no one else and was asked for in its chat, so it needs no review. */
function autoApproved(action: Action, requester: Requester) {
  if (requester.source === "web") return true;
  return requester.requestedBy === "assistant-agent" && action.action === "create" &&
    (action.type === "calendar" || action.type === "task");
}

export async function enqueue(
  action: Action, requester: Requester, stores: { queue: ActionStore } & Items,
  now = new Date(),
) {
  const createdAt = now.toISOString();
  const approved = autoApproved(action, requester);
  return stores.queue.create({
    ...requester,
    id: randomUUID(),
    status: approved ? "approved" : "pending",
    immediate: approved,
    action,
    target: await describe(action, stores),
    createdAt,
    updatedAt: createdAt,
  });
}

/** Approves or rejects a change waiting for review, or queues a failed one again or clears it. */
export async function decide(id: string, decision: Decision, queue: ActionStore, now = new Date()) {
  const action = await queue.read(id);
  if (!action) throw new IntegrationError("That action is not in the queue.", 404);
  const { from, to, refused } = DECISIONS[decision];
  if (action.status !== from) throw new IntegrationError(refused, 409);

  const { error: _, errorStatus: __, ...rest } = action;
  const decided = await queue.replace({
    // A cleared action keeps the reason it failed.
    ...(decision === "clear" ? action : rest),
    status: to,
    // A retry is asked for in the web app, so like its other changes it runs at once.
    ...(decision === "retry" && { immediate: true }),
    updatedAt: now.toISOString(),
  });
  if (!decided) throw new IntegrationError(refused, 409);
  return decided;
}

export interface Worker extends Dependencies {
  queue: ActionStore;
  /** Logs an error and returns one that is safe to save and show. */
  report(error: unknown): IntegrationError;
}

/**
 * Carries out one approved change. Returns undefined if it is not waiting, or another worker took it.
 * A failed change is not retried unless the user asks, so it is not applied twice by itself.
 */
export async function runAction(id: string, { queue, report, ...dependencies }: Worker) {
  const { now = new Date() } = dependencies;
  const save = (
    action: QueuedAction,
    changes: { status: Status; itemId?: string; error?: string; errorStatus?: number; reportError?: string },
  ) => queue.replace({ ...action, ...changes, updatedAt: now.toISOString() });
  const waiting = await queue.read(id);
  const claimed = waiting?.status === "approved" ? await save(waiting, { status: "running" }) : undefined;
  if (!claimed) return undefined;

  let result;
  try {
    result = await applyAction(claimed.action, dependencies);
  } catch (error) {
    const { message, status } = report(error);
    return save(claimed, { status: "failed", error: message, errorStatus: status });
  }
  return save(claimed, {
    status: "done",
    ...("item" in result && { itemId: result.item.id }),
    ...("unreported" in result && { reportError: report(result.unreported).message }),
  });
}

/** Runs the approved changes the change feed reports. Immediate ones are left to the request that added them. */
export async function runFromFeed(actions: Pick<QueuedAction, "id" | "status" | "immediate">[], worker: Worker) {
  for (const { id, status, immediate } of actions) {
    if (status === "approved" && !immediate) await runAction(id, worker);
  }
}

/** Waits for the worker to finish a change. After the timeout, returns it as it is. */
export async function waitForAction(id: string, queue: ActionStore, { timeout = 30_000, interval = 500 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const action = await queue.read(id);
    const unfinished = action?.status === "approved" || action?.status === "running";
    if (!unfinished || Date.now() >= deadline) return action;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

/** Runs the approved changes left waiting, and closes those whose worker stopped part way. */
export async function runWaiting(worker: Worker) {
  const { queue, now = new Date() } = worker;
  for (const action of await queue.list("running")) {
    if (now.getTime() - Date.parse(action.updatedAt) < STALE_AFTER) continue;
    await queue.replace({
      ...action, status: "failed", updatedAt: now.toISOString(),
      error: "The worker stopped before finishing. Check the mailbox before trying again.",
    });
  }
  for (const { id, immediate, updatedAt } of await queue.list("approved")) {
    if (immediate && now.getTime() - Date.parse(updatedAt) < IMMEDIATE_GRACE) continue;
    await runAction(id, worker);
  }
}
