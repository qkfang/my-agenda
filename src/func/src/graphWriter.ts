import { IntegrationError } from "./errors.js";
import { EVENT_FIELDS, getAll, GRAPH, PREFER, toEvent } from "./graph.js";
import type { CalendarEvent } from "./graph.js";
import { getJson, sendJson } from "./http.js";
import type { RequestOptions } from "./http.js";
import { embedImages } from "./inlineImages.js";
import { firstOccurrence, hasAttendees, localTime, unlessGone } from "./writer.js";
import type { DraftInput, EventInput, Place, Repeat, Writer } from "./writer.js";

// Moving mail into these would delete it, or make no sense.
const EXCLUDED_FOLDERS = ["deleteditems", "drafts", "sentitems", "outbox"];
const MAX_DEPTH = 3;
const PATTERNS = { day: "daily", week: "weekly", month: "Monthly", year: "Yearly" };

function recurrence({ every, interval, days, week, until, count, timeZone }: Repeat, startDate: string) {
  const date = new Date(startDate);
  const monthly = every === "month" || every === "year";
  return {
    pattern: {
      type: monthly ? `${week ? "relative" : "absolute"}${PATTERNS[every]}` : PATTERNS[every],
      interval,
      ...(days && { daysOfWeek: days }),
      ...(every === "week" && { firstDayOfWeek: "sunday" }),
      ...(week && { index: week }),
      ...(monthly && !week && { dayOfMonth: date.getUTCDate() }),
      ...(every === "year" && { month: date.getUTCMonth() + 1 }),
    },
    range: {
      startDate,
      recurrenceTimeZone: timeZone,
      ...(until ? { type: "endDate", endDate: until }
        : count ? { type: "numbered", numberOfOccurrences: count } : { type: "noEnd" }),
    },
  };
}

interface Folder { id: string; displayName?: string; childFolderCount?: number }

export function graphWriter(token: string, options: RequestOptions = {}): Writer {
  const headers = { Authorization: `Bearer ${token}`, Prefer: PREFER };
  const send = (method: string, path: string, body?: unknown) =>
    sendJson("Microsoft Graph", method, GRAPH + path, headers, body, options);
  const message = (id: string) => `me/messages/${encodeURIComponent(id)}`;
  const event = (id: string) => `me/events/${encodeURIComponent(id)}`;

  async function folderId(name: string): Promise<string | undefined> {
    try {
      return (await send("GET", `me/mailFolders/${name}?$select=id`) as { id: string }).id;
    } catch (error) {
      if (error instanceof IntegrationError && error.status === 404) return undefined;
      throw error;
    }
  }

  async function folders(): Promise<Place[]> {
    const excluded = new Set(await Promise.all(EXCLUDED_FOLDERS.map(folderId)));
    const found: Place[] = [];
    async function walk(path: string, prefix: string, depth: number) {
      const query = new URLSearchParams({ $select: "id,displayName,childFolderCount", $top: "100" });
      for (const folder of await getAll<Folder>(`${path}?${query}`, token, options)) {
        if (excluded.has(folder.id)) continue;
        const name = prefix + (folder.displayName ?? "");
        found.push({ id: folder.id, name });
        if (folder.childFolderCount && depth < MAX_DEPTH) {
          await walk(`me/mailFolders/${encodeURIComponent(folder.id)}/childFolders`, `${name}/`, depth + 1);
        }
      }
    }
    await walk("me/mailFolders", "", 1);
    return found;
  }

  const body = ({ subject, start, end, isAllDay, location, repeat }: EventInput) => {
    const timeZone = repeat?.timeZone ?? "UTC";
    const time = (value: string) => ({ dateTime: localTime(value, timeZone), timeZone });
    return {
      subject,
      isAllDay,
      location: { displayName: location },
      start: time(start),
      end: time(end),
      ...(repeat && { recurrence: recurrence(repeat, localTime(start, timeZone).slice(0, 10)) }),
    };
  };
  const assertNoAttendees = async (id: string) => hasAttendees(await send("GET", `${event(id)}?$select=attendees`));

  async function html(id: string): Promise<string | undefined> {
    const read = (path: string) => getJson("Microsoft Graph", GRAPH + path,
      { ...headers, Prefer: PREFER.replace('body-content-type="text"', 'body-content-type="html"') }, options);
    const { body: content } = await read(`${message(id)}?$select=body`) as
      { body?: { contentType?: string; content?: string } };
    if (content?.contentType !== "html" || !content.content) return undefined;
    if (!content.content.includes("cid:")) return content.content;
    const query = new URLSearchParams({ $select: "id,contentType,size,microsoft.graph.fileAttachment/contentId" });
    const attachments = await getAll<{ id: string; contentId?: string; contentType?: string; size?: number }>(
      `${message(id)}/attachments?${query}`, token, options);
    return embedImages(content.content, attachments.flatMap((each) => each.contentId ? [{
      contentId: each.contentId,
      type: each.contentType ?? "",
      size: each.size ?? 0,
      read: async () => (await read(`${message(id)}/attachments/${encodeURIComponent(each.id)}`) as
        { contentBytes: string }).contentBytes,
    }] : []));
  }

  return {
    html,
    folders,
    async calendars() {
      const calendars = await getAll<{ id: string; name?: string; canEdit?: boolean; isDefaultCalendar?: boolean }>(
        "me/calendars?$select=id,name,canEdit,isDefaultCalendar&$top=100", token, options);
      return calendars.filter((calendar) => calendar.canEdit !== false)
        .sort((a, b) => Number(b.isDefaultCalendar === true) - Number(a.isDefaultCalendar === true))
        .map(({ id, name }) => ({ id, name: name ?? "" }));
    },
    async createDraft({ to, cc, subject, body: content }: DraftInput) {
      const recipients = (list: string[]) => list.map((address) => ({ emailAddress: { address } }));
      // A message posted here is saved in Drafts.
      await send("POST", "me/messages", {
        subject, body: { contentType: "text", content }, toRecipients: recipients(to), ccRecipients: recipients(cc),
      });
    },
    async setRead(id, isRead) {
      await send("PATCH", message(id), { isRead });
    },
    async setFlag(id, isFlagged) {
      await send("PATCH", message(id), { flag: { flagStatus: isFlagged ? "flagged" : "notFlagged" } });
    },
    async setCategory(id, category, add) {
      const current = await send("GET", `${message(id)}?$select=categories`) as { categories?: string[] };
      const others = (current.categories ?? []).filter((name) => name.toLowerCase() !== category.toLowerCase());
      const categories = add ? [...others, category] : others;
      await send("PATCH", message(id), { categories });
      return categories;
    },
    async move(id, folder) {
      await send("POST", `${message(id)}/move`, { destinationId: folder.id });
    },
    async notSpam(id) {
      await send("POST", `${message(id)}/move`, { destinationId: "inbox" });
    },
    async reportNotSpam(id) {
      await send("POST", `${message(id)}/reportMessage`, { ReportAction: "notJunk", IsMessageMoveRequested: false });
    },
    async reportPhishing(id) {
      await send("POST", `${message(id)}/reportMessage`, { ReportAction: "phish", IsMessageMoveRequested: false });
    },
    async deleteMessage(id) {
      // Graph's DELETE erases a message that is already in Deleted Items; a move never does.
      await send("POST", `${message(id)}/move`, { destinationId: "deleteditems" });
    },
    async createEvent(calendarId, input) {
      const created = await send("POST", `me/calendars/${encodeURIComponent(calendarId)}/events`,
        body(input)) as CalendarEvent;
      if (!input.repeat) return toEvent(created);
      return firstOccurrence(input, async (startDateTime, endDateTime) => {
        const query = new URLSearchParams({ startDateTime, endDateTime, $select: EVENT_FIELDS });
        return (await getAll<CalendarEvent>(`${event(created.id)}/instances?${query}`, token, options)).map(toEvent);
      });
    },
    async updateEvent(id, input) {
      await assertNoAttendees(id);
      await send("PATCH", event(id), body(input));
      return toEvent(await send("GET", `${event(id)}?$select=${EVENT_FIELDS}`) as CalendarEvent);
    },
    async deleteEvent(id) {
      await assertNoAttendees(id);
      await send("DELETE", event(id));
    },
    async findEvent(id) {
      const found = await unlessGone(send("GET", `${event(id)}?$select=${EVENT_FIELDS}`));
      return found === undefined ? undefined : toEvent(found as CalendarEvent);
    },
  };
}
