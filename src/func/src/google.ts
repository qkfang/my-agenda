import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Scope } from "./accounts.js";
import { reconnect } from "./auth.js";
import type { SignInReply } from "./auth.js";
import { IntegrationError } from "./errors.js";
import { INBOX, pullWindow } from "./graph.js";
import type { AgendaEvent, Email, MailRange, Snapshot } from "./graph.js";
import { getJson } from "./http.js";
import type { RequestOptions } from "./http.js";
import type { TextFile } from "./storage.js";

/**
 * Google has no narrower scope than gmail.modify for labels. It also permits sending,
 * which this app never does. Gmail mailboxes have no tasks here.
 */
const GOOGLE_SCOPES: Partial<Record<Scope, string[]>> = {
  Email: ["https://www.googleapis.com/auth/gmail.modify"],
  Calendar: ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"],
};
const ALL: Scope[] = ["Email", "Calendar"];
const apiScopes = (scopes: Scope[]) => scopes.flatMap((scope) => GOOGLE_SCOPES[scope] ?? []);
// Gmail's profile tells the address of a mailbox with email; without it, these do.
const IDENTITY = ["openid", "email"];
const USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
export const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me/";
export const CALENDAR = "https://www.googleapis.com/calendar/v3/";
const MAX_PAGES = 100;
const PARALLEL = 5;

// Google's desktop clients have a secret; it is kept with the tokens, never in code or settings.
interface SavedSignIn { address: string; clientSecret: string; refreshToken: string }
interface TokenResponse { access_token?: string; refresh_token?: string; scope?: string; error?: string }

/** The "Web application" client used by the web app, from the JSON file Google lets you download. */
export function parseWebClient(json: string): { clientId: string; clientSecret: string } {
  let web: { client_id?: unknown; client_secret?: unknown } | undefined;
  try {
    web = (JSON.parse(json) as { web?: typeof web }).web;
  } catch {
    web = undefined;
  }
  if (typeof web?.client_id !== "string" || typeof web.client_secret !== "string") {
    throw new IntegrationError("google-web-client must hold the JSON of a \"Web application\" OAuth client.", 500);
  }
  return { clientId: web.client_id, clientSecret: web.client_secret };
}

function authorizeUrl(
  clientId: string, redirectUri: string, state: string, verifier: string, scopes: Scope[], address?: string,
) {
  return `${AUTHORIZE}?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [...(scopes.includes("Email") ? [] : IDENTITY), ...apiScopes(scopes)].join(" "),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    // Consent each time, as Google otherwise leaves out the refresh token.
    prompt: address ? "consent" : "consent select_account",
    state,
    ...(address && { login_hint: address }),
  })}`;
}

async function redeemCode(
  clientId: string, clientSecret: string, { code, verifier, redirectUri }: SignInReply, options: RequestOptions,
  scopes: Scope[],
): Promise<SavedSignIn> {
  const tokens = await requestToken({
    client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier,
    grant_type: "authorization_code", redirect_uri: redirectUri,
  }, options);
  if (!tokens.access_token || !tokens.refresh_token) {
    throw new IntegrationError("Google did not accept the sign-in. Start it again.", 400);
  }
  // Google lets the user untick permissions.
  const granted = tokens.scope?.split(" ");
  if (granted && !apiScopes(scopes).every((scope) => granted.includes(scope))) {
    throw new IntegrationError("Sign in again and allow every permission Google lists.", 400);
  }
  const email = scopes.includes("Email");
  const profile = await getJson(email ? "Gmail" : "Google", email ? `${GMAIL}profile` : USERINFO,
    { Authorization: `Bearer ${tokens.access_token}` }, options) as { emailAddress?: string; email?: string };
  const address = email ? profile.emailAddress : profile.email;
  if (!address) throw new IntegrationError("Google did not return an account.", 502);
  return { address, clientSecret, refreshToken: tokens.refresh_token };
}

/** The Google page the web app opens, and what the browser must keep to finish. */
export function startGoogleSignIn(clientId: string, redirectUri: string, address?: string, scopes = ALL) {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  return { url: authorizeUrl(clientId, redirectUri, state, verifier, scopes, address), state, verifier };
}

/** Exchanges the code for tokens and saves them, unless another account than `expected` signed in. */
export async function finishGoogleSignIn(
  clientId: string, clientSecret: string, file: TextFile, reply: SignInReply, expected?: string,
  options: RequestOptions = {}, scopes = ALL,
): Promise<string> {
  const saved = await redeemCode(clientId, clientSecret, reply, options, scopes);
  if (expected && saved.address.toLowerCase() !== expected.toLowerCase()) {
    throw new IntegrationError(
      `You signed in as ${saved.address}, but this mailbox is ${expected}. Nothing was changed.`, 409);
  }
  await file.write(JSON.stringify(saved));
  return saved.address;
}

/** Signs in through the browser with authorization code + PKCE and stores the refresh token. */
export async function connectGoogle(
  clientId: string,
  clientSecret: string,
  file: TextFile,
  openBrowser: (url: string) => Promise<void>,
  options: RequestOptions = {},
  scopes = ALL,
): Promise<string> {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let timeout: NodeJS.Timeout | undefined;
  let code: string;
  try {
    const redirected = new Promise<string>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("The sign-in was not finished in 5 minutes.")), 300_000);
      server.on("request", (request, response) => {
        const query = new URL(request.url ?? "/", redirectUri).searchParams;
        if (query.get("state") !== state) {
          response.writeHead(400).end("Unexpected request.");
          return;
        }
        const received = query.get("code");
        response.writeHead(200, { "Content-Type": "text/plain" })
          .end(received ? "Sign-in finished. You can close this tab." : "Sign-in failed.");
        if (received) resolve(received);
        else reject(new Error("Google did not allow the sign-in."));
      });
    });
    await openBrowser(authorizeUrl(clientId, redirectUri, state, verifier, scopes));
    code = await redirected;
  } finally {
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
  }

  const saved = await redeemCode(clientId, clientSecret, { code, verifier, redirectUri }, options, scopes);
  await file.write(JSON.stringify(saved));
  return saved.address;
}

export async function getGoogleToken(
  clientId: string, file: TextFile, name: string, options: RequestOptions = {},
): Promise<{ token: string; address: string }> {
  const text = await file.read();
  if (!text) throw reconnect(name, "is not connected yet");
  const saved = JSON.parse(text) as SavedSignIn;
  const tokens = await requestToken({
    client_id: clientId, client_secret: saved.clientSecret,
    refresh_token: saved.refreshToken, grant_type: "refresh_token",
  }, options);
  if (tokens.error === "invalid_grant") throw reconnect(name, "has a sign-in that expired or was revoked");
  if (!tokens.access_token) throw new IntegrationError("Google sign-in failed; check the client ID and secret.", 502);
  return { token: tokens.access_token, address: saved.address };
}

async function requestToken(body: Record<string, string>, options: RequestOptions): Promise<TokenResponse> {
  const response = await (options.fetch ?? fetch)(TOKEN, {
    method: "POST", body: new URLSearchParams(body), redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  return await response.json() as TokenResponse;
}

export interface Part {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[];
}
interface GmailMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate: string;
  payload?: Part;
}
interface GoogleTime { date?: string; dateTime?: string }
export interface GoogleEvent {
  id: string;
  iCalUID?: string;
  recurringEventId?: string;
  summary?: string;
  start: GoogleTime;
  end: GoogleTime;
  status?: string;
  location?: string;
  organizer?: { email?: string; displayName?: string };
  transparency?: string;
  attendees?: { self?: boolean; responseStatus?: string }[];
  htmlLink?: string;
}
export interface GmailLabel { id: string; name: string; type?: string }

/** Labels the user made, which are what this app shows as categories and folders. */
export function userLabels(labels: GmailLabel[] = []): Map<string, string> {
  return new Map(labels.filter((label) => label.type === "user").map((label) => [label.id, label.name]));
}

export function labelNames(labelIds: string[] = [], labels: Map<string, string>): string[] {
  return labelIds.flatMap((id) => labels.get(id) ?? []);
}

type Window = { mailStart: string; mailEnd?: string };

async function list<T>(
  service: string, url: string, query: Record<string, string>, key: string,
  headers: Record<string, string>, options: RequestOptions,
): Promise<T[]> {
  const items: T[] = [];
  let pageToken: string | undefined;
  let page = 0;
  do {
    if (page++ >= MAX_PAGES) throw new IntegrationError("Too many results; the snapshot was not saved.", 502);
    const search = new URLSearchParams({ ...query, ...(pageToken && { pageToken }) });
    const body = await getJson(service, `${url}?${search}`, headers, options) as
      Record<string, unknown> & { nextPageToken?: string };
    items.push(...(body[key] as T[] | undefined) ?? []);
    pageToken = body.nextPageToken;
  } while (pageToken);
  return items;
}

/** The messages with a system label, such as INBOX or SPAM, received in the window. */
async function labelEmails(
  label: string, folder: Email["folder"], { mailStart, mailEnd }: Window,
  headers: Record<string, string>, options: RequestOptions,
): Promise<Email[]> {
  const seconds = (value: string) => Math.floor(Date.parse(value) / 1000);
  const labels = userLabels((await getJson("Gmail", `${GMAIL}labels`, headers, options) as
    { labels?: GmailLabel[] }).labels);
  const ids = await list<{ id: string }>("Gmail", `${GMAIL}messages`, {
    q: `after:${seconds(mailStart)}${mailEnd ? ` before:${seconds(mailEnd)}` : ""}`, labelIds: label, maxResults: "100",
    // Gmail leaves spam out of a list unless asked for it.
    ...(label === "SPAM" && { includeSpamTrash: "true" }),
  }, "messages", headers, options);
  const emails: Email[] = [];
  for (let start = 0; start < ids.length; start += PARALLEL) {
    emails.push(...await Promise.all(ids.slice(start, start + PARALLEL).map(async ({ id }) => ({
      ...toEmail(await getJson("Gmail", `${GMAIL}messages/${encodeURIComponent(id)}?format=full`,
        headers, options) as GmailMessage, labels),
      folder: { ...folder },
    }))));
  }
  return emails;
}

/** The Spam label, which a pull of the mailbox leaves out. */
export async function pullGoogleSpam(token: string, options: RequestOptions = {}, range?: MailRange) {
  const window = pullWindow(options.now, range);
  const headers = { Authorization: `Bearer ${token}` };
  return {
    pulledAt: window.pulledAt,
    emails: await labelEmails("SPAM", { id: "SPAM", name: "Spam" }, window, headers, options),
  };
}

export async function pullGoogle(
  token: string, options: RequestOptions = {}, range?: MailRange, read = { email: true, calendar: true },
): Promise<Snapshot> {
  const { pulledAt, mailStart, mailEnd, calendarEnd } = pullWindow(options.now, range);
  const headers = { Authorization: `Bearer ${token}` };
  const emails = read.email
    ? await labelEmails("INBOX", INBOX, { mailStart, ...(mailEnd && { mailEnd }) }, headers, options) : [];

  const calendars: Snapshot["calendars"] = [];
  for (const { id, summary } of read.calendar ? await list<{ id: string; summary?: string }>(
    "Google Calendar", `${CALENDAR}users/me/calendarList`, { maxResults: "250" }, "items", headers, options) : []) {
    const events = await list<GoogleEvent>("Google Calendar", `${CALENDAR}calendars/${encodeURIComponent(id)}/events`, {
      timeMin: pulledAt, timeMax: calendarEnd, singleEvents: "true", orderBy: "startTime", maxResults: "250",
    }, "items", headers, options);
    calendars.push({ id, name: summary ?? "", events: events.map((event) => toEvent(id, event)) });
  }

  return {
    schemaVersion: 1,
    pulledAt,
    window: { mailStart, ...(mailEnd && { mailEnd }), calendarStart: pulledAt, calendarEnd },
    emails,
    calendars,
  };
}

function toEmail(message: GmailMessage, labels: Map<string, string>): Email {
  const header = (name: string) =>
    message.payload?.headers?.find((item) => item.name.toLowerCase() === name)?.value;
  const parts = flatten(message.payload);
  const text = (type: string) => {
    const data = parts.find((part) => part.mimeType === type && !part.filename && part.body?.data)?.body?.data;
    return data === undefined ? undefined : Buffer.from(data, "base64url").toString("utf8");
  };
  const html = text("text/html");
  return {
    id: message.id,
    internetMessageId: header("message-id"),
    conversationId: message.threadId,
    subject: header("subject"),
    from: addresses(header("from"))[0],
    to: addresses(header("to")),
    cc: addresses(header("cc")),
    receivedAt: seconds(new Date(Number(message.internalDate))),
    isRead: !message.labelIds?.includes("UNREAD"),
    hasAttachments: parts.some((part) => Boolean(part.filename)),
    preview: message.snippet,
    body: text("text/plain") ?? (html === undefined ? undefined : plainText(html)),
    webLink: `https://mail.google.com/mail/u/0/#all/${message.id}`,
    categories: labelNames(message.labelIds, labels),
    isFlagged: Boolean(message.labelIds?.includes("STARRED")),
    folder: { ...INBOX },
  };
}

export function toEvent(calendarId: string, event: GoogleEvent): AgendaEvent {
  const response = event.attendees?.find((attendee) => attendee.self)?.responseStatus;
  return {
    // One event can appear in several calendars with the same ID.
    id: `${calendarId}/${event.id}`,
    iCalUId: event.iCalUID,
    seriesMasterId: event.recurringEventId,
    subject: event.summary,
    start: eventTime(event.start),
    end: eventTime(event.end),
    isAllDay: event.start.date !== undefined,
    isCancelled: event.status === "cancelled",
    location: event.location,
    organizer: event.organizer && { name: event.organizer.displayName, address: event.organizer.email },
    showAs: event.transparency === "transparent" ? "free" : "busy",
    response,
    webLink: event.htmlLink,
  };
}

export function flatten(part?: Part): Part[] {
  return part ? [part, ...(part.parts ?? []).flatMap(flatten)] : [];
}

// Handles lists such as: "Lee, Ann" <ann@example.com>, bob@example.com
function addresses(value = "") {
  return (value.match(/(?:"(?:\\.|[^"\\])*"|[^,"])+/g) ?? []).map((entry) => {
    const match = /^(.*)<([^<>]*)>\s*$/.exec(entry.trim());
    const address = (match?.[2] ?? entry).trim();
    const name = match?.[1]?.trim().replace(/^"(.*)"$/, "$1") || address;
    return { name, address };
  }).filter((entry) => entry.address);
}

function plainText(html: string): string {
  const entities: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'" };
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_match, entity: string) => entities[entity]!)
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

function eventTime({ date, dateTime }: GoogleTime): string {
  return date ? `${date}T00:00:00Z` : seconds(new Date(dateTime!));
}

function seconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}
