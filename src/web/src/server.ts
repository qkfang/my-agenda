import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

const FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/calendar.js": ["calendar.js", "text/javascript; charset=utf-8"],
  "/grid.js": ["grid.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"],
};
// All that is served when no one is signed in.
const LOGIN_FILES: typeof FILES = {
  "/": ["login.html", "text/html; charset=utf-8"],
  "/style.css": FILES["/style.css"]!,
  "/favicon.svg": FILES["/favicon.svg"]!,
};
// Read by the Function App's data APIs, which have the same paths under "data/".
const DATA =
  /^\/api\/((?:colors|mailboxes|summary|approvals|items|spam|tasks)|facets\/(?:items|spam|tasks)|items\/(?:email|calendar)\/[0-9a-f]{64}|(?:spam|tasks)\/[0-9a-f]{64})$/;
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
  /**
   * The Function App, which reads the database and makes all changes. With `readOnly`, only its data
   * APIs are called, as when the key is one that can do no more.
   */
  functionApp: { url: string; key: string; readOnly?: boolean; fetch?: typeof fetch };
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
  functionApp: Options["functionApp"], path: string, body?: string,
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
  if (functionApp.readOnly && !path.startsWith("data/")) {
    return json(response, 501, { error: "Changes are not set up for this server." });
  }
  const reply = await callFunction(functionApp, path, body);
  const text = await reply.text();
  // A rejected function key is this server's problem, not the signed-in user's.
  if (reply.status === 401 || !text) return json(response, 502, { error: "The Function App could not be reached." });
  send(response, reply.status, text, "application/json; charset=utf-8");
}

/** The email's HTML as its own page, for a frame. An empty page means only the saved text can be shown. */
async function emailPage(response: ServerResponse, { functionApp }: Options, id: string) {
  const saved = await callFunction(functionApp, `data/items/email/${id}`);
  if (saved.status === 404) return json(response, 404, { error: "Not found." });
  if (!saved.ok) return json(response, 502, { error: "The Function App could not be reached." });
  const { mailbox, sourceId } = await saved.json() as { mailbox?: { name: string }; sourceId?: string };
  let page = "";
  if (!functionApp.readOnly && mailbox && sourceId) {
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

/** When the signed-in user signed in: the issue time of the token App Service authentication was given. */
function signedInAt(request: IncomingMessage): string | undefined {
  try {
    const header = String(request.headers["x-ms-client-principal"] ?? "");
    const { claims } = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as
      { claims: { typ: string; val: string }[] };
    return new Date(Number(claims.find(({ typ }) => typ === "iat")?.val) * 1000).toISOString();
  } catch {
    return undefined;
  }
}

function send(response: ServerResponse, status: number, body: string | Buffer, type: string) {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": type }).end(body);
}

function json(response: ServerResponse, status: number, value: unknown) {
  send(response, status, JSON.stringify(value), "application/json; charset=utf-8");
}

const readPublic = (file: string) => readFile(new URL(`../public/${file}`, import.meta.url), "utf8");

async function sendFile(response: ServerResponse, [file, type]: [string, string]) {
  let content = await readPublic(file);
  // index.html names a file for each page, which is put in its place.
  for (const [marker, page] of content.matchAll(/<!-- include (pages\/[a-z-]+\.html) -->/g)) {
    const part = await readPublic(page!);
    content = content.replace(marker, () => part);
  }
  send(response, 200, content, type);
}

async function handle(request: IncomingMessage, response: ServerResponse, options: Options) {
  const url = new URL(request.url ?? "/", "http://localhost");
  // App Service lets visitors who are not signed in through, without this header.
  if (options.hosted && !request.headers["x-ms-client-principal-id"]) {
    const page = request.method === "GET" && Object.hasOwn(LOGIN_FILES, url.pathname) && LOGIN_FILES[url.pathname];
    return page ? sendFile(response, page) : json(response, 401, { error: "Sign in to continue." });
  }
  if (!allowed(request, options)) return json(response, 403, { error: "You are not allowed to see this data." });
  const posts = ["/api/actions", "/api/decisions", "/api/control/pull", "/api/control/triage",
    "/api/control/connect", "/api/control/connect/finish", "/api/control/colors", "/api/control/group",
    "/api/control/scopes", "/api/chat", "/api/tags", "/api/spam-labels"];
  if (request.method === "POST" && posts.includes(url.pathname)) {
    if (!sameOrigin(request)) return json(response, 403, { error: "The request did not come from this site." });
    const body = await readBody(request, url.pathname === "/api/control/triage" ? MAX_AGENT_REQUEST : MAX_REQUEST);
    if (body === undefined) return json(response, 413, { error: "The request is too large." });
    if (url.pathname === "/api/actions") return forward(response, options, "actions", body);
    if (url.pathname === "/api/decisions") return forward(response, options, "decisions", body);
    if (url.pathname === "/api/control/triage") return forward(response, options, "triage", body);
    if (url.pathname === "/api/chat") return forward(response, options, "chat", body);
    if (url.pathname === "/api/tags") return forward(response, options, "tags", body);
    if (url.pathname === "/api/spam-labels") return forward(response, options, "spam-labels", body);
    if (url.pathname === "/api/control/colors") return forward(response, options, "colors", body);
    if (url.pathname === "/api/control/group" || url.pathname === "/api/control/scopes") {
      return forward(response, options, "mailboxes", body);
    }
    if (url.pathname.startsWith("/api/control/connect")) {
      return forward(response, options, url.pathname.slice("/api/control/".length), body);
    }
    const mailbox = url.searchParams.get("mailbox");
    // Without a name, the Function App would pull every mailbox in one long request.
    if (!mailbox) return json(response, 400, { error: "Choose a mailbox." });
    return forward(response, options, `pull?${new URLSearchParams({ account: mailbox })}`, body);
  }
  if (request.method !== "GET") return json(response, 405, { error: "That method is not supported." });
  if (url.pathname === "/api/me") {
    return json(response, 200, { signedInAt: options.hosted ? signedInAt(request) : undefined });
  }
  if (url.pathname === "/api/options") {
    const account = new URLSearchParams({ account: url.searchParams.get("mailbox") ?? "" });
    if (url.searchParams.get("tasks") === "true") account.set("tasks", "true");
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
  const file = Object.hasOwn(FILES, url.pathname) ? FILES[url.pathname] : undefined;
  if (file) return sendFile(response, file);
  const data = DATA.exec(url.pathname);
  if (data) return forward(response, options, `data/${data[1]}${url.search}`);
  const [, emailId] = /^\/api\/items\/email\/([0-9a-f]{64})\/html$/.exec(url.pathname) ?? [];
  if (emailId) return emailPage(response, options, emailId);
  return json(response, 404, { error: "Not found." });
}

export function createWebServer(options: Options): Server {
  return createServer((request, response) => {
    handle(request, response, options).catch((error: unknown) => {
      // Errors can quote mailbox content, so only their type is logged.
      console.error("Request failed:", error instanceof Error ? error.name : "Unknown");
      json(response, 500, { error: "The data could not be read." });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { ALLOWED_USER_ID, WEBSITE_SITE_NAME, PORT } = process.env;
  const { FUNCTION_URL: url, FUNCTION_KEY: key, FUNCTION_READ_ONLY } = process.env;
  if (!url || !key) throw new Error("Set FUNCTION_URL and FUNCTION_KEY.");
  const hosted = Boolean(WEBSITE_SITE_NAME);
  const server = createWebServer(
    { hosted, allowedUserId: ALLOWED_USER_ID, functionApp: { url, key, readOnly: FUNCTION_READ_ONLY === "true" } });
  server.listen(Number(PORT ?? 8080), hosted ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`Listening on port ${PORT ?? 8080}.`);
  });
}
