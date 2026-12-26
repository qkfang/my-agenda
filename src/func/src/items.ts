import { createHash } from "node:crypto";
import type { Provider } from "./accounts.js";
import type { Snapshot } from "./graph.js";

// Cosmos DB rejects items over 2 MB, so very long email bodies are cut.
const MAX_BODY = 400_000;

export type ItemType = "email" | "calendar";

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
};

export interface ItemStore {
  read(id: string, type: ItemType): Promise<AgendaItem | undefined>;
  /** Returns false when an item with this ID already exists. */
  create(item: AgendaItem): Promise<boolean>;
  replace(item: AgendaItem): Promise<void>;
}

export function toItems(snapshot: Snapshot, mailbox: Mailbox): AgendaItem[] {
  const item = (type: ItemType, sourceId: string, dateTime: string, data: object): AgendaItem => ({
    // Source IDs can contain characters that Cosmos DB does not allow in an ID.
    id: hash(`${mailbox.name}|${type}|${sourceId}`),
    type,
    source: mailbox.provider,
    mailbox,
    sourceId,
    dateTime,
    fetchedAt: snapshot.pulledAt,
    updatedAt: snapshot.pulledAt,
    contentHash: hash(JSON.stringify([mailbox, data])),
    data,
  });
  return [
    ...snapshot.emails.map(({ id, body, ...email }) =>
      item("email", id, email.receivedAt, { ...email, body: body?.slice(0, MAX_BODY) })),
    ...snapshot.calendars.flatMap((calendar) => calendar.events.map(({ id, ...event }) =>
      item("calendar", id, event.start, { ...event, calendar: { id: calendar.id, name: calendar.name } }))),
  ];
}

export async function saveItems(items: AgendaItem[], store: ItemStore) {
  const counts = { created: 0, updated: 0, unchanged: 0 };
  for (const item of items) {
    const existing = await store.read(item.id, item.type);
    if (!existing) {
      // Another pull can create the item between the read and the create.
      counts[await store.create(item) ? "created" : "unchanged"]++;
    } else if (existing.contentHash !== item.contentHash) {
      await store.replace({ ...item, fetchedAt: existing.fetchedAt });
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
