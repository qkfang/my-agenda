import { DefaultAzureCredential } from "@azure/identity";
import { BlobServiceClient } from "@azure/storage-blob";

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

function blobFile(containerName: string, blobName: string): TextFile {
  return {
    async read() {
      try {
        const blob = blobService().getContainerClient(containerName).getBlockBlobClient(blobName);
        return (await blob.downloadToBuffer()).toString("utf8");
      } catch (error) {
        if (error instanceof Error && "statusCode" in error && error.statusCode === 404) return undefined;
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

export const tokenFile = blobFile("hotmail-auth", "token-cache.json");
export const snapshotFile = blobFile("hotmail-snapshots", "latest.json");
