// The data APIs: every query of Cosmos DB that the web app and the agents need, so none of them
// reads the database itself. They change nothing, beyond saving the default colors the first time.
import { parseGroup } from "./accounts.js";
import { invalid } from "./actions.js";
import { parseTriage } from "./agent.js";
import type { EmailFilter } from "./agent.js";
import { IntegrationError } from "./errors.js";
import { mergeTags, TRIAGE_LABELS } from "./items.js";
import { NO_CATEGORY, parseEventSearch, parseFilter, parseRange, parseSpamFilter, parseTaskFilter } from "./queries.js";
import type { EmailSearch, EventSearch, Filter, Range, SpamFilter, TaskFilter } from "./queries.js";

/** What the navigation counts of one saved item. */
export type FacetRow = { type?: string; folder?: string; categories?: string[]; tags?: string[]; label?: string };

export interface Summary {
  /** The date and categories of each email received in the range. */
  emails: object[];
  /** Events running in the range, earliest first. */
  events: object[];
  /** All saved emails: `All`, those with each label, and `None` with none of them. */
  totals: Record<string, number>;
}

export interface DataStore {
  /** The spam pulled on request, kept apart from the agenda. Missing when there is no spam container. */
  spam?: {
    list(filter: SpamFilter): Promise<object[]>;
    facets(filter: SpamFilter): Promise<FacetRow[]>;
    get(id: string): Promise<object | undefined>;
    search(filter: EmailFilter): Promise<object[]>;
  };
  /** Microsoft To Do tasks. Missing when there is no tasks container. */
  tasks?: {
    list(filter: TaskFilter): Promise<object[]>;
    facets(filter: TaskFilter): Promise<FacetRow[]>;
    get(id: string): Promise<object | undefined>;
  };
  summary(range: Range, labels: string[]): Promise<Summary>;
  /** The mailboxes that have saved items. */
  mailboxes(): Promise<object[]>;
  list(filter: Filter): Promise<object[]>;
  facets(filter: Filter): Promise<FacetRow[]>;
  /** A saved item, or else its latest copy in the archive. */
  get(id: string, type: string): Promise<object | undefined>;
  searchEmails(search: EmailSearch): Promise<object[]>;
  searchEvents(search: EventSearch): Promise<object[]>;
  /** Queued changes waiting for review, those that failed, and the latest of the others. */
  approvals(): Promise<{ pending: object[]; failed: object[]; recent: object[] }>;
}

export interface DataDependencies {
  data(): DataStore;
  /** The configured tag colors. */
  colors(): Promise<object>;
  /** Every configured mailbox, with its group, scopes and how its last pull went. */
  status(): Promise<{ name: string; group?: string | undefined; scopes?: string[] }[]>;
}

export interface DataRequest {
  method: string;
  /** The part of the URL after "data/". */
  path: string;
  query: URLSearchParams;
  body: unknown;
}

const notFound = () => new IntegrationError("Not found.", 404);

function whole(value: unknown, field: string, minimum: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > 1_000_000) {
    throw invalid(`"${field}" must be a whole number, ${minimum} or more`);
  }
  return value;
}

/** The conditions are those of the agents' structured input (spec/agent-input.schema.json). */
function parseSearch(task: "triage" | "spam", body: unknown) {
  const { offset, limit, ...filter } = (body ?? {}) as Record<string, unknown>;
  return { filter: parseTriage({ task, filter }).filter, offset, limit };
}

function spamStore({ data }: DataDependencies) {
  const { spam } = data();
  if (!spam) throw new IntegrationError("Spam is not set up. Run deploy.ps1.", 501);
  return spam;
}

function taskStore({ data }: DataDependencies) {
  const { tasks } = data();
  if (!tasks) throw new IntegrationError("Tasks are not set up. Run deploy.ps1.", 501);
  return tasks;
}

const page = (items: object[], { offset, limit }: { offset: number; limit: number }) =>
  ({ items, next: items.length === limit ? offset + limit : null });

/** How many times each name appears, ignoring case, in name order. */
function counted(names: string[]) {
  const all = names.map((name) => name.toLowerCase());
  return mergeTags(names).sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, count: all.filter((each) => each === name.toLowerCase()).length }));
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const tagged = (tag: string | undefined) => (row: FacetRow) => !tag || Boolean(row.tags?.some((each) => same(each, tag)));
const isDrawer = (folder: string) => folder.split("/").at(-1)!.toLowerCase() === "drawer";
const triaged = (row: FacetRow, label: string) => Boolean(row.categories?.some((each) => same(each, label)));
const inCategory = (row: FacetRow, category: string) => category === NO_CATEGORY
  ? row.type !== "calendar" && !TRIAGE_LABELS.some((label) => triaged(row, label)) : triaged(row, category);

/** Each count is of what choosing that entry would show, with the list's other filters. */
export function itemFacets({ type, folder, categories, tag, noDrawer }: Filter, rows: FacetRow[]) {
  const email = type !== "calendar";
  // Events have no folder or category, so they count only towards tags.
  const isEmail = (row: FacetRow) => row.type !== "calendar";
  const folderOf = (row: FacetRow) => row.folder ?? "Inbox";
  const inFolder = (row: FacetRow) => folder ? isEmail(row) && same(folderOf(row), folder)
    : !noDrawer || !isDrawer(folderOf(row));
  const chosen = (row: FacetRow) => !categories || categories.some((category) => inCategory(row, category));
  const emails = rows.filter(isEmail);
  const others = emails.filter((row) => inFolder(row) && tagged(tag)(row));
  return {
    folders: email ? counted(emails.filter((row) => chosen(row) && tagged(tag)(row)).map(folderOf)) : [],
    categories: email ? [...TRIAGE_LABELS, NO_CATEGORY]
      .map((name) => ({ name, count: others.filter((row) => inCategory(row, name)).length })) : [],
    tags: counted(rows.filter((row) => inFolder(row) && chosen(row)).flatMap((row) => mergeTags(row.tags))),
  };
}

export function spamFacets({ label, tag }: SpamFilter, rows: FacetRow[]) {
  const labelled = (row: FacetRow, name: string) => (row.label ?? "none") === name;
  return {
    labels: ["Spam", "Normal", "none"]
      .map((name) => ({ name, count: rows.filter((row) => labelled(row, name) && tagged(tag)(row)).length })),
    tags: counted(rows.filter((row) => !label || labelled(row, label)).flatMap((row) => mergeTags(row.tags))),
  };
}

/** A list's filter, with the "group" asked for as the names of its mailboxes. */
async function grouped<T extends object>(filter: T, query: URLSearchParams, { status }: DataDependencies) {
  const asked = query.get("group");
  if (!asked) return filter;
  const group = parseGroup(asked);
  const mailboxes = (await status()).filter((mailbox) => mailbox.group === group).map(({ name }) => name);
  return { ...filter, mailboxes };
}

async function search({ path, body }: DataRequest, dependencies: DataDependencies): Promise<object> {
  if (path === "emails/search") {
    const { filter, offset, limit } = parseSearch("triage", body);
    const from = whole(offset, "offset", 0);
    const most = whole(limit, "limit", 1) ?? (from ? 1_000_000 : undefined);
    const items = await dependencies.data().searchEmails(
      { ...filter, ...(from !== undefined && { offset: from }), ...(most !== undefined && { limit: most }) });
    return { items };
  }
  if (path === "spam/search") {
    const { filter, offset, limit } = parseSearch("spam", body);
    if (offset !== undefined || limit !== undefined) throw invalid("spam searches return every match");
    return { items: await spamStore(dependencies).search(filter) };
  }
  throw notFound();
}

export async function readData(request: DataRequest, dependencies: DataDependencies): Promise<object> {
  const { method, path, query } = request;
  // Searches by many IDs do not fit in a URL, so they are posted.
  if (method === "POST") return search(request, dependencies);
  const item = /^items\/(email|calendar)\/([0-9a-f]{64})$/.exec(path);
  if (item) return await dependencies.data().get(item[2]!, item[1]!) ?? Promise.reject(notFound());
  const spam = /^spam\/([0-9a-f]{64})$/.exec(path);
  if (spam) return await spamStore(dependencies).get(spam[1]!) ?? Promise.reject(notFound());

  const task = /^tasks\/([0-9a-f]{64})$/.exec(path);
  if (task) return await taskStore(dependencies).get(task[1]!) ?? Promise.reject(notFound());

  switch (path) {
    case "colors":
      return dependencies.colors();
    case "status":
      return dependencies.status();
    case "mailboxes": {
      const [saved, configured] = await Promise.all([dependencies.data().mailboxes(), dependencies.status()]);
      return (saved as { name: string }[]).map((mailbox) => {
        const { group, scopes } = configured.find(({ name }) => name === mailbox.name) ?? {};
        return { ...mailbox, ...(group && { group }), ...(scopes && { scopes }) };
      });
    }
    case "approvals":
      return dependencies.data().approvals();
    case "summary": {
      const range = parseRange(query);
      if (!range) throw new IntegrationError("Choose a date range.", 400);
      return dependencies.data().summary(range, TRIAGE_LABELS);
    }
    case "items": {
      const filter = await grouped(parseFilter(query), query, dependencies);
      return page(await dependencies.data().list(filter), filter);
    }
    case "facets/items": {
      const filter = await grouped(parseFilter(query), query, dependencies);
      return itemFacets(filter, await dependencies.data().facets(filter));
    }
    case "facets/tasks": {
      const filter = await grouped(parseTaskFilter(query), query, dependencies);
      const rows = await taskStore(dependencies).facets(filter);
      return { tags: counted(rows.flatMap((row) => mergeTags(row.tags))) };
    }
    case "facets/spam": {
      const filter = await grouped(parseSpamFilter(query), query, dependencies);
      return spamFacets(filter, await spamStore(dependencies).facets(filter));
    }
    case "events":
      return { items: await dependencies.data().searchEvents(parseEventSearch(query)) };
    case "tasks": {
      const filter = await grouped(parseTaskFilter(query), query, dependencies);
      return page(await taskStore(dependencies).list(filter), filter);
    }
    case "spam": {
      const filter = await grouped(parseSpamFilter(query), query, dependencies);
      return page(await spamStore(dependencies).list(filter), filter);
    }
    default:
      throw notFound();
  }
}
