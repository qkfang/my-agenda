import { createHash } from "node:crypto";
import type { Provider } from "./accounts.js";
import type { AgendaEvent, Snapshot } from "./graph.js";

// Cosmos DB rejects items over 2 MB, so very long email bodies are cut.
const MAX_BODY = 400_000;

export type ItemType = "email" | "calendar" | "task";

export const TRIAGE_LABELS = ["Action", "Info", "Clean"];

/** The category of a saved event that has gone from its calendar. Only saved here, not in the mailbox. */
export const ORPHAN = "Orphan";

// An all-day event is saved as dates, which can be this far from the hours it covers in a time zone.
const ZONE_MARGIN = 14 * 3_600_000;

/** What an agent decided about an email, for review. Kept beside data, which mirrors the mailbox. */
export type AgentReview = {
  name: string;
  decision: string;
  reasoning: string;
  /** The category as it was added to the email. */
  label: string;
  model?: string;
  /** The hosted agent session, and so the sandbox VM, that made the decision. */
  sessionId?: string;
  decidedAt: string;
};

export type Mailbox = {
  /** The account name in the config container. */
  name: string;
  provider: Provider;
  /** The address that signed in. */
  address: string;
};

export type AgendaItem = {
  id: string;
  type: ItemType;
  source: Provider;
  mailbox: Mailbox;
  /** Microsoft Graph immutable ID, or Gmail message ID or calendar and event ID. */
  sourceId: string;
  /** When the email was received, the event starts, or the task is due (else was created), in UTC. */
  dateTime: string;
  /** When the item was first saved. */
  fetchedAt: string;
  /** When the saved content last changed. */
  updatedAt: string;
  contentHash: string;
  data: object;
  agent?: AgentReview;
  /** The app's own tags. Kept beside data, so a pull does not lose them. */
  tags?: string[];
  /** Set by Cosmos DB. */
  _etag?: string;
};

export interface ItemStore {
  read(id: string, type: ItemType): Promise<AgendaItem | undefined>;
  /** Returns false when an item with this ID already exists. */
  create(item: AgendaItem): Promise<boolean>;
  /** With `ifMatch`, saves only if the item still has that version, and otherwise returns false. */
  replace(item: AgendaItem, ifMatch?: string): Promise<boolean | void>;
  /**
   * Moves an item to the archive container, marked as deleted, so nothing is lost. There is no other
   * way to remove one. Missing when there is no archive to move it to.
   */
  archive?(item: AgendaItem, deletedAt: string): Promise<void>;
}

/** The events container, where a pull also looks for events that have gone. */
export interface AgendaStore extends ItemStore {
  /** A mailbox's saved events that end after a time. */
  events(mailbox: string, endingAfter: string): Promise<AgendaItem[]>;
}

export function toItem(
  mailbox: Mailbox, type: ItemType, sourceId: string, dateTime: string, data: object, now: string,
): AgendaItem {
  return {
    // Source IDs can contain characters that Cosmos DB does not allow in an ID.
    id: hash(`${mailbox.name}|${type}|${sourceId}`),
    type,
    source: mailbox.provider,
    mailbox,
    sourceId,
    dateTime,
    fetchedAt: now,
    updatedAt: now,
    contentHash: hash(JSON.stringify([mailbox, data])),
    data,
  };
}

export function toEventItem(
  mailbox: Mailbox, calendar: { id: string; name: string }, { id, ...event }: AgendaEvent, now: string,
): AgendaItem {
  const data = { ...event, calendar: { id: calendar.id, name: calendar.name } };
  return toItem(mailbox, "calendar", id, event.start, data, now);
}

export function toItems(snapshot: Pick<Snapshot, "pulledAt" | "emails" | "calendars">, mailbox: Mailbox): AgendaItem[] {
  return [
    ...snapshot.emails.map(({ id, body, ...email }) => toItem(mailbox, "email", id, email.receivedAt,
      { ...email, body: body?.slice(0, MAX_BODY) }, snapshot.pulledAt)),
    ...snapshot.calendars.flatMap((calendar) =>
      calendar.events.map((event) => toEventItem(mailbox, calendar, event, snapshot.pulledAt))),
  ];
}

/** The saved item with some of its data changed, as after an action in the mailbox. */
export function changeItem(item: AgendaItem, changes: object, now: string): AgendaItem {
  const data = { ...item.data, ...changes };
  return { ...item, data, updatedAt: now, contentHash: hash(JSON.stringify([item.mailbox, data])) };
}

/** All the tags of the lists, each once whatever its letter case, written as it first appears. */
export function mergeTags(...lists: (string[] | undefined)[]): string[] {
  const found = new Map<string, string>();
  for (const tag of lists.flatMap((list) => list ?? [])) {
    if (!found.has(tag.toLowerCase())) found.set(tag.toLowerCase(), tag);
  }
  return [...found.values()];
}

/**
 * Replaces a saved item, keeping the tags it has by now, also those set while the change was being
 * made. `added` tags are added to them.
 */
export async function replaceItem(item: AgendaItem, store: ItemStore, added?: string[]): Promise<AgendaItem> {
  const { tags: _, _etag: __, ...rest } = item;
  for (let attempt = 1; ; attempt++) {
    const saved = await store.read(item.id, item.type);
    const tags = mergeTags(saved?.tags, added);
    const next = { ...rest, ...(tags.length && { tags }) };
    // The last try is unconditional, so the change is not lost.
    if (await store.replace(next, attempt < 3 ? saved?._etag : undefined) !== false) return next;
  }
}

/** Items saved for the first time are also added to "added". */
export async function saveItems(items: AgendaItem[], store: ItemStore, added?: AgendaItem[]) {
  const counts = { created: 0, updated: 0, unchanged: 0 };
  for (const item of items) {
    const existing = await store.read(item.id, item.type);
    if (!existing) {
      // Another pull can create the item between the read and the create.
      const created = await store.create(item);
      counts[created ? "created" : "unchanged"]++;
      if (created) added?.push(item);
    } else if (existing.contentHash !== item.contentHash ||
        mergeTags(existing.tags, item.tags).length > mergeTags(existing.tags).length) {
      // The mail service knows nothing of the agent's review or the tags, so they are carried over.
      await replaceItem(
        { ...item, fetchedAt: existing.fetchedAt, ...(existing.agent && { agent: existing.agent }) }, store, item.tags);
      counts.updated++;
    } else {
      counts.unchanged++;
    }
  }
  return counts;
}

export function isOrphan(item: AgendaItem): boolean {
  return (item.data as { categories?: string[] }).categories?.includes(ORPHAN) === true;
}

/**
 * Checks the saved events that a pull no longer lists, and labels those that have gone from the
 * calendar. One moved outside the dates a pull reads is updated instead. Past events are not checked,
 * as a pull does not read them. Returns how many were labelled.
 */
export async function markOrphans(
  { pulledAt, window, calendars }: Pick<Snapshot, "pulledAt" | "window" | "calendars">, mailbox: Mailbox,
  store: AgendaStore, findEvent: (sourceId: string) => Promise<AgendaEvent | undefined>,
): Promise<number> {
  const listed = new Set(calendars.flatMap((calendar) => calendar.events.map((event) => event.id)));
  const inWindow = ({ start, end, isAllDay }: AgendaEvent) => {
    const margin = isAllDay ? ZONE_MARGIN : 0;
    return Date.parse(end) - margin > Date.parse(window.calendarStart) &&
      Date.parse(start) + margin < Date.parse(window.calendarEnd);
  };
  let orphaned = 0;
  for (const item of await store.events(mailbox.name, window.calendarStart)) {
    // One changed since the pull started, such as a new event, may be too new to be listed.
    if (listed.has(item.sourceId) || isOrphan(item) || item.updatedAt >= pulledAt) continue;
    const data = item.data as { calendar: { id: string; name: string }; categories?: string[] };
    const event = await findEvent(item.sourceId);
    if (event && !inWindow(event)) {
      await saveItems([toEventItem(mailbox, data.calendar, event, pulledAt)], store);
    } else {
      // Also when it can still be read but is not listed, as from Outlook's Deleted Items.
      await replaceItem(changeItem(item, { categories: [...data.categories ?? [], ORPHAN] }, pulledAt), store);
      orphaned++;
    }
  }
  return orphaned;
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
