import { CosmosClient } from "@azure/cosmos";
import type { Container, OperationInput, SqlQuerySpec } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";
import { SecretClient } from "@azure/keyvault-secrets";
import { BlobServiceClient } from "@azure/storage-blob";
import type { AccountStore, SavedAccount } from "./accounts.js";
import type { Chat, ChatMessage, ChatStore, ChatSummary } from "./assistant.js";
import type { Colors, ColorStore } from "./colors.js";
import type { DataStore } from "./data.js";
import {
  emailSearchQuery, eventSearchQuery, facetQuery, listQuery, spamFacetQuery, spamQuery, spamSearchQuery,
  summaryQueries, taskFacetQuery, taskQuery,
} from "./queries.js";
import type { AgendaItem, AgendaStore, ItemStore } from "./items.js";
import type { MailboxStatus, StatusStore } from "./mailboxes.js";
import type { ActionStore, QueuedAction } from "./queue.js";
import type { TaskStore } from "./tasks.js";

export interface TextFile {
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
}

let service: BlobServiceClient | undefined;

function blobService(): BlobServiceClient {
  if (service) return service;
  const connection = process.env.AzureWebJobsStorage;
  const account = process.env.AzureWebJobsStorage__accountName;
  if (connection) {
    service = BlobServiceClient.fromConnectionString(connection);
  } else if (account) {
    service = new BlobServiceClient(`https://${account}.blob.core.windows.net`, new DefaultAzureCredential());
  } else {
    throw new Error("Set AzureWebJobsStorage__accountName or AzureWebJobsStorage.");
  }
  return service;
}

const isNotFound = (error: unknown) => error instanceof Error && "statusCode" in error && error.statusCode === 404;

function blobFile(containerName: string, blobName: string): TextFile {
  return {
    async read() {
      try {
        const blob = blobService().getContainerClient(containerName).getBlockBlobClient(blobName);
        return (await blob.downloadToBuffer()).toString("utf8");
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },
    async write(text) {
      const container = blobService().getContainerClient(containerName);
      await container.createIfNotExists();
      await container.getBlockBlobClient(blobName).upload(text, Buffer.byteLength(text), {
        blobHTTPHeaders: { blobContentType: "application/json" },
      });
    },
  };
}

let vault: SecretClient | undefined;

function secretFile(url: string, name: string): TextFile {
  const client = () => (vault ??= new SecretClient(url, new DefaultAzureCredential()));
  return {
    async read() {
      try {
        return (await client().getSecret(name)).value;
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },
    async write(text) {
      await client().setSecret(name, text, { contentType: "application/json" });
    },
  };
}

let cosmos: CosmosClient | undefined;

function cosmosContainer(endpoint: string, database: string, name: string): Container {
  cosmos ??= new CosmosClient({ endpoint, aadCredentials: new DefaultAzureCredential() });
  return cosmos.database(database).container(name);
}

/** Returns undefined when the config container is not configured. */
export function accountStore(): AccountStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CONFIG_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  const config = cosmosContainer(endpoint, database, name);
  const item = ({ name: id, ...account }: SavedAccount) =>
    ({ id, type: "account", addedAt: new Date().toISOString(), ...account });
  return {
    async list() {
      // "group" is a keyword, so it is named in brackets.
      const query = 'SELECT c.id AS name, c.provider, c.clientId, c.address, c["group"], c.scopes, c.addedAt ' +
        "FROM c WHERE c.type = 'account'";
      return (await config.items.query<SavedAccount>(query).fetchAll()).resources;
    },
    async create(account) {
      try {
        await config.items.create(item(account));
        return true;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 409) return false;
        throw error;
      }
    },
    async save(account) {
      await config.items.upsert(item(account));
    },
  };
}

/** Returns undefined when the config container is not configured. */
export function statusStore(): StatusStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CONFIG_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  const config = cosmosContainer(endpoint, database, name);
  return {
    async read(id) {
      return (await config.item(id, "mailbox").read<MailboxStatus>()).resource;
    },
    async list() {
      const query = "SELECT * FROM c WHERE c.type = 'mailbox'";
      return (await config.items.query<MailboxStatus>(query).fetchAll()).resources;
    },
    async save(status) {
      await config.items.upsert(status);
    },
  };
}

/** Returns undefined when the config container is not configured. */
export function colorStore(): ColorStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CONFIG_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  const config = cosmosContainer(endpoint, database, name);
  return {
    async read() {
      return (await config.item("colors", "settings").read<Colors & { id: string }>()).resource;
    },
    async create(colors) {
      try {
        await config.items.create({ id: "colors", type: "settings", ...colors });
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === 409)) throw error;
      }
    },
    async save(colors) {
      await config.items.upsert({ id: "colors", type: "settings", ...colors });
    },
  };
}

/** Reads and writes saved items in one container, partitioned by their type. Those removed go to the archive. */
export function containerStore(items: Container, archive?: Container): ItemStore {
  return {
    async read(id, type) {
      return (await items.item(id, type).read<AgendaItem>()).resource;
    },
    async create(item) {
      try {
        await items.items.create(item);
        return true;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 409) return false;
        throw error;
      }
    },
    async replace(item, ifMatch) {
      try {
        await items.item(item.id, item.type).replace(item,
          ifMatch ? { accessCondition: { type: "IfMatch", condition: ifMatch } } : undefined);
        return true;
      } catch (error) {
        if (ifMatch && error instanceof Error && "code" in error && error.code === 412) return false;
        throw error;
      }
    },
    ...(archive && {
      async archive(item: AgendaItem, deletedAt: string) {
        // Each removal has its own record, so restoring an item and deleting it again overwrites nothing.
        // An email can leave both containers at once, so the record also names the one it was in.
        await archive.items.upsert({
          ...item, id: `${item.id}-${deletedAt}-${items.id}`, itemId: item.id, archivedFrom: items.id, deletedAt,
        });
        // Removed only once the copy is saved.
        try {
          await items.item(item.id, item.type).delete();
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === 404)) throw error;
        }
      },
    }),
  };
}

function archiveContainer(endpoint: string, database: string): Container | undefined {
  const name = process.env.COSMOS_ARCHIVE_CONTAINER;
  return name ? cosmosContainer(endpoint, database, name) : undefined;
}

/** Where pulled spam is kept, apart from the agenda. Returns undefined when it is not configured. */
export function spamStore(): ItemStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_SPAM_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  return containerStore(cosmosContainer(endpoint, database, name), archiveContainer(endpoint, database));
}

/** Returns undefined when the tasks or archive container is not configured. */
export function taskStore(): TaskStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_TASKS_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  const archive = archiveContainer(endpoint, database);
  if (!archive) return undefined;
  const tasks = cosmosContainer(endpoint, database, name);
  const store = containerStore(tasks, archive);
  return {
    ...store,
    archive: store.archive!,
    async ofMailbox(mailbox) {
      const query = {
        query: "SELECT * FROM c WHERE c.type = 'task' AND c.mailbox.name = @mailbox",
        parameters: [{ name: "@mailbox", value: mailbox }],
      };
      return (await tasks.items.query<AgendaItem>(query, { partitionKey: "task" }).fetchAll()).resources;
    },
  };
}

/** Returns undefined when Cosmos DB is not configured, as when running locally. */
export function itemStore(): AgendaStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CONTAINER: name } = process.env;
  if (!endpoint) return undefined;
  if (!database || !name) throw new Error("Set COSMOS_DATABASE and COSMOS_CONTAINER.");
  const items = cosmosContainer(endpoint, database, name);
  return {
    ...containerStore(items, archiveContainer(endpoint, database)),
    async events(mailbox, endingAfter) {
      const query = {
        query: "SELECT * FROM c WHERE c.type = 'calendar' AND c.mailbox.name = @mailbox AND c.data[\"end\"] > @after",
        parameters: [{ name: "@mailbox", value: mailbox }, { name: "@after", value: endingAfter }],
      };
      return (await items.items.query<AgendaItem>(query, { partitionKey: "calendar" }).fetchAll()).resources;
    },
  };
}

/** The queries behind the data APIs. Returns undefined when Cosmos DB is not configured. */
export function dataStore(): DataStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CONTAINER: name,
    COSMOS_ACTIONS_CONTAINER: actionsName, COSMOS_ARCHIVE_CONTAINER: archiveName,
    COSMOS_SPAM_CONTAINER: spamName, COSMOS_TASKS_CONTAINER: tasksName } = process.env;
  if (!endpoint || !database || !name || !actionsName) return undefined;
  const open = (container: string) => cosmosContainer(endpoint, database, container);
  const items = open(name);
  const all = async <T = object>(spec: string | SqlQuerySpec, from = items): Promise<T[]> =>
    (await from.items.query<T>(spec).fetchAll()).resources;
  const spam = spamName ? open(spamName) : undefined;
  const tasks = tasksName ? open(tasksName) : undefined;
  return {
    ...(tasks && {
      tasks: {
        list: (filter) => all(taskQuery(filter), tasks),
        facets: (filter) => all(taskFacetQuery(filter), tasks),
        get: async (id) => (await tasks.item(id, "task").read()).resource,
      },
    }),
    ...(spam && {
      spam: {
        list: (filter) => all(spamQuery(filter), spam),
        facets: (filter) => all(spamFacetQuery(filter), spam),
        get: async (id) => (await spam.item(id, "email").read()).resource,
        search: (filter) => all(spamSearchQuery(filter), spam),
      },
    }),
    async summary(range, labels) {
      const queries = summaryQueries(range, labels);
      const counted = Object.entries(queries.totals);
      const [emails, events, totals] = await Promise.all([
        all(queries.emails),
        all(queries.events),
        Promise.all(counted.map(async ([label, spec]) => [label, (await all<number>(spec))[0] ?? 0] as const)),
      ]);
      return { emails, events, totals: Object.fromEntries(totals) };
    },
    mailboxes: () => all("SELECT DISTINCT VALUE c.mailbox FROM c"),
    list: (filter) => all(listQuery(filter)),
    facets: (filter) => all(facetQuery(filter)),
    searchEmails: (search) => all(emailSearchQuery(search)),
    searchEvents: (search) => all(eventSearchQuery(search)),
    async get(id, type) {
      const saved = (await items.item(id, type).read()).resource;
      if (saved || !archiveName) return saved;
      // A deleted item is in the archive, once for each time it was deleted.
      const query = {
        query: "SELECT TOP 1 * FROM c WHERE c.itemId = @id ORDER BY c.deletedAt DESC",
        parameters: [{ name: "@id", value: id }],
      };
      return (await open(archiveName).items.query<object>(query, { partitionKey: type }).fetchAll()).resources[0];
    },
    async approvals() {
      const actions = open(actionsName);
      const [pending, failed, recent] = await Promise.all([
        all("SELECT * FROM c WHERE c.status = 'pending' ORDER BY c.createdAt", actions),
        all("SELECT TOP 50 * FROM c WHERE c.status = 'failed' ORDER BY c.updatedAt DESC", actions),
        all("SELECT TOP 20 * FROM c WHERE c.status NOT IN ('pending', 'failed', 'cleared') ORDER BY c.updatedAt DESC",
          actions),
      ]);
      return { pending, failed, recent };
    },
  };
}

/** Returns undefined when the actions container is not configured. */
export function actionStore(): ActionStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_ACTIONS_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  const actions = cosmosContainer(endpoint, database, name);
  return {
    async create(action) {
      return (await actions.items.create(action)).resource as QueuedAction;
    },
    async read(id) {
      return (await actions.item(id, id).read<QueuedAction>()).resource;
    },
    async replace(action) {
      try {
        const accessCondition = { type: "IfMatch", condition: action._etag! };
        return (await actions.item(action.id, action.id).replace(action, { accessCondition })).resource as QueuedAction;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 412) return undefined;
        throw error;
      }
    },
    async list(status) {
      const query = {
        query: "SELECT * FROM c WHERE c.status = @status ORDER BY c.createdAt",
        parameters: [{ name: "@status", value: status }],
      };
      return (await actions.items.query<QueuedAction>(query).fetchAll()).resources;
    },
    async proposals(requestedBy, since, until) {
      const query = {
        query: "SELECT * FROM c WHERE c.requestedBy = @by AND c.createdAt >= @since AND c.createdAt <= @until " +
          "ORDER BY c.createdAt",
        parameters: [{ name: "@by", value: requestedBy }, { name: "@since", value: since },
          { name: "@until", value: until }],
      };
      return (await actions.items.query<QueuedAction>(query).fetchAll()).resources;
    },
  };
}

/**
 * The assistant's saved conversations. Each message is an item of its own, so a chat can grow without
 * limit. They share a partition with their chat, so a turn is saved whole or not at all.
 */
export function chatStoreIn(chats: Container): ChatStore {
  // Messages are only ever added, so those not yet saved are the ones after the first "saved".
  const added = ({ id, messages, saved = 0 }: Chat) => messages.slice(saved).map((message, index) => ({
    operationType: "Create" as const,
    resourceBody: { ...message, id: `${id}:${saved + index}`, type: "chat", chatId: id, position: saved + index },
  }));
  const header = ({ messages, _etag, ...chat }: Chat) => ({ ...chat, saved: messages.length });

  async function save(operations: OperationInput[]) {
    const { result = [] } = await chats.items.batch(operations, "chat");
    // The others report 424 when one of them stops the batch.
    const failed = result.find(({ statusCode }) => statusCode >= 400 && statusCode !== 424);
    if (!failed) return true;
    if (failed.statusCode === 409 || failed.statusCode === 412) return false;
    throw new Error(`The chat could not be saved (${failed.statusCode}).`);
  }

  return {
    async list() {
      const query = "SELECT c.id, c.title, c.updatedAt FROM c WHERE c.type = 'chat' AND IS_DEFINED(c.title) " +
        "ORDER BY c.updatedAt DESC";
      return (await chats.items.query<ChatSummary>(query, { partitionKey: "chat" }).fetchAll()).resources;
    },
    async read(id) {
      const chat = (await chats.item(id, "chat").read<Chat>()).resource;
      if (!chat) return undefined;
      const query = {
        query: "SELECT * FROM c WHERE c.type = 'chat' AND c.chatId = @id ORDER BY c.position",
        parameters: [{ name: "@id", value: id }],
      };
      const { resources } = await chats.items.query<ChatMessage>(query, { partitionKey: "chat" }).fetchAll();
      // One added since the chat was read is left for the next read.
      const messages = resources.slice(0, chat.saved).map(({ role, text, at, failed, actionIds }) =>
        ({ role, text, at, ...(failed && { failed }), ...(actionIds && { actionIds }) }));
      return { ...chat, messages };
    },
    async create(chat) {
      const created = await save([{ operationType: "Create", resourceBody: header(chat) }, ...added(chat)]);
      if (!created) throw new Error("The chat already exists.");
    },
    replace: (chat) => save([
      { operationType: "Replace", id: chat.id, ifMatch: chat._etag!, resourceBody: header(chat) },
      ...added(chat),
    ]),
  };
}

/** Returns undefined when the chats container is not configured. */
export function chatStore(): ChatStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CHATS_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  return chatStoreIn(cosmosContainer(endpoint, database, name));
}

/** A Key Vault secret, or a blob where no vault is set, as with Azurite. */
function privateFile(secretName: string, blobName: string): TextFile {
  const url = process.env.MAIL_KEY_VAULT_URL;
  return url ? secretFile(url, secretName) : blobFile("mail-auth", blobName);
}

/**
 * Key Vault does not allow "_" in a name, so a mailbox with one has its own prefix, with "_" written as
 * "--" and "-" as "-0". No two mailboxes share a secret.
 */
const signInSecret = (account: string) => account.includes("_")
  ? `mailbox-auth-${account.replace(/[-_]/g, (character) => character === "_" ? "--" : "-0")}`
  : `mail-auth-${account}`;

/** A mailbox's sign-in. */
export const tokenFile = (account: string) => privateFile(signInSecret(account), `${account}.json`);

/** The Google OAuth client for sign-ins made in the web app. A mailbox name cannot take its blob name. */
export const googleClientFile = () => privateFile("google-web-client", "_google-web-client.json");

/** The bot that sends and receives messages, saved by script/register-telegram.ps1. */
export const telegramFile = () => privateFile("telegram", "_telegram.json");

/** The ID of the assistant chat that Telegram is in. */
export const telegramChatFile = () => blobFile("telegram", "current-chat");


export const snapshotFile = (account: string) => blobFile("mail-snapshots", `${account}.json`);
