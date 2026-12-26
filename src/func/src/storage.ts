import { CosmosClient } from "@azure/cosmos";
import type { Container } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";
import { SecretClient } from "@azure/keyvault-secrets";
import { BlobServiceClient } from "@azure/storage-blob";
import type { AccountStore, AddedAccount } from "./accounts.js";
import type { Colors, ColorStore } from "./colors.js";
import type { AgendaItem, ItemStore, SpamStore } from "./items.js";
import type { MailboxStatus, StatusStore } from "./mailboxes.js";
import type { ActionStore, QueuedAction } from "./queue.js";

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
  return {
    async list() {
      const query = "SELECT c.id AS name, c.provider, c.clientId, c.address FROM c WHERE c.type = 'account'";
      return (await config.items.query<AddedAccount>(query).fetchAll()).resources;
    },
    async create({ name: id, ...account }) {
      try {
        await config.items.create({ id, type: "account", ...account, addedAt: new Date().toISOString() });
        return true;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 409) return false;
        throw error;
      }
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

/** Reads and writes saved items in one container, partitioned by their type. */
function containerStore(items: Container): ItemStore {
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
    async replace(item) {
      await items.item(item.id, item.type).replace(item);
    },
  };
}

/** Where pulled spam is kept, apart from the agenda. Returns undefined when it is not configured. */
export function spamStore(): SpamStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_SPAM_CONTAINER: name } = process.env;
  if (!endpoint || !database || !name) return undefined;
  const spam = cosmosContainer(endpoint, database, name);
  return {
    ...containerStore(spam),
    async remove(id, type) {
      try {
        await spam.item(id, type).delete();
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === 404)) throw error;
      }
    },
  };
}

/** Returns undefined when Cosmos DB is not configured, as when running locally. */
export function itemStore(): ItemStore | undefined {
  const { COSMOS_ENDPOINT: endpoint, COSMOS_DATABASE: database, COSMOS_CONTAINER: name } = process.env;
  if (!endpoint) return undefined;
  if (!database || !name) throw new Error("Set COSMOS_DATABASE and COSMOS_CONTAINER.");
  const items = cosmosContainer(endpoint, database, name);
  const archiveName = process.env.COSMOS_ARCHIVE_CONTAINER;
  const archive = archiveName ? cosmosContainer(endpoint, database, archiveName) : undefined;
  return {
    ...containerStore(items),
    ...(archive && {
      async archive(item: AgendaItem, deletedAt: string) {
        // Each deletion has its own record, so restoring an item and deleting it again overwrites nothing.
        await archive.items.upsert({ ...item, id: `${item.id}-${deletedAt}`, itemId: item.id, deletedAt });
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
  };
}

/** A mailbox's sign-in: a Key Vault secret, or a blob where no vault is set, as with Azurite. */
export function tokenFile(account: string): TextFile {
  const url = process.env.MAIL_KEY_VAULT_URL;
  return url ? secretFile(url, `mail-auth-${account}`) : blobFile("mail-auth", `${account}.json`);
}


export const snapshotFile = (account: string) => blobFile("mail-snapshots", `${account}.json`);
