import { IntegrationError } from "./errors.js";
import { INBOX } from "./graph.js";
import { changeItem, isOrphan, replaceItem, saveItems, toEventItem, TRIAGE_LABELS } from "./items.js";
import type { AgendaItem, AgentReview, ItemStore, ItemType, Mailbox } from "./items.js";
import { applyTaskAction, taskInput } from "./tasks.js";
import type { TaskAction, TaskDependencies } from "./tasks.js";
import { unlessGone } from "./writer.js";
import { FREQUENCIES, localTime, WEEKDAYS, WEEKS } from "./writer.js";
import type { DraftInput, EventInput, Place, Repeat, Weekday, Writer } from "./writer.js";

/** Sent by an agent with the category it chose. */
export type AgentNote = Pick<AgentReview, "name" | "reasoning" | "model" | "sessionId">;

export type Action =
  | TaskAction
  | { type: "email"; action: "read" | "flag"; id: string; value: boolean }
  | { type: "email"; action: "addCategory" | "removeCategory"; id: string; category: string; agent?: AgentNote }
  | { type: "email"; action: "move"; id: string; folderId: string }
  | { type: "email"; action: "delete"; id: string }
  /**
   * On an email pulled from a spam folder, so the ID is of its copy in the spam container. It moves
   * to the Inbox, or to Deleted Items or Trash, after being reported for reportPhishing.
   */
  | { type: "email"; action: SpamActionName; id: string }
  | { type: "email"; action: "draft"; mailbox: string; draft: DraftInput }
  | { type: "calendar"; action: "create"; mailbox: string; calendarId: string; event: EventInput }
  | { type: "calendar"; action: "update"; id: string; event: EventInput }
  | { type: "calendar"; action: "delete"; id: string };

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const SPAM_ACTIONS = ["notSpam", "deleteSpam", "reportPhishing"] as const;
type SpamActionName = typeof SPAM_ACTIONS[number];

export function isSpamAction(action: Action): action is Extract<Action, { action: SpamActionName }> {
  return (SPAM_ACTIONS as readonly string[]).includes(action.action);
}

export function invalid(reason: string): IntegrationError {
  return new IntegrationError(`Invalid request: ${reason}.`, 400);
}

export function text(value: unknown, field: string, maximum: number, minimum = 1): string {
  const result = typeof value === "string" ? value.trim() : undefined;
  // Control characters are never valid in these values.
  if (result === undefined || result.length < minimum || result.length > maximum || /[\u0000-\u001f]/.test(result)) {
    throw invalid(`"${field}" needs ${minimum}-${maximum} characters on one line`);
  }
  return result;
}

function flag(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw invalid(`"${field}" must be true or false`);
  return value;
}

const isTime = (value: unknown): value is string => typeof value === "string" && TIME.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value.slice(0, 19));

export function time(value: unknown, field: string): string {
  if (!isTime(value)) throw invalid(`"${field}" must be a UTC time such as 2026-12-27T01:00:00Z`);
  return value;
}

const REPEAT_FIELDS = ["every", "interval", "days", "week", "until", "count", "timeZone"];

function whole(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 999) {
    throw invalid(`"${field}" must be a whole number from 1 to 999`);
  }
  return value;
}

/** Whether the date is, for example, the second or last of those days in its month. */
function isNthDay(date: Date, days: Weekday[], week: typeof WEEKS[number]): boolean {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const matches = Array.from({ length }, (_, index) => index + 1)
    .filter((day) => days.includes(WEEKDAYS[new Date(Date.UTC(year, month, day)).getUTCDay()]!));
  return matches.at(week === "last" ? -1 : WEEKS.indexOf(week)) === date.getUTCDate();
}

/**
 * The first event must be one of the repeats, because Outlook would otherwise move it to the next one
 * and Google would keep it as an extra.
 */
function repeatPattern(repeat: Record<string, unknown>, every: Repeat["every"], first: string) {
  const date = new Date(first);
  const weekday = WEEKDAYS[date.getUTCDay()]!;
  const week = WEEKS.find((each) => each === repeat.week);
  if (repeat.week !== undefined && (!week || (every !== "month" && every !== "year"))) {
    throw invalid(`"repeat.week" is one of ${WEEKS.join(", ")}, for every month or year`);
  }
  if (every !== "week" && !week) {
    if (repeat.days !== undefined) throw invalid("\"repeat.days\" needs every week, or \"repeat.week\"");
    return {};
  }
  const list = repeat.days ?? [weekday];
  if (!Array.isArray(list) || !list.length || !list.every((each) => (WEEKDAYS as readonly unknown[]).includes(each))) {
    throw invalid(`"repeat.days" must be a list of days such as ["monday", "friday"]`);
  }
  const days = WEEKDAYS.filter((day) => list.includes(day));
  if (!week) {
    if (!days.includes(weekday)) throw invalid(`the event starts on a ${weekday}, so "repeat.days" must include it`);
    return { days };
  }
  if (!isNthDay(date, days, week)) {
    throw invalid(`the event must start on the ${week} of "repeat.days" in its month`);
  }
  return { days, week };
}

function repeatInput(value: unknown, { start, isAllDay }: EventInput): Repeat {
  const repeat = (value ?? {}) as Record<string, unknown>;
  const unknown = Object.keys(repeat).find((key) => !REPEAT_FIELDS.includes(key));
  if (unknown !== undefined) throw invalid(`"repeat" has only ${REPEAT_FIELDS.join(", ")}`);
  const every = FREQUENCIES.find((each) => each === repeat.every);
  if (!every) throw invalid(`"repeat.every" must be one of ${FREQUENCIES.join(", ")}`);
  // An all-day event is only dates, which no time zone should move.
  const timeZone = isAllDay ? "UTC" : text(repeat.timeZone ?? "UTC", "repeat.timeZone", 60);
  let first;
  try {
    first = localTime(start, timeZone).slice(0, 10);
  } catch {
    throw invalid("\"repeat.timeZone\" must be an IANA name such as Australia/Sydney");
  }
  const interval = whole(repeat.interval ?? 1, "repeat.interval");
  const result = { every, interval, ...repeatPattern(repeat, every, first), timeZone };
  const { until, count } = repeat;
  if (until !== undefined && count !== undefined) throw invalid("a series ends by \"until\" or \"count\", not both");
  if (count !== undefined) return { ...result, count: whole(count, "repeat.count") };
  if (until === undefined) return result;
  if (typeof until !== "string" || !isTime(`${until}T00:00:00Z`) || until < first) {
    throw invalid("\"repeat.until\" must be a date such as 2027-12-27, no earlier than the first event");
  }
  return { ...result, until };
}

function eventInput(value: unknown, isNew: boolean): EventInput {
  const event = (value ?? {}) as Record<string, unknown>;
  const result = {
    subject: text(event.subject, "subject", 255),
    start: time(event.start, "start"),
    end: time(event.end, "end"),
    isAllDay: flag(event.isAllDay, "isAllDay"),
    location: text(event.location ?? "", "location", 255, 0),
  };
  if (result.end <= result.start) throw invalid("the event must end after it starts");
  if (result.isAllDay && ![result.start, result.end].every((item) => item.endsWith("T00:00:00Z"))) {
    throw invalid("an all-day event starts and ends at midnight");
  }
  if (event.repeat === undefined) return result;
  if (!isNew) throw invalid("\"repeat\" can only be set on a new event");
  return { ...result, repeat: repeatInput(event.repeat, result) };
}

export function agentNote(value: unknown): AgentNote {
  const { name, reasoning, model, sessionId } = (value ?? {}) as Record<string, unknown>;
  return {
    name: text(name, "agent.name", 60),
    reasoning: text(reasoning, "agent.reasoning", 1000, 0),
    ...(model !== undefined && { model: text(model, "agent.model", 100) }),
    ...(sessionId !== undefined && { sessionId: text(sessionId, "agent.sessionId", 200) }),
  };
}

function triageNote(value: unknown, category: string): AgentNote {
  if (!TRIAGE_LABELS.includes(category)) throw invalid(`an agent's "category" is one of ${TRIAGE_LABELS.join(", ")}`);
  return agentNote(value);
}

// Plain addresses only, so nothing can add to an email's headers.
const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

function addresses(value: unknown, field: string): string[] {
  const list = value ?? [];
  if (!Array.isArray(list) || list.length > 20 ||
      !list.every((each) => typeof each === "string" && each.length <= 254 && ADDRESS.test(each))) {
    throw invalid(`"${field}" must be a list of up to 20 email addresses`);
  }
  return list as string[];
}

function draftInput(value: unknown): DraftInput {
  const draft = (value ?? {}) as Record<string, unknown>;
  const body = typeof draft.body === "string" ? draft.body.replace(/\r\n?/g, "\n").trim() : "";
  if (!body || body.length > 20_000 || /[\u0000-\u0008\u000b-\u001f]/.test(body)) {
    throw invalid("\"body\" needs 1-20000 characters of plain text");
  }
  return {
    to: addresses(draft.to, "to"),
    cc: addresses(draft.cc, "cc"),
    subject: text(draft.subject, "subject", 255),
    body,
  };
}

export function parseAction(value: unknown): Action {
  const body = (value ?? {}) as Record<string, unknown>;
  const { type, action } = body;
  const id = () => {
    if (typeof body.id !== "string" || !/^[0-9a-f]{64}$/.test(body.id)) throw invalid("\"id\" is not an item ID");
    return body.id;
  };
  if (type === "email") {
    if (action === "draft") {
      return { type, action, mailbox: text(body.mailbox, "mailbox", 40), draft: draftInput(body.draft) };
    }
    if (action === "read" || action === "flag") return { type, action, id: id(), value: flag(body.value, "value") };
    if (action === "addCategory" || action === "removeCategory") {
      const category = text(body.category, "category", 100);
      return {
        type, action, id: id(), category,
        ...(action === "addCategory" && body.agent !== undefined && { agent: triageNote(body.agent, category) }),
      };
    }
    if (action === "move") return { type, action, id: id(), folderId: text(body.folderId, "folderId", 1024) };
    if (action === "delete") return { type, action, id: id() };
    const spamAction = SPAM_ACTIONS.find((name) => name === action);
    if (spamAction) return { type, action: spamAction, id: id() };
  }
  if (type === "calendar") {
    if (action === "create") {
      return {
        type, action, mailbox: text(body.mailbox, "mailbox", 40),
        calendarId: text(body.calendarId, "calendarId", 1024), event: eventInput(body.event, true),
      };
    }
    if (action === "update") return { type, action, id: id(), event: eventInput(body.event, false) };
    if (action === "delete") return { type, action, id: id() };
  }
  if (type === "task") {
    if (action === "create") {
      const task = taskInput(body.task);
      return {
        type, action, mailbox: text(body.mailbox, "mailbox", 40),
        ...(body.listId !== undefined && { listId: text(body.listId, "listId", 1024) }),
        ...(body.list !== undefined && { list: text(body.list, "list", 255) }),
        task: { ...task, title: text(task.title, "title", 255) },
      };
    }
    if (action === "update") {
      const task = taskInput(body.task);
      if (!Object.keys(task).length) throw invalid("\"task\" has nothing to change");
      return { type, action, id: id(), task };
    }
    if (action === "complete") return { type, action, id: id(), value: flag(body.value, "value") };
    if (action === "delete") return { type, action, id: id() };
  }
  throw invalid("unknown action");
}

/**
 * Agents need not know calendar IDs. For a new event without one, this picks the calendar they
 * name in "calendar", or else the mailbox's default.
 */
export async function withCalendar(value: unknown, open: Dependencies["open"]): Promise<unknown> {
  const body = (value ?? {}) as Record<string, unknown>;
  if (body.type !== "calendar" || body.action !== "create" || body.calendarId !== undefined) return value;
  const name = body.calendar === undefined ? undefined : text(body.calendar, "calendar", 255).toLowerCase();
  const { writer } = await open(text(body.mailbox, "mailbox", 40), "Calendar");
  const calendars = await writer.calendars();
  const found = name === undefined ? calendars[0] : calendars.find((each) => each.name.toLowerCase() === name);
  if (!found) throw invalid("this mailbox has no calendar of that name that can be changed");
  return { ...body, calendarId: found.id };
}

export interface Dependencies extends TaskDependencies {
  store: ItemStore;
  /** The emails pulled from spam folders. Missing when there is no container for them. */
  spam?: ItemStore | undefined;
  /** Signs in to the mailbox with permission to change it. */
  open(mailbox: string, scope: "Email" | "Calendar"): Promise<{ writer: Writer; mailbox: Mailbox }>;
  now?: Date;
}

/** Changes the mailbox first, then the saved item, so the web app shows the result at once. */
export async function applyAction(action: Action, dependencies: Dependencies) {
  if (action.type === "task") return applyTaskAction(action, dependencies);
  const { store, spam, open, now = new Date() } = dependencies;
  const changedAt = now.toISOString();
  const find = (list: Place[], id: string, field: string) => {
    const place = list.find((item) => item.id === id);
    if (!place) throw invalid(`"${field}" is not one of this mailbox's choices`);
    return place;
  };

  if (action.action === "create") {
    const { writer, mailbox } = await open(action.mailbox, "Calendar");
    const calendar = find(await writer.calendars(), action.calendarId, "calendarId");
    const item = toEventItem(mailbox, calendar, await writer.createEvent(calendar.id, action.event), changedAt);
    if (!await store.create(item)) return { item: await replaceItem(item, store) };
    return { item };
  }

  if (action.action === "draft") {
    // Nothing is saved here, as pulls read only the Inbox.
    const { writer } = await open(action.mailbox, "Email");
    await writer.createDraft(action.draft);
    return { drafted: true };
  }

  // Checked before the mailbox changes, so nothing is removed that cannot be kept.
  const noArchive = () =>
    new IntegrationError("The archive is not set up, so nothing was changed. Run deploy.ps1.", 500);

  if (isSpamAction(action)) {
    if (!spam) throw new IntegrationError("The spam container is not set up. Run deploy.ps1.", 500);
    const saved = await spam.read(action.id, "email");
    if (!saved) throw new IntegrationError("That spam email is not saved.", 404);
    if (!store.archive || !spam.archive) throw noArchive();
    const { writer } = await open(saved.mailbox.name, "Email");
    let result;
    if (action.action === "notSpam") {
      // Reported while still in the spam folder. A refused report does not keep a wanted email there.
      let unreported: unknown;
      try {
        await writer.reportNotSpam(saved.sourceId);
      } catch (error) {
        unreported = error;
      }
      await writer.notSpam(saved.sourceId);
      // Now an Inbox email, so it joins the others. The spam agent's note does not apply there.
      const { agent: _, ...email } = saved;
      const item = changeItem(email, { folder: INBOX }, changedAt);
      await saveItems([item], store);
      result = { item, ...(unreported !== undefined && { unreported }) };
    } else {
      // Reported first, so an email that cannot be reported is left where it is.
      if (action.action === "reportPhishing") await writer.reportPhishing(saved.sourceId);
      await writer.deleteMessage(saved.sourceId);
      // It may also be with the other emails, if it was moved to spam after being pulled from the Inbox.
      const listed = await store.read(saved.id, "email");
      if (listed) await store.archive(listed, changedAt);
      result = { deleted: true };
    }
    // Last, so a failure before this leaves the spam copy to try again with. It is kept even when the email is
    // not spam, as the Inbox copy lacks the spam agent's note.
    await spam.archive(saved, changedAt);
    return result;
  }

  const type: ItemType = action.type;
  const item = await store.read(action.id, type);
  if (!item) throw new IntegrationError("That item is not saved.", 404);
  // An orphan has gone from the calendar, so only its saved record is left to delete.
  if (action.action === "delete" && action.type === "calendar" && isOrphan(item)) {
    if (!store.archive) throw noArchive();
    await store.archive(item, changedAt);
    return { deleted: true };
  }
  const { writer } = await open(item.mailbox.name, item.type === "calendar" ? "Calendar" : "Email");
  const data = item.data as { calendar?: Place; folder?: Place };
  const save = async (changed: AgendaItem) => ({ item: await replaceItem(changed, store) });
  const change = (changes: object) => save(changeItem(item, changes, changedAt));

  switch (action.action) {
    case "read":
      await writer.setRead(item.sourceId, action.value);
      return change({ isRead: action.value });
    case "flag":
      await writer.setFlag(item.sourceId, action.value);
      return change({ isFlagged: action.value });
    case "addCategory":
    case "removeCategory": {
      const categories = await writer.setCategory(item.sourceId, action.category, action.action === "addCategory");
      const changed = changeItem(item, { categories }, changedAt);
      if (!action.agent) return save(changed);
      // Gmail keeps an existing label's capitalisation.
      const label = categories.find((name) => name.toLowerCase() === action.category.toLowerCase()) ?? action.category;
      return save({ ...changed, agent: { ...action.agent, decision: action.category, label, decidedAt: changedAt } });
    }
    case "move": {
      const folder = find(await writer.folders(), action.folderId, "folderId");
      await writer.move(item.sourceId, folder, data.folder?.id);
      return change({ folder });
    }
    case "update": {
      const event = await writer.updateEvent(item.sourceId, action.event);
      const updated = toEventItem(item.mailbox, data.calendar!, event, changedAt);
      return save({ ...updated, id: item.id, sourceId: item.sourceId, fetchedAt: item.fetchedAt });
    }
    case "delete":
      if (!store.archive) throw noArchive();
      if (action.type === "email") await writer.deleteMessage(item.sourceId);
      // An event already gone from the calendar, but not labelled an orphan, is still removed here.
      else await unlessGone(writer.deleteEvent(item.sourceId));
      await store.archive(item, changedAt);
      return { deleted: true };
  }
}
