import { IntegrationError } from "./errors.js";

const DAY = 86_400_000;
const MAIL_DAYS = 7;
const CALENDAR_DAYS = 30;
const MAX_PAGES = 100;
const MAX_ATTEMPTS = 4;
const MAX_RETRY_DELAY = 30_000;
const GRAPH = "https://graph.microsoft.com/v1.0/";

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
}
interface CalendarEvent {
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

export interface Snapshot {
  schemaVersion: 1;
  pulledAt: string;
  window: { mailStart: string; calendarStart: string; calendarEnd: string };
  emails: ReturnType<typeof toEmail>[];
  calendars: { id: string; name: string; events: ReturnType<typeof toEvent>[] }[];
}

export interface GraphOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: Date;
}

export async function pullSnapshot(token: string, options: GraphOptions = {}): Promise<Snapshot> {
  const now = options.now ?? new Date();
  const pulledAt = now.toISOString();
  const mailStart = new Date(now.getTime() - MAIL_DAYS * DAY).toISOString();
  const calendarEnd = new Date(now.getTime() + CALENDAR_DAYS * DAY).toISOString();
  const list = <T extends { id: string }>(path: string, query: Record<string, string>) =>
    getAll<T>(`${path}?${new URLSearchParams(query)}`, token, options);

  const messages = await list<Message>("me/mailFolders/inbox/messages", {
    $filter: `receivedDateTime ge ${mailStart}`,
    $orderby: "receivedDateTime desc",
    $select: "id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime," +
      "isRead,hasAttachments,bodyPreview,body,webLink",
    $top: "50",
  });
  const calendars: Snapshot["calendars"] = [];
  for (const { id, name } of await list<{ id: string; name?: string }>("me/calendars", {
    $select: "id,name", $top: "100",
  })) {
    const events = await list<CalendarEvent>(`me/calendars/${encodeURIComponent(id)}/calendarView`, {
      startDateTime: pulledAt,
      endDateTime: calendarEnd,
      $select: "id,iCalUId,seriesMasterId,subject,start,end,isAllDay,isCancelled,location,organizer," +
        "showAs,responseStatus,webLink",
      $top: "100",
    });
    calendars.push({ id, name: name ?? "", events: events.map(toEvent) });
  }
  return {
    schemaVersion: 1,
    pulledAt,
    window: { mailStart, calendarStart: pulledAt, calendarEnd },
    emails: messages.map(toEmail),
    calendars,
  };
}

async function getAll<T extends { id: string }>(
  path: string, token: string, options: GraphOptions,
): Promise<T[]> {
  const items: T[] = [];
  let next: string | undefined = GRAPH + path;
  for (let page = 0; next; page++) {
    // The token must never follow a link that leaves Microsoft Graph.
    if (!next.startsWith(GRAPH)) throw new IntegrationError("Microsoft Graph returned an unexpected link.", 502);
    if (page >= MAX_PAGES) throw new IntegrationError("Too many results; the snapshot was not saved.", 502);
    const body = await getJson(next, token, options) as { value?: T[]; "@odata.nextLink"?: string };
    if (!Array.isArray(body?.value) || body.value.some((item) => typeof item?.id !== "string")) {
      throw new IntegrationError("Microsoft Graph returned an invalid response.", 502);
    }
    items.push(...body.value);
    next = body["@odata.nextLink"];
  }
  return items;
}

async function getJson(url: string, token: string, options: GraphOptions): Promise<unknown> {
  const request = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    const response = await request(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        // Immutable IDs stay the same when an item moves, so saved items are not duplicated.
        Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", IdType="ImmutableId"',
      },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok) return response.json();
    await response.body?.cancel();
    const { status } = response;
    if (status === 401 || status === 403) {
      throw new IntegrationError('Hotmail access was refused. Run "npm run connect" to sign in again.', 502);
    }
    const seconds = Number(response.headers.get("Retry-After") ?? 2 ** attempt);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : MAX_RETRY_DELAY;
    if (![429, 503, 504].includes(status) || attempt >= MAX_ATTEMPTS || delay > MAX_RETRY_DELAY) {
      throw new IntegrationError(`Microsoft Graph request failed (HTTP ${status}).`, status === 429 ? 503 : 502);
    }
    await sleep(delay);
  }
}

function toEmail(message: Message) {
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
  };
}

function toEvent(event: CalendarEvent) {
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
