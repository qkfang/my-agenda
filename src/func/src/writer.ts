import { IntegrationError } from "./errors.js";
import type { AgendaEvent } from "./graph.js";

/** A mail folder or a calendar. */
export interface Place { id: string; name: string }

export interface EventInput {
  subject: string;
  /** UTC, to the second. An all-day event runs from midnight to the midnight after its last day. */
  start: string;
  end: string;
  isAllDay: boolean;
  location: string;
  /** Only for a new event. */
  repeat?: Repeat;
}

export const FREQUENCIES = ["day", "week", "month", "year"] as const;
export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export const WEEKS = ["first", "second", "third", "fourth", "last"] as const;

export type Weekday = typeof WEEKDAYS[number];

/** The patterns Outlook offers. The day of the month, and the month, are those of the first event. */
export interface Repeat {
  every: typeof FREQUENCIES[number];
  /** 2 is every other day, week, month or year. */
  interval: number;
  /** For every week, the days it falls on; with "week", the days it picks from. */
  days?: Weekday[];
  /** For every month or year, picks for example the second or last of "days" in the month. */
  week?: typeof WEEKS[number];
  /** The last date, as YYYY-MM-DD in timeZone, an occurrence may start on. Without it or count there is no end. */
  until?: string;
  /** How many times it happens. */
  count?: number;
  /** IANA name. A timed event keeps its time of day there when the clocks change. */
  timeZone: string;
}

/** A new email that is saved to Drafts for the user to check and send. */
export interface DraftInput {
  to: string[];
  cc: string[];
  subject: string;
  /** Plain text. */
  body: string;
}

/** The changes a mail provider supports, and the reads made on demand. No change sends mail or invitations. */
export interface Writer {
  /** The message's HTML with its attached images embedded, if it has HTML. It is untrusted. */
  html(messageId: string): Promise<string | undefined>;
  folders(): Promise<Place[]>;
  /** Only calendars that can be changed, the mailbox's default one first. */
  calendars(): Promise<Place[]>;
  /** Saves the email to Drafts. It is never sent. */
  createDraft(draft: DraftInput): Promise<void>;
  setRead(messageId: string, isRead: boolean): Promise<void>;
  setFlag(messageId: string, isFlagged: boolean): Promise<void>;
  /** Returns the categories the message has afterwards. */
  setCategory(messageId: string, category: string, add: boolean): Promise<string[]>;
  move(messageId: string, folder: Place, fromFolderId?: string): Promise<void>;
  /** Moves a message from the spam folder to the Inbox. */
  notSpam(messageId: string): Promise<void>;
  /** Tells the mail service that a message is not spam, if it can be told, and leaves it where it is. */
  reportNotSpam(messageId: string): Promise<void>;
  /** Tells the mail service that a message is phishing, and leaves it where it is. */
  reportPhishing(messageId: string): Promise<void>;
  /** Moves the message to Deleted Items or Trash, so it can be recovered. */
  deleteMessage(messageId: string): Promise<void>;
  /** For a repeating event, returns its first occurrence. */
  createEvent(calendarId: string, event: EventInput): Promise<AgendaEvent>;
  updateEvent(sourceId: string, event: EventInput): Promise<AgendaEvent>;
  deleteEvent(sourceId: string): Promise<void>;
  /** Reads one event, or undefined if it has gone. */
  findEvent(sourceId: string): Promise<AgendaEvent | undefined>;
}

/** The wall-clock time in a time zone, such as "2026-12-28T19:00:00". */
export function localTime(instant: string | number, timeZone: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" })
    .format(new Date(instant)).replace(" ", "T");
}

/**
 * Pulls list a series as its occurrences, so a new one is saved as its first occurrence. Saving the
 * series itself would list that twice, and deleting it would delete every occurrence.
 */
export async function firstOccurrence(
  { start }: EventInput, read: (from: string, to: string) => Promise<AgendaEvent[]>,
): Promise<AgendaEvent> {
  const days = (offset: number) => new Date(Date.parse(start) + offset * 86_400_000).toISOString();
  const found = await read(days(-1), days(2)).catch(() => []);
  const [first] = found.sort((a, b) => a.start.localeCompare(b.start));
  if (!first) {
    throw new IntegrationError(
      "The repeating event was created but could not be read back. Check your calendar; do not retry it.", 502);
  }
  return first;
}

/** The result of a mail service request, or undefined when what it asks for has gone. */
export async function unlessGone<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof IntegrationError && error.status === 404) return undefined;
    throw error;
  }
}

export function hasAttendees(event: unknown): void {
  if ((event as { attendees?: unknown[] } | undefined)?.attendees?.length) {
    throw new IntegrationError(
      "This event has attendees, so changing it would notify them. Change it in your calendar app.", 409);
  }
}
