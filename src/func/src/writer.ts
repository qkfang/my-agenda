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
  createEvent(calendarId: string, event: EventInput): Promise<AgendaEvent>;
  updateEvent(sourceId: string, event: EventInput): Promise<AgendaEvent>;
  deleteEvent(sourceId: string): Promise<void>;
}

export function hasAttendees(event: unknown): void {
  if ((event as { attendees?: unknown[] } | undefined)?.attendees?.length) {
    throw new IntegrationError(
      "This event has attendees, so changing it would notify them. Change it in your calendar app.", 409);
  }
}
