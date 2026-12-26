import { CosmosClient } from "@azure/cosmos";
import type { SqlParameter } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";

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
  search?: string;
  /** Only emails with at least one of these categories, ignoring case. */
  categories?: string[];
  /** Leaves out emails in a Drawer folder, wherever that folder is. */
  noDrawer?: boolean;
  /** Only items at or after this UTC time. */
  from?: string;
  order: "newest" | "oldest";
  offset: number;
  limit: number;
}

export interface Summary {
  /** The date and categories of each email received in the range. */
  emails: object[];
  /** Events running in the range, earliest first. */
  events: object[];
  /** All saved emails: `All`, those with each label, and `None` with none of them. */
  totals: Record<string, number>;
}

export interface SpamFilter {
  mailbox?: string;
  /** The spam agent's label, or "none" for those not checked yet. */
  label?: "Spam" | "Normal" | "none";
  offset: number;
  limit: number;
}

export interface Store {
  /** The spam pulled on request, kept apart from the agenda. Missing when there is no spam container. */
  spam?: { list(filter: SpamFilter): Promise<object[]>; get(id: string): Promise<object | undefined> };
  summary(range: Range, labels: string[]): Promise<Summary>;
  /** The configured tag colors, or undefined before they are saved. */
  colors(): Promise<object | undefined>;
  mailboxes(): Promise<object[]>;
  list(filter: Filter): Promise<object[]>;
  get(id: string, type: string): Promise<object | undefined>;
  /** Queued changes waiting for review, those that failed, and the latest of the others. */
  approvals(): Promise<{ pending: object[]; failed: object[]; recent: object[] }>;
}

// Matches emails with at least one of these categories, ignoring case.
function hasCategory(values: string[], parameters: SqlParameter[]): string {
  const any = values.map((value, index) => {
    parameters.push({ name: `@category${index}`, value });
    return `STRINGEQUALS(label, @category${index}, true)`;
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

export function listQuery(filter: Filter): { query: string; parameters: SqlParameter[] } {
  const where: string[] = [];
  const parameters: SqlParameter[] = [
    { name: "@offset", value: filter.offset },
    { name: "@limit", value: filter.limit },
  ];
  const add = (clause: string, name: string, value: string) => {
    where.push(clause);
    parameters.push({ name, value });
  };
  if (filter.type) add("c.type = @type", "@type", filter.type);
  if (filter.mailbox) add("c.mailbox.name = @mailbox", "@mailbox", filter.mailbox);
  if (filter.from) add("c.dateTime >= @from", "@from", filter.from);
  if (filter.categories) where.push(hasCategory(filter.categories, parameters));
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
  // The list leaves out bodies; the full record is read when one is opened.
  const query = "SELECT c.id, c.type, c.source, c.mailbox, c.dateTime, c.data.subject, c.data.preview, " +
    'c.data.location, c.data["from"] AS sender, c.data["end"] AS endTime, c.data.isAllDay, ' +
    "c.data.isRead, c.data.isCancelled, c.data.calendar, c.data.categories, c.data.isFlagged, c.data.folder FROM c" +
    (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
    ` ORDER BY c.dateTime ${filter.order === "oldest" ? "ASC" : "DESC"} OFFSET @offset LIMIT @limit`;
  return { query, parameters };
}

export function spamQuery(filter: SpamFilter): { query: string; parameters: SqlParameter[] } {
  const where = ["c.type = 'email'"];
  const parameters: SqlParameter[] = [
    { name: "@offset", value: filter.offset },
    { name: "@limit", value: filter.limit },
  ];
  if (filter.mailbox) {
    where.push("c.mailbox.name = @mailbox");
    parameters.push({ name: "@mailbox", value: filter.mailbox });
  }
  if (filter.label === "none") where.push("NOT IS_DEFINED(c.agent.label)");
  else if (filter.label) {
    where.push("c.agent.label = @label");
    parameters.push({ name: "@label", value: filter.label });
  }
  const query = 'SELECT c.id, c.mailbox, c.dateTime, c.data.subject, c.data.preview, c.data["from"] AS sender, ' +
    "c.agent.label AS label, c.agent.reasoning AS reason FROM c " +
    `WHERE ${where.join(" AND ")} ORDER BY c.dateTime DESC OFFSET @offset LIMIT @limit`;
  return { query, parameters };
}

export function cosmosStore(
  endpoint: string, database: string, name: string, actionsName: string, archiveName?: string, spamName?: string,
  configName?: string,
): Store {
  const db = new CosmosClient({ endpoint, aadCredentials: new DefaultAzureCredential() }).database(database);
  const container = db.container(name);
  const all = async <T = object>(spec: string | ReturnType<typeof listQuery>, from = container): Promise<T[]> =>
    (await from.items.query<T>(spec).fetchAll()).resources;
  const spam = spamName ? db.container(spamName) : undefined;
  return {
    ...(spam && {
      spam: {
        list: (filter: SpamFilter) => all(spamQuery(filter), spam),
        get: async (id: string) => (await spam.item(id, "email").read()).resource,
      },
    }),
    async summary(range, labels) {
      const queries = summaryQueries(range, labels);
      const counted = Object.entries(queries.totals);
      const [emails, events, totals] = await Promise.all([
        all(queries.emails),
        all(queries.events),
        Promise.all(counted.map(async ([name, spec]) => [name, (await all<number>(spec))[0] ?? 0] as const)),
      ]);
      return { emails, events, totals: Object.fromEntries(totals) };
    },
    colors: async () => configName
      ? (await db.container(configName).item("colors", "settings").read()).resource
      : undefined,
    mailboxes: () => all("SELECT DISTINCT VALUE c.mailbox FROM c"),
    list: (filter) => all(listQuery(filter)),
    async get(id, type) {
      const saved = (await container.item(id, type).read()).resource;
      if (saved || !archiveName) return saved;
      // A deleted item is in the archive, once for each time it was deleted.
      const query = {
        query: "SELECT TOP 1 * FROM c WHERE c.itemId = @id ORDER BY c.deletedAt DESC",
        parameters: [{ name: "@id", value: id }],
      };
      return (await db.container(archiveName).items.query<object>(query, { partitionKey: type }).fetchAll())
        .resources[0];
    },
    async approvals() {
      const actions = db.container(actionsName);
      const [pending, failed, recent] = await Promise.all([
        all("SELECT * FROM c WHERE c.status = 'pending' ORDER BY c.createdAt", actions),
        all("SELECT TOP 50 * FROM c WHERE c.status = 'failed' ORDER BY c.updatedAt DESC", actions),
        all("SELECT TOP 20 * FROM c WHERE c.status NOT IN ('pending', 'failed') ORDER BY c.updatedAt DESC", actions),
      ]);
      return { pending, failed, recent };
    },
  };
}
