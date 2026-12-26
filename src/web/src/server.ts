import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { cosmosStore } from "./store.js";
import type { Filter, Range, SpamFilter, Store } from "./store.js";

const PAGE_SIZE = 50;
// The labels that email triage adds.
const CATEGORIES = ["Action", "Info", "Clean"];
const FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/calendar.js": ["calendar.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
// All that is served when no one is signed in.
const LOGIN_FILES: typeof FILES = {
  "/": ["login.html", "text/html; charset=utf-8"],
  "/style.css": FILES["/style.css"]!,
};
const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
// An email's HTML is untrusted: it may only style itself and show images, and never runs scripts.
const EMAIL_CSP = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'self'; sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox";
// Put ahead of the email's own HTML. The first tag tells the page there is an email to show.
const EMAIL_HEAD = '<!doctype html><meta name="rich-email"><meta charset="utf-8"><style>' +
  "html,body{height:auto!important}body{margin:12px;font:15px/1.45 system-ui,sans-serif;overflow-wrap:break-word}" +
  "img:not([width]):not([height]){max-width:100%;height:auto}</style>";

export interface Options {
  /** True on App Service, where App Service authentication signs users in. */
  hosted: boolean;
  /** Entra object ID of the only user who may read and change the data. */
  allowedUserId?: string | undefined;
  /** The Function App, which makes all changes to mailboxes. Without it, the data is read-only. */
  functionApp?: { url: string; key: string; fetch?: typeof fetch } | undefined;
}

const MAX_REQUEST = 10_000;
// An agent run can name any number of emails, at 67 bytes an ID.
const MAX_AGENT_REQUEST = 1_000_000;

// The sign-in is a cookie, so refuse requests that another website could make the browser send.
function sameOrigin(request: IncomingMessage): boolean {
  const { origin, host } = request.headers;
  const site = request.headers["sec-fetch-site"];
  return Boolean(request.headers["content-type"]?.startsWith("application/json")) &&
    (site === undefined || site === "same-origin") &&
    URL.canParse(origin ?? "") && new URL(origin!).host === host;
}

async function readBody(request: IncomingMessage, max: number): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= max) chunks.push(chunk);
  }
  return size <= max ? Buffer.concat(chunks).toString("utf8") : undefined;
}

async function callFunction(
  functionApp: NonNullable<Options["functionApp"]>, path: string, body?: string,
): Promise<Response> {
  return (functionApp.fetch ?? fetch)(`${functionApp.url}/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-functions-key": functionApp.key, ...(body !== undefined && { "Content-Type": "application/json" }) },
    ...(body !== undefined && { body }),
    redirect: "error",
    signal: AbortSignal.timeout(200_000),
  });
}

async function forward(response: ServerResponse, { functionApp }: Options, path: string, body?: string) {
  if (!functionApp) return json(response, 501, { error: "Changes are not set up for this server." });
  const reply = await callFunction(functionApp, path, body);
  const text = await reply.text();
  // A rejected function key is this server's problem, not the signed-in user's.
  if (reply.status === 401 || !text) return json(response, 502, { error: "The Function App could not be reached." });
  send(response, reply.status, text, "application/json; charset=utf-8");
}

/** The email's HTML as its own page, for a frame. An empty page means only the saved text can be shown. */
async function emailPage(response: ServerResponse, { functionApp }: Options, item: object) {
  const { mailbox, sourceId } = item as { mailbox?: { name: string }; sourceId?: string };
  let page = "";
  if (functionApp && mailbox && sourceId) {
    try {
      const query = new URLSearchParams({ account: mailbox.name, id: sourceId });
      const reply = await callFunction(functionApp, `body?${query}`);
      const { html } = (reply.ok ? await reply.json() : {}) as { html?: string };
      if (html) page = EMAIL_HEAD + html;
    } catch (error) {
      console.error("Email HTML failed:", error instanceof Error ? error.name : "Unknown");
    }
  }
  response.writeHead(200,
    { ...SECURITY_HEADERS, "Content-Security-Policy": EMAIL_CSP, "Content-Type": "text/html; charset=utf-8" }).end(page);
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

async function sendFile(response: ServerResponse, [file, type]: [string, string]) {
  send(response, 200, await readFile(new URL(`../public/${file}`, import.meta.url)), type);
}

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
  const categories = CATEGORIES.filter((name) => query.getAll("category").includes(name));
  const noDrawer = query.get("noDrawer") === "true";
  return {
    ...((type === "email" || type === "calendar") && { type }),
    ...(mailbox && { mailbox }),
    ...(search && { search }),
    ...(categories.length > 0 && { categories }),
    ...(noDrawer && { noDrawer }),
    ...(upcoming && { from: `${now.toISOString().slice(0, 19)}Z` }),
    ...(range && { range }),
    // The calendar always reads forward in time, so the furthest events come last.
    order: type === "calendar" || query.get("order") === "oldest" ? "oldest" : "newest",
    offset: Math.max(0, Math.trunc(Number(query.get("offset")) || 0)),
    limit: PAGE_SIZE,
  };
}

export function parseSpamFilter(query: URLSearchParams): SpamFilter {
  const mailbox = query.get("mailbox");
  const label = query.get("label");
  return {
    ...(mailbox && { mailbox }),
    ...((label === "Spam" || label === "Normal" || label === "none") && { label }),
    offset: Math.max(0, Math.trunc(Number(query.get("offset")) || 0)),
    limit: PAGE_SIZE,
  };
}

async function handle(request: IncomingMessage, response: ServerResponse, store: Store, options: Options) {
  const url = new URL(request.url ?? "/", "http://localhost");
  // App Service lets visitors who are not signed in through, without this header.
  if (options.hosted && !request.headers["x-ms-client-principal-id"]) {
    const page = request.method === "GET" && Object.hasOwn(LOGIN_FILES, url.pathname) && LOGIN_FILES[url.pathname];
    return page ? sendFile(response, page) : json(response, 401, { error: "Sign in to continue." });
  }
  if (!allowed(request, options)) return json(response, 403, { error: "You are not allowed to see this data." });
  const posts = ["/api/actions", "/api/decisions", "/api/control/pull", "/api/control/triage",
    "/api/control/connect", "/api/control/connect/finish", "/api/control/colors", "/api/chat"];
  if (request.method === "POST" && posts.includes(url.pathname)) {
    if (!sameOrigin(request)) return json(response, 403, { error: "The request did not come from this site." });
    const body = await readBody(request, url.pathname === "/api/control/triage" ? MAX_AGENT_REQUEST : MAX_REQUEST);
    if (body === undefined) return json(response, 413, { error: "The request is too large." });
    if (url.pathname === "/api/actions") return forward(response, options, "actions", body);
    if (url.pathname === "/api/decisions") return forward(response, options, "decisions", body);
    if (url.pathname === "/api/control/triage") return forward(response, options, "triage", body);
    if (url.pathname === "/api/chat") return forward(response, options, "chat", body);
    if (url.pathname === "/api/control/colors") return forward(response, options, "colors", body);
    if (url.pathname.startsWith("/api/control/connect")) {
      return forward(response, options, url.pathname.slice("/api/control/".length), body);
    }
    const mailbox = url.searchParams.get("mailbox");
    // Without a name, the Function App would pull every mailbox in one long request.
    if (!mailbox) return json(response, 400, { error: "Choose a mailbox." });
    return forward(response, options, `pull?${new URLSearchParams({ account: mailbox })}`, body);
  }
  if (request.method !== "GET") return json(response, 405, { error: "That method is not supported." });
  if (url.pathname === "/api/options") {
    const account = new URLSearchParams({ account: url.searchParams.get("mailbox") ?? "" });
    return forward(response, options, `options?${account}`);
  }
  if (url.pathname === "/api/control/mailboxes") return forward(response, options, "mailboxes");
  if (url.pathname === "/api/chat" && !url.searchParams.has("id")) return forward(response, options, "chat");
  if (url.pathname === "/api/control/triage" || url.pathname === "/api/chat") {
    const id = url.searchParams.get("id") ?? "";
    // The ID becomes part of the Function App's path.
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) return json(response, 400, { error: "Choose an agent run." });
    if (url.pathname === "/api/chat") return forward(response, options, `chat/${id}`);
    // Only the spam agent knows its own runs.
    const task = url.searchParams.get("task") === "spam" ? "?task=spam" : "";
    return forward(response, options, `triage/${id}${task}`);
  }
  const spam = /^\/api\/spam(?:\/([0-9a-f]{64}))?$/.exec(url.pathname);
  if (spam) {
    if (!store.spam) return json(response, 501, { error: "Spam is not set up. Run deploy.ps1." });
    if (spam[1]) {
      const record = await store.spam.get(spam[1]);
      return record ? json(response, 200, record) : json(response, 404, { error: "Not found." });
    }
    const filter = parseSpamFilter(url.searchParams);
    const items = await store.spam.list(filter);
    return json(response, 200, { items, next: items.length === filter.limit ? filter.offset + filter.limit : null });
  }

  const file = Object.hasOwn(FILES, url.pathname) ? FILES[url.pathname] : undefined;
  if (file) return sendFile(response, file);
  if (url.pathname === "/api/colors") {
    const colors = await store.colors();
    // The Function App saves the default colors the first time, as this server can only read.
    return colors ? json(response, 200, colors) : forward(response, options, "colors");
  }
  if (url.pathname === "/api/mailboxes") return json(response, 200, await store.mailboxes());
  if (url.pathname === "/api/summary") {
    const range = parseRange(url.searchParams);
    if (!range) return json(response, 400, { error: "Choose a date range." });
    return json(response, 200, await store.summary(range, CATEGORIES));
  }
  if (url.pathname === "/api/approvals") return json(response, 200, await store.approvals());
  if (url.pathname === "/api/items") {
    const filter = parseFilter(url.searchParams);
    const items = await store.list(filter);
    return json(response, 200, { items, next: items.length === filter.limit ? filter.offset + filter.limit : null });
  }
  const match = /^\/api\/items\/(email|calendar)\/([0-9a-f]{64})(\/html)?$/.exec(url.pathname);
  const [, type, id, html] = match ?? [];
  const item = !(html && type !== "email") && id && await store.get(id, type!);
  if (item) return html ? emailPage(response, options, item) : json(response, 200, item);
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
  const { COSMOS_ENDPOINT, COSMOS_DATABASE, COSMOS_CONTAINER, COSMOS_ACTIONS_CONTAINER } = process.env;
  const { COSMOS_ARCHIVE_CONTAINER, COSMOS_SPAM_CONTAINER, COSMOS_CONFIG_CONTAINER } = process.env;
  const { ALLOWED_USER_ID, WEBSITE_SITE_NAME, PORT } = process.env;
  const { FUNCTION_URL: url, FUNCTION_KEY: key } = process.env;
  if (!COSMOS_ENDPOINT || !COSMOS_DATABASE || !COSMOS_CONTAINER || !COSMOS_ACTIONS_CONTAINER) {
    throw new Error("Set COSMOS_ENDPOINT, COSMOS_DATABASE, COSMOS_CONTAINER and COSMOS_ACTIONS_CONTAINER.");
  }
  const hosted = Boolean(WEBSITE_SITE_NAME);
  const store = cosmosStore(COSMOS_ENDPOINT, COSMOS_DATABASE, COSMOS_CONTAINER, COSMOS_ACTIONS_CONTAINER,
    COSMOS_ARCHIVE_CONTAINER, COSMOS_SPAM_CONTAINER, COSMOS_CONFIG_CONTAINER);
  const server = createWebServer(store,
    { hosted, allowedUserId: ALLOWED_USER_ID, functionApp: url && key ? { url, key } : undefined });
  server.listen(Number(PORT ?? 8080), hosted ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`Listening on port ${PORT ?? 8080}.`);
  });
}
