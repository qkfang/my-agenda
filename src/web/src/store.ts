import { CosmosClient } from "@azure/cosmos";
import type { SqlParameter } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";

export interface Filter {
  type?: "email" | "calendar";
  mailbox?: string;
  search?: string;
  /** Only emails with at least one of these categories, ignoring case. */
  categories?: string[];
  /** Only items at or after this UTC time. */
  from?: string;
  order: "newest" | "oldest";
  offset: number;
  limit: number;
}

export interface Store {
  mailboxes(): Promise<object[]>;
  list(filter: Filter): Promise<object[]>;
  get(id: string, type: string): Promise<object | undefined>;
  /** Queued changes waiting for review, those that failed, and the latest of the others. */
  approvals(): Promise<{ pending: object[]; failed: object[]; recent: object[] }>;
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
  if (filter.categories) {
    const any = filter.categories.map((value, index) => {
      parameters.push({ name: `@category${index}`, value });
      return `STRINGEQUALS(label, @category${index}, true)`;
    });
    where.push(`EXISTS(SELECT VALUE label FROM label IN c.data.categories WHERE ${any.join(" OR ")})`);
  }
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

export function cosmosStore(
  endpoint: string, database: string, name: string, actionsName: string, archiveName?: string,
): Store {
  const db = new CosmosClient({ endpoint, aadCredentials: new DefaultAzureCredential() }).database(database);
  const container = db.container(name);
  const all = async (spec: string | ReturnType<typeof listQuery>, from = container): Promise<object[]> =>
    (await from.items.query<object>(spec).fetchAll()).resources;
  return {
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
