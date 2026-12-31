import { invalid, time } from "./actions.js";
import { IntegrationError } from "./errors.js";
import { getJson } from "./http.js";
import type { RequestOptions } from "./http.js";

const DAY = 86_400_000;
const MAIL_DAYS = 7;
const CALENDAR_DAYS = 30;
const MAX_PAGES = 100;
export const GRAPH = "https://graph.microsoft.com/v1.0/";
// Immutable IDs stay the same when an item moves, so saved items are not duplicated.
export const PREFER = 'outlook.timezone="UTC", outlook.body-content-type="text", IdType="ImmutableId"';
export const EVENT_FIELDS = "id,iCalUId,seriesMasterId,subject,start,end,isAllDay,isCancelled,location,organizer," +
  "showAs,responseStatus,webLink";

interface Address { emailAddress?: { name?: string; address?: string } }
interface GraphTime { dateTime: string }
interface Message {
  id: string;
  internetMessageId?: string;
  conversationId?: string;
  subject?: string;
  from?: Address;
  toRecipients?: Address[];
  ccRecipients?: Address[];
  receivedDateTime: string;
  isRead?: boolean;
  hasAttachments?: boolean;
  bodyPreview?: string;
  body?: { content?: string };
  webLink?: string;
  categories?: string[];
  flag?: { flagStatus?: string };
}
export interface CalendarEvent {
  id: string;
  iCalUId?: string;
  seriesMasterId?: string;
  subject?: string;
  start: GraphTime;
  end: GraphTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  location?: { displayName?: string };
  organizer?: Address;
  showAs?: string;
  responseStatus?: { response?: string };
  webLink?: string;
}

export type Email = ReturnType<typeof toEmail>;
export type AgendaEvent = ReturnType<typeof toEvent>;

export interface Snapshot {
  schemaVersion: 1;
  pulledAt: string;
  window: { mailStart: string; mailEnd?: string; calendarStart: string; calendarEnd: string };
  emails: Email[];
  calendars: { id: string; name: string; events: AgendaEvent[] }[];
}

/** Which emails a pull reads, by when they were received. Without "since", the MAIL_DAYS before "before" or now. */
export type MailRange = { since?: string; before?: string };

export function parseMailRange(value: unknown): MailRange {
  const { since, before } = (value ?? {}) as Record<string, unknown>;
  const range = {
    ...(since !== undefined && { since: time(since, "since") }),
    ...(before !== undefined && { before: time(before, "before") }),
  };
  if (range.since && range.before && range.since >= range.before) throw invalid("the dates must be in order");
  return range;
}

/** A pull request's "folder": the Inbox with the calendars by default, only the spam, or the tasks. */
export function parseFolder(value: unknown): "inbox" | "spam" | "tasks" {
  const { folder } = (value ?? {}) as Record<string, unknown>;
  if (folder === undefined) return "inbox";
  if (folder !== "inbox" && folder !== "spam" && folder !== "tasks") {
    throw invalid("\"folder\" must be inbox, spam or tasks");
  }
  return folder;
}

/** The mail and calendar period every provider reads. */
export function pullWindow(now = new Date(), { since, before }: MailRange = {}) {
  const end = before ? new Date(before) : now;
  return {
    pulledAt: now.toISOString(),
    mailStart: (since ? new Date(since) : new Date(end.getTime() - MAIL_DAYS * DAY)).toISOString(),
    // Left out to read up to now.
    ...(before && { mailEnd: end.toISOString() }),
    calendarEnd: new Date(now.getTime() + CALENDAR_DAYS * DAY).toISOString(),
  };
}

export const INBOX = { id: "inbox", name: "Inbox" };
// Outlook's own name for its spam folder.
const SPAM = { id: "junkemail", name: "Junk Email" };

/** The messages of a well-known folder received in the window, newest first. */
async function folderEmails(
  folder: typeof INBOX, token: string, options: RequestOptions,
  { mailStart, mailEnd }: { mailStart: string; mailEnd?: string },
) {
  const query = new URLSearchParams({
    $filter: `receivedDateTime ge ${mailStart}${mailEnd ? ` and receivedDateTime lt ${mailEnd}` : ""}`,
    $orderby: "receivedDateTime desc",
    $select: "id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime," +
      "isRead,hasAttachments,bodyPreview,body,webLink,categories,flag",
    $top: "50",
  });
  const messages = await getAll<Message>(`me/mailFolders/${folder.id}/messages?${query}`, token, options);
  return messages.map((message) => toEmail(message, folder));
}

/** The spam folder, Junk Email in Outlook, which a pull of the mailbox leaves out. */
export async function pullSpam(token: string, options: RequestOptions = {}, range?: MailRange) {
  const window = pullWindow(options.now, range);
  return { pulledAt: window.pulledAt, emails: await folderEmails(SPAM, token, options, window) };
}

export async function pullSnapshot(
  token: string, options: RequestOptions = {}, range?: MailRange, read = { email: true, calendar: true },
): Promise<Snapshot> {
  const { pulledAt, mailStart, mailEnd, calendarEnd } = pullWindow(options.now, range);
  const list = <T extends { id: string }>(path: string, query: Record<string, string>) =>
    getAll<T>(`${path}?${new URLSearchParams(query)}`, token, options);

  const emails = read.email
    ? await folderEmails(INBOX, token, options, { mailStart, ...(mailEnd && { mailEnd }) }) : [];
  const calendars: Snapshot["calendars"] = [];
  for (const { id, name } of read.calendar ? await list<{ id: string; name?: string }>("me/calendars", {
    $select: "id,name", $top: "100",
  }) : []) {
    const events = await list<CalendarEvent>(`me/calendars/${encodeURIComponent(id)}/calendarView`, {
      startDateTime: pulledAt,
      endDateTime: calendarEnd,
      $select: EVENT_FIELDS,
      $top: "100",
    });
    calendars.push({ id, name: name ?? "", events: events.map(toEvent) });
  }
  return {
    schemaVersion: 1,
    pulledAt,
    window: { mailStart, ...(mailEnd && { mailEnd }), calendarStart: pulledAt, calendarEnd },
    emails,
    calendars,
  };
}

export async function getAll<T extends { id: string }>(
  path: string, token: string, options: RequestOptions,
): Promise<T[]> {
  const headers = { Authorization: `Bearer ${token}`, Prefer: PREFER };
  const items: T[] = [];
  let next: string | undefined = GRAPH + path;
  for (let page = 0; next; page++) {
    // The token must never follow a link that leaves Microsoft Graph.
    if (!next.startsWith(GRAPH)) throw new IntegrationError("Microsoft Graph returned an unexpected link.", 502);
    if (page >= MAX_PAGES) throw new IntegrationError("Too many results; the snapshot was not saved.", 502);
    const body = await getJson("Microsoft Graph", next, headers, options) as
      { value?: T[]; "@odata.nextLink"?: string };
    if (!Array.isArray(body?.value) || body.value.some((item) => typeof item?.id !== "string")) {
      throw new IntegrationError("Microsoft Graph returned an invalid response.", 502);
    }
    items.push(...body.value);
    next = body["@odata.nextLink"];
  }
  return items;
}

function toEmail(message: Message, folder: typeof INBOX) {
  return {
    id: message.id,
    internetMessageId: message.internetMessageId,
    conversationId: message.conversationId,
    subject: message.subject,
    from: address(message.from),
    to: message.toRecipients?.map(address),
    cc: message.ccRecipients?.map(address),
    receivedAt: message.receivedDateTime,
    isRead: message.isRead,
    hasAttachments: message.hasAttachments,
    preview: message.bodyPreview,
    body: message.body?.content,
    webLink: message.webLink,
    categories: message.categories ?? [],
    isFlagged: message.flag?.flagStatus === "flagged",
    folder: { ...folder },
  };
}

export function toEvent(event: CalendarEvent) {
  return {
    id: event.id,
    iCalUId: event.iCalUId,
    seriesMasterId: event.seriesMasterId,
    subject: event.subject,
    start: utc(event.start),
    end: utc(event.end),
    isAllDay: event.isAllDay,
    isCancelled: event.isCancelled,
    location: event.location?.displayName,
    organizer: address(event.organizer),
    showAs: event.showAs,
    response: event.responseStatus?.response,
    webLink: event.webLink,
  };
}

function address(value?: Address) {
  return value?.emailAddress && { name: value.emailAddress.name, address: value.emailAddress.address };
}

// Graph omits the offset, e.g. "2026-12-27T01:00:00.0000000"; the Prefer header makes it UTC.
function utc({ dateTime }: GraphTime): string {
  return `${dateTime.slice(0, 19)}Z`;
}
