import { randomUUID } from "node:crypto";
import { applyAction, invalid, text } from "./actions.js";
import type { Action, Dependencies } from "./actions.js";
import { IntegrationError } from "./errors.js";
import type { ItemStore } from "./items.js";

// Longer than the function timeout, so a change still "running" by now was interrupted.
const STALE_AFTER = 15 * 60_000;

export type Status = "pending" | "approved" | "running" | "done" | "failed" | "rejected";

/** The web app's changes are approved at once; an agent's wait for review. */
export type Requester = { source: "web" } | { source: "agent"; requestedBy: string; reason?: string };

/** One item in the actions container: a change to a mailbox, and what became of it. */
export type QueuedAction = Requester & {
  id: string;
  status: Status;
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
  /** Why the change could not be made. */
  error?: string;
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
}

export function parseRequester(value: unknown): Requester {
  const body = (value ?? {}) as Record<string, unknown>;
  const reason = text(body.reason ?? "", "reason", 500, 0);
  return { source: "agent", requestedBy: text(body.requestedBy, "requestedBy", 60), ...(reason && { reason }) };
}

export function parseDecision(value: unknown): { id: string; approve: boolean } {
  const { id, decision } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw invalid("\"id\" is not an action ID");
  if (decision !== "approve" && decision !== "reject") throw invalid("\"decision\" must be approve or reject");
  return { id, approve: decision === "approve" };
}

async function describe(action: Action, items: ItemStore): Promise<QueuedAction["target"]> {
  if (action.action === "create") return { mailbox: action.mailbox };
  const item = await items.read(action.id, action.type);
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

export async function enqueue(
  action: Action, requester: Requester, stores: { queue: ActionStore; items: ItemStore }, now = new Date(),
) {
  const createdAt = now.toISOString();
  return stores.queue.create({
    ...requester,
    id: randomUUID(),
    status: requester.source === "web" ? "approved" : "pending",
    action,
    target: await describe(action, stores.items),
    createdAt,
    updatedAt: createdAt,
  });
}

/** Approves or rejects a change that is waiting for review. */
export async function decide(id: string, approve: boolean, queue: ActionStore, now = new Date()) {
  const action = await queue.read(id);
  if (!action) throw new IntegrationError("That action is not in the queue.", 404);
  const decided = action.status === "pending" && await queue.replace(
    { ...action, status: approve ? "approved" : "rejected", updatedAt: now.toISOString() });
  if (!decided) throw new IntegrationError("That action has already been decided.", 409);
  return decided;
}

export interface Worker extends Dependencies {
  queue: ActionStore;
  /** Logs an error and returns one that is safe to save and show. */
  report(error: unknown): IntegrationError;
}

/**
 * Carries out one approved change. Returns undefined if it is not waiting, or another worker took it.
 * A change is never retried, so it is not applied twice.
 */
export async function runAction(id: string, { queue, report, ...dependencies }: Worker) {
  const { now = new Date() } = dependencies;
  const finish = (action: QueuedAction, status: Status, error?: string) =>
    queue.replace({ ...action, status, ...(error && { error }), updatedAt: now.toISOString() });
  const waiting = await queue.read(id);
  const claimed = waiting?.status === "approved" ? await finish(waiting, "running") : undefined;
  if (!claimed) return undefined;

  let result;
  try {
    result = await applyAction(claimed.action, dependencies);
  } catch (error) {
    const failure = report(error);
    return { action: await finish(claimed, "failed", failure.message), failure };
  }
  return { action: await finish(claimed, "done"), ...result };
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
  for (const { id } of await queue.list("approved")) await runAction(id, worker);
}
