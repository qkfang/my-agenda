// The filters of the data APIs, and the Cosmos DB queries they stand for.
import type { SqlParameter, SqlQuerySpec } from "@azure/cosmos";
import type { EmailFilter } from "./agent.js";
import { TRIAGE_LABELS } from "./items.js";

const PAGE_SIZE = 50;
const DEFAULT_EVENTS = 20;

/** The category filter for emails without a triage label. */
export const NO_CATEGORY = "None";

/** A run of days in the user's time zone, ending before `to` and `toDay`. */
export interface Range {
  /** The times at which the days start and end. */
  from: string;
  to: string;
  /** The same days at midnight UTC, which is how all-day events are saved. */
  fromDay: string;
  toDay: string;
}

export interface Filter {
  /** Only emails received, or events running, on these days. */
  range?: Range;
  type?: "email" | "calendar";
  mailbox?: string;
  /** Only items in one of these mailboxes, those of a group. */
  mailboxes?: string[];
  search?: string;
  /** Only emails with at least one of these categories, ignoring case. */
  categories?: string[];
  /** Only emails in the folder of this name, ignoring case. */
  folder?: string;
  /** Only items with this tag, ignoring case. */
  tag?: string;
  /** Leaves out emails in a Drawer folder, wherever that folder is. */
  noDrawer?: boolean;
  /** Only items at or after this UTC time. */
  from?: string;
  order: "newest" | "oldest";
  offset: number;
  limit: number;
}

export interface SpamFilter {
  mailbox?: string;
  mailboxes?: string[];
  /** The spam agent's label, or "none" for those not checked yet. */
  label?: "Spam" | "Normal" | "none";
  tag?: string;
  offset: number;
  limit: number;
}

export interface TaskFilter {
  mailbox?: string;
  mailboxes?: string[];
  status: "open" | "completed" | "all";
  search?: string;
  tag?: string;
  /** Also gives each task's notes in full, for editing them. */
  notes?: boolean;
  offset: number;
  limit: number;
}

/** Which saved emails an agent asks for. Without a limit, all that match. */
export type EmailSearch = EmailFilter & { offset?: number; limit?: number };

export type EventSearch = { since: string; before?: string; search?: string; limit: number };

/** The days asked for, which the browser works out in its own time zone. */
export function parseRange(query: URLSearchParams): Range | undefined {
  const [from = "", to = "", fromDay = "", toDay = ""] =
    ["from", "to", "fromDay", "toDay"].map((name) => query.get(name) ?? "");
  const time = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
  const day = /^\d{4}-\d\d-\d\d$/;
  if (!time.test(from) || !time.test(to) || !day.test(fromDay) || !day.test(toDay)) return undefined;
  return { from, to, fromDay: `${fromDay}T00:00:00Z`, toDay: `${toDay}T00:00:00Z` };
}

export function parseFilter(query: URLSearchParams, now = new Date()): Filter {
  const range = parseRange(query);
  const type = query.get("type");
  const mailbox = query.get("mailbox");
  const search = query.get("q")?.trim().slice(0, 100);
  const upcoming = query.get("upcoming") === "true";
  const categories = [...TRIAGE_LABELS, NO_CATEGORY].filter((name) => query.getAll("category").includes(name));
  const folder = query.get("folder")?.slice(0, 500);
  const tag = parseTag(query);
  // A chosen folder is shown whole, also when it is Drawer.
  const noDrawer = query.get("noDrawer") === "true" && !folder;
  return {
    ...((type === "email" || type === "calendar") && { type }),
    ...(mailbox && { mailbox }),
    ...(search && { search }),
    ...(categories.length > 0 && { categories }),
    ...(folder && { folder }),
    ...(tag && { tag }),
    ...(noDrawer && { noDrawer }),
    ...(upcoming && { from: `${now.toISOString().slice(0, 19)}Z` }),
    ...(range && { range }),
    // The calendar always reads forward in time, so the furthest events come last.
    order: type === "calendar" || query.get("order") === "oldest" ? "oldest" : "newest",
    offset: Math.max(0, Math.trunc(Number(query.get("offset")) || 0)),
    limit: PAGE_SIZE,
  };
}

const parseTag = (query: URLSearchParams) => query.get("tag")?.trim().slice(0, 50);

export function parseSpamFilter(query: URLSearchParams): SpamFilter {
  const mailbox = query.get("mailbox");
  const label = query.get("label");
  const tag = parseTag(query);
  return {
    ...(mailbox && { mailbox }),
    ...((label === "Spam" || label === "Normal" || label === "none") && { label }),
    ...(tag && { tag }),
    offset: Math.max(0, Math.trunc(Number(query.get("offset")) || 0)),
    limit: PAGE_SIZE,
  };
}

export function parseTaskFilter(query: URLSearchParams): TaskFilter {
  const mailbox = query.get("mailbox");
  const status = query.get("status");
  const search = query.get("q")?.trim().slice(0, 100);
  const tag = parseTag(query);
  return {
    ...(mailbox && { mailbox }),
    status: status === "completed" || status === "all" ? status : "open",
    ...(search && { search }),
    ...(tag && { tag }),
    ...(query.get("notes") === "true" && { notes: true }),
    offset: Math.max(0, Math.trunc(Number(query.get("offset")) || 0)),
    limit: PAGE_SIZE,
  };
}

function taskWhere(filter: TaskFilter, parameters: SqlParameter[]): string[] {
  const where = ["c.type = 'task'"];
  if (filter.mailbox) {
    where.push("c.mailbox.name = @mailbox");
    parameters.push({ name: "@mailbox", value: filter.mailbox });
  }
  if (filter.mailboxes) where.push(inMailboxes(filter.mailboxes, parameters));
  if (filter.status !== "all") where.push(`c.data.isCompleted = ${filter.status === "completed"}`);
  if (filter.search) {
    where.push("(CONTAINS(c.data.subject, @search, true) OR CONTAINS(c.data.body, @search, true))");
    parameters.push({ name: "@search", value: filter.search });
  }
  return where;
}

export function taskQuery(filter: TaskFilter): SqlQuerySpec {
  const parameters: SqlParameter[] = [
    { name: "@offset", value: filter.offset },
    { name: "@limit", value: filter.limit },
  ];
  const where = taskWhere(filter, parameters);
  if (filter.tag) where.push(hasTag(filter.tag, parameters));
  const query = "SELECT c.id, c.mailbox, c.dateTime, c.data.subject, c.data.list, c.data.isCompleted, " +
    "c.data.importance, c.data.due, c.tags, LEFT(c.data.body, 200) AS preview" +
    `${filter.notes ? ", c.data.body AS notes" : ""} FROM c ` +
    `WHERE ${where.join(" AND ")} ORDER BY c.dateTime DESC OFFSET @offset LIMIT @limit`;
  return { query, parameters };
}

/** The tags of every task the filter shows, whatever their tag. */
export function taskFacetQuery(filter: TaskFilter): SqlQuerySpec {
  const parameters: SqlParameter[] = [];
  const where = [...taskWhere(filter, parameters), "IS_DEFINED(c.tags)"];
  return { query: `SELECT c.tags FROM c WHERE ${where.join(" AND ")}`, parameters };
}

function hasTag(tag: string, parameters: SqlParameter[]): string {
  parameters.push({ name: "@tag", value: tag });
  return "EXISTS(SELECT VALUE tag FROM tag IN c.tags WHERE STRINGEQUALS(tag, @tag, true))";
}

// An empty list matches nothing.
function inMailboxes(names: string[], parameters: SqlParameter[]): string {
  parameters.push({ name: "@mailboxes", value: names });
  return "ARRAY_CONTAINS(@mailboxes, c.mailbox.name)";
}

// Matches emails with at least one of these categories, ignoring case. A second use in one query needs
// its own prefix for the parameter names.
function hasCategory(values: string[], parameters: SqlParameter[], prefix = "category"): string {
  const any = values.map((value, index) => {
    parameters.push({ name: `@${prefix}${index}`, value });
    return `STRINGEQUALS(label, @${prefix}${index}, true)`;
  });
  return `EXISTS(SELECT VALUE label FROM label IN c.data.categories WHERE ${any.join(" OR ")})`;
}

// Matches emails received, or events running, in the range.
function inRange({ from, to, fromDay, toDay }: Range, type: Filter["type"], parameters: SqlParameter[]): string {
  parameters.push({ name: "@start", value: from }, { name: "@end", value: to });
  if (type !== "calendar") return "c.dateTime >= @start AND c.dateTime < @end";
  parameters.push({ name: "@startDay", value: fromDay }, { name: "@endDay", value: toDay });
  // All-day events are dates, so they are compared with the days rather than the times.
  const overlaps = (start: string, end: string) =>
    `c.dateTime < ${end} AND (c.data["end"] > ${start} OR c.dateTime >= ${start})`;
  return `((c.data.isAllDay = true AND ${overlaps("@startDay", "@endDay")}) OR ` +
    `((c.data.isAllDay ?? false) != true AND ${overlaps("@start", "@end")}))`;
}

export function summaryQueries(range: Range, labels: string[]) {
  const emails: SqlParameter[] = [];
  const events: SqlParameter[] = [];
  const count = (names?: string[], without = false) => {
    const parameters: SqlParameter[] = [];
    const clause = names ? ` AND ${without ? "NOT " : ""}${hasCategory(names, parameters)}` : "";
    return { query: `SELECT VALUE COUNT(1) FROM c WHERE c.type = 'email'${clause}`, parameters };
  };
  return {
    emails: {
      query: "SELECT c.dateTime, c.data.categories FROM c WHERE c.type = 'email' AND " +
        inRange(range, "email", emails),
      parameters: emails,
    },
    events: {
      query: 'SELECT c.id, c.type, c.mailbox, c.dateTime, c.data.subject, c.data.location, c.data["end"] AS endTime, ' +
        "c.data.isAllDay, c.data.isCancelled, c.data.categories FROM c " +
        `WHERE c.type = 'calendar' AND ${inRange(range, "calendar", events)} ORDER BY c.dateTime ASC`,
      parameters: events,
    },
    totals: {
      All: count(),
      ...Object.fromEntries(labels.map((label) => [label, count([label])])),
      None: count(labels, true),
    },
  };
}

function listWhere(filter: Filter, parameters: SqlParameter[]): string[] {
  const where: string[] = [];
  const add = (clause: string, name: string, value: string) => {
    where.push(clause);
    parameters.push({ name, value });
  };
  if (filter.type) add("c.type = @type", "@type", filter.type);
  if (filter.mailbox) add("c.mailbox.name = @mailbox", "@mailbox", filter.mailbox);
  if (filter.mailboxes) where.push(inMailboxes(filter.mailboxes, parameters));
  if (filter.from) add("c.dateTime >= @from", "@from", filter.from);
  if (filter.categories) {
    const labels = filter.categories.filter((name) => name !== NO_CATEGORY);
    // Events have no triage label either, but "no category" is of emails.
    const untriaged = () => `(c.type = 'email' AND NOT ${hasCategory(TRIAGE_LABELS, parameters, "triage")})`;
    const any = [
      ...(labels.length ? [hasCategory(labels, parameters)] : []),
      ...(labels.length < filter.categories.length ? [untriaged()] : []),
    ];
    where.push(any.length > 1 ? `(${any.join(" OR ")})` : any[0]!);
  }
  if (filter.folder) {
    // An email without a folder is in the Inbox.
    const none = filter.folder.toLowerCase() === "inbox"
      ? "(c.type = 'email' AND NOT IS_STRING(c.data.folder.name)) OR " : "";
    add(`(${none}STRINGEQUALS(c.data.folder.name, @folder, true))`, "@folder", filter.folder);
  }
  if (filter.tag) where.push(hasTag(filter.tag, parameters));
  // IS_STRING is false without a folder, so such an item is kept.
  if (filter.noDrawer) {
    where.push("NOT (IS_STRING(c.data.folder.name) AND (STRINGEQUALS(c.data.folder.name, 'Drawer', true) " +
      "OR ENDSWITH(c.data.folder.name, '/Drawer', true)))");
  }
  if (filter.range) where.push(inRange(filter.range, filter.type, parameters));
  if (filter.search) {
    const fields = ['c.data.subject', 'c.data.preview', 'c.data.location', 'c.data["from"].name',
      'c.data["from"].address'];
    add(`(${fields.map((field) => `CONTAINS(${field}, @search, true)`).join(" OR ")})`, "@search", filter.search);
  }
  return where;
}

export function listQuery(filter: Filter): SqlQuerySpec {
  const parameters: SqlParameter[] = [
    { name: "@offset", value: filter.offset },
    { name: "@limit", value: filter.limit },
  ];
  const where = listWhere(filter, parameters);
  // The list leaves out bodies; the full record is read when one is opened.
  const query = "SELECT c.id, c.type, c.source, c.mailbox, c.dateTime, c.data.subject, c.data.preview, " +
    'c.data.location, c.data["from"] AS sender, c.data["end"] AS endTime, c.data.isAllDay, ' +
    "c.data.isRead, c.data.isCancelled, c.data.calendar, c.data.categories, c.data.isFlagged, c.data.folder, " +
    "c.tags FROM c" +
    (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
    ` ORDER BY c.dateTime ${filter.order === "oldest" ? "ASC" : "DESC"} OFFSET @offset LIMIT @limit`;
  return { query, parameters };
}

/** What the navigation counts: the filter's items in any folder, category and tag. */
export function facetQuery(filter: Filter): SqlQuerySpec {
  const { folder: _, categories: __, tag: ___, noDrawer: ____, ...rest } = filter;
  const parameters: SqlParameter[] = [];
  const where = listWhere(rest, parameters);
  // Events only have tags to count.
  if (filter.type === "calendar") where.push("IS_DEFINED(c.tags)");
  const query = "SELECT c.type, c.data.folder.name AS folder, c.data.categories, c.tags FROM c" +
    (where.length ? ` WHERE ${where.join(" AND ")}` : "");
  return { query, parameters };
}

function spamWhere(filter: Pick<SpamFilter, "mailbox" | "mailboxes">, parameters: SqlParameter[]): string[] {
  const where = ["c.type = 'email'"];
  if (filter.mailbox) {
    where.push("c.mailbox.name = @mailbox");
    parameters.push({ name: "@mailbox", value: filter.mailbox });
  }
  if (filter.mailboxes) where.push(inMailboxes(filter.mailboxes, parameters));
  return where;
}

/** The label and tags of every spam email of the mailboxes. */
export function spamFacetQuery(filter: SpamFilter): SqlQuerySpec {
  const parameters: SqlParameter[] = [];
  const where = spamWhere(filter, parameters);
  return { query: `SELECT c.agent.label AS label, c.tags FROM c WHERE ${where.join(" AND ")}`, parameters };
}

export function spamQuery(filter: SpamFilter): SqlQuerySpec {
  const parameters: SqlParameter[] = [
    { name: "@offset", value: filter.offset },
    { name: "@limit", value: filter.limit },
  ];
  const where = spamWhere(filter, parameters);
  if (filter.tag) where.push(hasTag(filter.tag, parameters));
  if (filter.label === "none") where.push("NOT IS_DEFINED(c.agent.label)");
  else if (filter.label) {
    where.push("c.agent.label = @label");
    parameters.push({ name: "@label", value: filter.label });
  }
  const query = 'SELECT c.id, c.mailbox, c.dateTime, c.data.subject, c.data.preview, c.data["from"] AS sender, ' +
    "c.agent.label AS label, c.agent.reasoning AS reason, c.tags FROM c " +
    `WHERE ${where.join(" AND ")} ORDER BY c.dateTime DESC OFFSET @offset LIMIT @limit`;
  return { query, parameters };
}

/** The WHERE clauses that pick saved emails or spam by ID and mailbox. */
function emailsIn({ ids, mailbox }: EmailFilter) {
  const where = ["c.type = 'email'"];
  const parameters: SqlParameter[] = [];
  const add = (clause: string, name: string, value: string | number | string[]) => {
    where.push(clause);
    parameters.push({ name, value });
  };
  if (ids) add("ARRAY_CONTAINS(@ids, c.id)", "@ids", ids);
  if (mailbox) add("c.mailbox.name = @mailbox", "@mailbox", mailbox);
  return { where, parameters, add };
}

export function emailSearchQuery(filter: EmailSearch): SqlQuerySpec {
  const { where, parameters, add } = emailsIn(filter);
  if (filter.search) {
    const fields = ['c.data.subject', 'c.data.preview', 'c.data.body', 'c.data["from"].name',
      'c.data["from"].address'];
    add(`(${fields.map((field) => `CONTAINS(${field}, @search, true)`).join(" OR ")})`, "@search", filter.search);
  }
  if (filter.since) add("c.dateTime >= @since", "@since", filter.since);
  if (filter.before) add("c.dateTime < @before", "@before", filter.before);
  if (filter.category) where.push(hasCategory([filter.category], parameters));
  if (filter.unreadOnly) where.push("c.data.isRead = false");
  if (filter.flaggedOnly) where.push("c.data.isFlagged = true");
  if (filter.unlabelledOnly) where.push(`NOT ${hasCategory(TRIAGE_LABELS, parameters, "triage")}`);
  let page = "";
  if (filter.limit !== undefined) {
    parameters.push({ name: "@offset", value: filter.offset ?? 0 }, { name: "@limit", value: filter.limit });
    page = " OFFSET @offset LIMIT @limit";
  }
  const query = 'SELECT c.id, c.mailbox.name AS mailbox, c.dateTime, c.data.subject, c.data["from"] AS sender, ' +
    "c.data.preview, c.data.isRead, c.data.isFlagged, c.data.hasAttachments, c.data.categories, " +
    `c.data.folder.name AS folder FROM c WHERE ${where.join(" AND ")} ORDER BY c.dateTime DESC${page}`;
  return { query, parameters };
}

/** The spam an agent is to check, all of it that matches. */
export function spamSearchQuery(filter: EmailFilter): SqlQuerySpec {
  const { where, parameters } = emailsIn(filter);
  if (filter.unlabelledOnly) where.push("NOT IS_DEFINED(c.agent.label)");
  const query = "SELECT c.id, c.mailbox.name AS mailbox, c.data.subject FROM c " +
    `WHERE ${where.join(" AND ")} ORDER BY c.dateTime DESC`;
  return { query, parameters };
}

export function eventSearchQuery({ since, before, search, limit }: EventSearch): SqlQuerySpec {
  const where = ["c.type = 'calendar'", 'c.data["end"] > @since'];
  const parameters: SqlParameter[] = [{ name: "@since", value: since }, { name: "@limit", value: limit }];
  if (before) {
    where.push("c.dateTime < @before");
    parameters.push({ name: "@before", value: before });
  }
  if (search) {
    where.push("(CONTAINS(c.data.subject, @search, true) OR CONTAINS(c.data.location, @search, true))");
    parameters.push({ name: "@search", value: search });
  }
  const query = "SELECT c.mailbox.name AS mailbox, c.data.calendar.name AS calendar, c.data.subject, c.data.start, " +
    'c.data["end"] AS endTime, c.data.isAllDay, c.data.isCancelled, c.data.location, c.data.categories FROM c ' +
    `WHERE ${where.join(" AND ")} ORDER BY c.dateTime ASC OFFSET 0 LIMIT @limit`;
  return { query, parameters };
}

/** The events asked for; without "since", those not over yet. */
export function parseEventSearch(query: URLSearchParams, now = new Date()): EventSearch {
  const before = query.get("before");
  const search = query.get("search")?.trim().slice(0, 100);
  const limit = Math.trunc(Number(query.get("limit")) || DEFAULT_EVENTS);
  return {
    since: query.get("since") || `${now.toISOString().slice(0, 19)}Z`,
    ...(before && { before }),
    ...(search && { search }),
    limit: Math.min(Math.max(limit, 1), PAGE_SIZE),
  };
}
