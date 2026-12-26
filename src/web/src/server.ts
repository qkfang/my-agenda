import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { cosmosStore } from "./store.js";
import type { Filter, Store } from "./store.js";

const PAGE_SIZE = 50;
const FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export interface Options {
  /** True on App Service, where App Service authentication signs users in. */
  hosted: boolean;
  /** Entra object ID of the only user who may read the data. */
  allowedUserId?: string | undefined;
}

function allowed(request: IncomingMessage, { hosted, allowedUserId }: Options): boolean {
  // App Service authentication sets this header and removes any sent by the caller.
  if (hosted) return Boolean(allowedUserId) && request.headers["x-ms-client-principal-id"] === allowedUserId;
  // Locally the server has no sign-in, so refuse other host names (DNS rebinding).
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host ?? "");
}

function send(response: ServerResponse, status: number, body: string | Buffer, type: string) {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": type }).end(body);
}

function json(response: ServerResponse, status: number, value: unknown) {
  send(response, status, JSON.stringify(value), "application/json; charset=utf-8");
}

export function parseFilter(query: URLSearchParams, now = new Date()): Filter {
  const type = query.get("type");
  const mailbox = query.get("mailbox");
  const search = query.get("q")?.trim().slice(0, 100);
  const upcoming = query.get("upcoming") === "true";
  return {
    ...((type === "email" || type === "calendar") && { type }),
    ...(mailbox && { mailbox }),
    ...(search && { search }),
    ...(upcoming && { from: `${now.toISOString().slice(0, 19)}Z` }),
    order: query.get("order") === "oldest" ? "oldest" : "newest",
    offset: Math.max(0, Math.trunc(Number(query.get("offset")) || 0)),
    limit: PAGE_SIZE,
  };
}

async function handle(request: IncomingMessage, response: ServerResponse, store: Store, options: Options) {
  if (!allowed(request, options)) return json(response, 403, { error: "You are not allowed to see this data." });
  if (request.method !== "GET") return json(response, 405, { error: "Only GET is supported." });
  const url = new URL(request.url ?? "/", "http://localhost");

  const file = Object.hasOwn(FILES, url.pathname) ? FILES[url.pathname] : undefined;
  if (file) {
    return send(response, 200, await readFile(new URL(`../public/${file[0]}`, import.meta.url)), file[1]);
  }
  if (url.pathname === "/api/mailboxes") return json(response, 200, await store.mailboxes());
  if (url.pathname === "/api/items") {
    const filter = parseFilter(url.searchParams);
    const items = await store.list(filter);
    return json(response, 200, { items, next: items.length === filter.limit ? filter.offset + filter.limit : null });
  }
  const match = /^\/api\/items\/(email|calendar)\/([0-9a-f]{64})$/.exec(url.pathname);
  const item = match && await store.get(match[2]!, match[1]!);
  if (item) return json(response, 200, item);
  return json(response, 404, { error: "Not found." });
}

export function createWebServer(store: Store, options: Options): Server {
  return createServer((request, response) => {
    handle(request, response, store, options).catch((error: unknown) => {
      // Errors can quote mailbox content, so only their type is logged.
      console.error("Request failed:", error instanceof Error ? error.name : "Unknown");
      json(response, 500, { error: "The data could not be read." });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { COSMOS_ENDPOINT, COSMOS_DATABASE, COSMOS_CONTAINER, ALLOWED_USER_ID, WEBSITE_SITE_NAME, PORT } = process.env;
  if (!COSMOS_ENDPOINT || !COSMOS_DATABASE || !COSMOS_CONTAINER) {
    throw new Error("Set COSMOS_ENDPOINT, COSMOS_DATABASE and COSMOS_CONTAINER.");
  }
  const hosted = Boolean(WEBSITE_SITE_NAME);
  const server = createWebServer(cosmosStore(COSMOS_ENDPOINT, COSMOS_DATABASE, COSMOS_CONTAINER),
    { hosted, allowedUserId: ALLOWED_USER_ID });
  server.listen(Number(PORT ?? 8080), hosted ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`Listening on port ${PORT ?? 8080}.`);
  });
}
