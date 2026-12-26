import { createHash } from "node:crypto";
import type { Provider } from "./accounts.js";
import type { AgendaEvent, Snapshot } from "./graph.js";

// Cosmos DB rejects items over 2 MB, so very long email bodies are cut.
const MAX_BODY = 400_000;

export type ItemType = "email" | "calendar";

export const TRIAGE_LABELS = ["Action", "Info", "Clean"];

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
  /** The account name in data/accounts.json. */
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
  /** When the email was received or the calendar event starts, in UTC. */
  dateTime: string;
  /** When the item was first saved. */
  fetchedAt: string;
  /** When the saved content last changed. */
  updatedAt: string;
  contentHash: string;
  data: object;
  agent?: AgentReview;
};

export interface ItemStore {
  read(id: string, type: ItemType): Promise<AgendaItem | undefined>;
  /** Returns false when an item with this ID already exists. */
  create(item: AgendaItem): Promise<boolean>;
  replace(item: AgendaItem): Promise<void>;
  /**
   * Moves a deleted item to the archive container, marked as deleted, so nothing is lost.
   * Missing when there is no archive to move it to.
   */
  archive?(item: AgendaItem, deletedAt: string): Promise<void>;
}

/** The spam container, which an email leaves when it turns out not to be spam. */
export interface SpamStore extends ItemStore {
  /** Does nothing if the item has already gone. */
  remove(id: string, type: ItemType): Promise<void>;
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

export async function saveItems(items: AgendaItem[], store: ItemStore) {
  const counts = { created: 0, updated: 0, unchanged: 0 };
  for (const item of items) {
    const existing = await store.read(item.id, item.type);
    if (!existing) {
      // Another pull can create the item between the read and the create.
      counts[await store.create(item) ? "created" : "unchanged"]++;
    } else if (existing.contentHash !== item.contentHash) {
      // The mail service knows nothing of the agent's review, so it is carried over.
      await store.replace({ ...item, fetchedAt: existing.fetchedAt, ...(existing.agent && { agent: existing.agent }) });
      counts.updated++;
    } else {
      counts.unchanged++;
    }
  }
  return counts;
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
