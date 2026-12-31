import { IntegrationError } from "./errors.js";
import { CALENDAR, flatten, GMAIL, labelNames, toEvent, userLabels } from "./google.js";
import type { GmailLabel, GoogleEvent, Part } from "./google.js";
import { getJson, sendJson } from "./http.js";
import type { RequestOptions } from "./http.js";
import { embedImages } from "./inlineImages.js";
import { firstOccurrence, hasAttendees, localTime, unlessGone, WEEKS } from "./writer.js";
import type { DraftInput, EventInput, Repeat, Writer } from "./writer.js";

const FREQ = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" };

/** The repeat as an iCalendar rule, which is how Google Calendar takes it. */
function rule({ every, interval, days, week, until, count, timeZone }: Repeat, isAllDay: boolean, start: string): string {
  const parts = [`FREQ=${FREQ[every]}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (week && every === "year") parts.push(`BYMONTH=${Number(localTime(start, timeZone).slice(5, 7))}`);
  if (days) parts.push(`BYDAY=${days.map((day) => day.slice(0, 2).toUpperCase())}`);
  if (week) parts.push(`BYSETPOS=${week === "last" ? -1 : WEEKS.indexOf(week) + 1}`);
  // Outlook's weeks start on Sunday, which matters when weeks are skipped.
  if (every === "week") parts.push("WKST=SU");
  if (count) parts.push(`COUNT=${count}`);
  if (until && isAllDay) parts.push(`UNTIL=${until.replaceAll("-", "")}`);
  else if (until) {
    // A timed rule ends at a UTC time: here, the end of that date in the event's time zone.
    const wall = Date.parse(`${until}T23:59:59Z`);
    const offset = (instant: number) => Date.parse(`${localTime(instant, timeZone)}Z`) - instant;
    const end = new Date(wall - offset(wall - offset(wall))).toISOString();
    parts.push(`UNTIL=${end.slice(0, 19).replace(/[-:]/g, "")}Z`);
  }
  return `RRULE:${parts.join(";")}`;
}

/** The draft as an email message, which is how Gmail takes it. */
function rawMessage({ to, cc, subject, body }: DraftInput): string {
  const base64 = (value: string) => Buffer.from(value, "utf8").toString("base64");
  // Encoded so any language fits in a header, in words short enough to be valid.
  const words = subject.match(/.{1,10}/gu) ?? [];
  const message = [
    ...(to.length ? [`To: ${to.join(",\r\n ")}`] : []),
    ...(cc.length ? [`Cc: ${cc.join(",\r\n ")}`] : []),
    `Subject: ${words.map((word) => `=?UTF-8?B?${base64(word)}?=`).join("\r\n ")}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    ...(base64(body.replace(/\n/g, "\r\n")).match(/.{1,76}/g) ?? []),
  ].join("\r\n");
  return Buffer.from(message, "utf8").toString("base64url");
}

export function googleWriter(token: string, options: RequestOptions = {}): Writer {
  const headers = { Authorization: `Bearer ${token}` };
  const gmail = (method: string, path: string, body?: unknown) =>
    sendJson("Gmail", method, GMAIL + path, headers, body, options);
  const calendar = (method: string, path: string, body?: unknown) =>
    sendJson("Google Calendar", method, CALENDAR + path, headers, body, options);
  const modify = (id: string, addLabelIds: string[], removeLabelIds: string[]) =>
    gmail("POST", `messages/${encodeURIComponent(id)}/modify`, { addLabelIds, removeLabelIds });
  const toggle = (id: string, label: string, on: boolean) =>
    modify(id, on ? [label] : [], on ? [] : [label]);
  const labels = async () => userLabels((await gmail("GET", "labels") as { labels?: GmailLabel[] }).labels);

  // Google Calendar events are saved as "<calendar ID>/<event ID>".
  const eventPath = (sourceId: string) => {
    const slash = sourceId.lastIndexOf("/");
    const calendarId = sourceId.slice(0, slash);
    return {
      calendarId,
      path: `calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(sourceId.slice(slash + 1))}`,
    };
  };
  // The unused one of date and dateTime is cleared, so an event can change to or from all-day.
  const body = ({ subject, start, end, isAllDay, location, repeat }: EventInput) => {
    const time = (value: string) => isAllDay
      ? { date: value.slice(0, 10), dateTime: null }
      : { date: null, dateTime: value, ...(repeat && { timeZone: repeat.timeZone }) };
    return {
      summary: subject, location, start: time(start), end: time(end),
      ...(repeat && { recurrence: [rule(repeat, isAllDay, start)] }),
    };
  };

  async function html(id: string): Promise<string | undefined> {
    const path = `${GMAIL}messages/${encodeURIComponent(id)}`;
    const read = (url: string) => getJson("Gmail", url, headers, options);
    const parts = flatten((await read(`${path}?format=full`) as { payload?: Part }).payload);
    // Gmail leaves large parts out of the message, to be read on their own.
    const content = async ({ body }: Part) => Buffer.from(body?.data ?? (body?.attachmentId
      ? (await read(`${path}/attachments/${encodeURIComponent(body.attachmentId)}`) as { data: string }).data
      : ""), "base64url");
    const page = parts.find((part) => part.mimeType === "text/html" && !part.filename);
    const text = page && (await content(page)).toString("utf8");
    if (!text) return undefined;
    return embedImages(text, parts.flatMap((part) => {
      const contentId = part.headers?.find((header) => header.name.toLowerCase() === "content-id")?.value;
      return contentId ? [{
        contentId,
        type: part.mimeType ?? "",
        size: part.body?.size ?? 0,
        read: async () => (await content(part)).toString("base64"),
      }] : [];
    }));
  }

  return {
    html,
    async folders() {
      return [
        { id: "INBOX", name: "Inbox" },
        { id: "ARCHIVE", name: "Archive" },
        ...[...await labels()].map(([id, name]) => ({ id, name })),
      ];
    },
    async calendars() {
      const { items = [] } = await calendar("GET", "users/me/calendarList?maxResults=250") as
        { items?: { id: string; summary?: string; accessRole?: string; primary?: boolean }[] };
      return items.filter((item) => item.accessRole === "owner" || item.accessRole === "writer")
        .sort((a, b) => Number(b.primary === true) - Number(a.primary === true))
        .map(({ id, summary }) => ({ id, name: summary ?? "" }));
    },
    async createDraft(draft) {
      await gmail("POST", "drafts", { message: { raw: rawMessage(draft) } });
    },
    async setRead(id, isRead) {
      await toggle(id, "UNREAD", !isRead);
    },
    async setFlag(id, isFlagged) {
      await toggle(id, "STARRED", isFlagged);
    },
    async setCategory(id, category, add) {
      const known = await labels();
      let labelId = [...known].find(([, name]) => name.toLowerCase() === category.toLowerCase())?.[0];
      if (!labelId && add) {
        labelId = (await gmail("POST", "labels", { name: category }) as { id: string }).id;
        known.set(labelId, category);
      }
      if (labelId) await toggle(id, labelId, add);
      const message = await gmail("GET", `messages/${encodeURIComponent(id)}?format=minimal`) as
        { labelIds?: string[] };
      return labelNames(message.labelIds, known);
    },
    async move(id, folder, fromFolderId) {
      // Gmail has labels instead of folders: moving swaps the Inbox or previous label for the new one.
      const known = await labels();
      const remove = fromFolderId && fromFolderId !== folder.id && known.has(fromFolderId) ? [fromFolderId] : [];
      if (folder.id !== "INBOX") remove.push("INBOX");
      await modify(id, folder.id === "ARCHIVE" ? [] : [folder.id], remove);
    },
    async notSpam(id) {
      await modify(id, ["INBOX"], ["SPAM"]);
    },
    // Gmail has no report to send. Removing the SPAM label, above, is all an app can tell it.
    async reportNotSpam() {},
    async reportPhishing() {
      throw new IntegrationError(
        "Gmail lets no app report phishing. Open the email in Gmail, then choose More, Report phishing.", 501);
    },
    async deleteMessage(id) {
      await gmail("POST", `messages/${encodeURIComponent(id)}/trash`);
    },
    async createEvent(calendarId, input) {
      const path = `calendars/${encodeURIComponent(calendarId)}/events`;
      const created = await calendar("POST", `${path}?sendUpdates=none`, body(input)) as GoogleEvent;
      if (!input.repeat) return toEvent(calendarId, created);
      return firstOccurrence(input, async (timeMin, timeMax) => {
        const query = new URLSearchParams({ timeMin, timeMax });
        const { items = [] } = await calendar("GET",
          `${path}/${encodeURIComponent(created.id)}/instances?${query}`) as { items?: GoogleEvent[] };
        return items.map((item) => toEvent(calendarId, item));
      });
    },
    async updateEvent(sourceId, input) {
      const { calendarId, path } = eventPath(sourceId);
      hasAttendees(await calendar("GET", path));
      return toEvent(calendarId, await calendar("PATCH", `${path}?sendUpdates=none`, body(input)) as GoogleEvent);
    },
    async deleteEvent(sourceId) {
      const { path } = eventPath(sourceId);
      hasAttendees(await calendar("GET", path));
      await calendar("DELETE", `${path}?sendUpdates=none`);
    },
    async findEvent(sourceId) {
      const { calendarId, path } = eventPath(sourceId);
      const found = await unlessGone(calendar("GET", path)) as GoogleEvent | undefined;
      // A deleted event can still be read, as a cancelled one.
      return found && found.status !== "cancelled" ? toEvent(calendarId, found) : undefined;
    },
  };
}
