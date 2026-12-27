// Messages to your phone from your own Telegram bot (script/register-telegram.ps1).
import { invalid } from "./actions.js";
import { IntegrationError } from "./errors.js";
import type { AgendaItem } from "./items.js";
import type { QueuedAction } from "./queue.js";
import type { TextFile } from "./storage.js";

export type TelegramSettings = {
  token: string;
  chatId: number;
  /** The web app's address. */
  appUrl: string;
  /** Your IANA time zone, for the assistant. */
  timeZone: string;
  /** Telegram sends this with each message to the bot, to show it is from Telegram. */
  webhookSecret: string;
};

/** "path" is the web app page that the message's button opens. */
export type Notification = { title: string; body: string; path: string };

// The longest message Telegram takes.
const MAX_TEXT = 4096;

/** Returns undefined when Telegram is not set up, or has been turned off. */
export async function telegramSettings(file: TextFile): Promise<TelegramSettings | undefined> {
  const saved = JSON.parse(await file.read() ?? "{}") as Partial<TelegramSettings>;
  return saved.token ? saved as TelegramSettings : undefined;
}

export async function callTelegram(
  { token }: TelegramSettings, method: string, body: object, request: typeof fetch = fetch,
) {
  const response = await request(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
  // The address holds the token, so only the status is reported.
  if (!response.ok) throw new IntegrationError(`Telegram refused the message (HTTP ${response.status}).`, 502);
}

function split(text: string): string[] {
  const parts: string[] = [];
  while (text.length > MAX_TEXT) {
    const line = text.lastIndexOf("\n", MAX_TEXT);
    const end = line > 0 ? line : MAX_TEXT;
    parts.push(text.slice(0, end));
    text = text.slice(end).replace(/^\n/, "");
  }
  return [...parts, text];
}

/** Sends the text, in parts if it is long, with a button to the web app's page under the last. */
export async function sendMessage(
  settings: TelegramSettings, text: string, path: string, request: typeof fetch = fetch,
) {
  const button = { text: "Open My Agenda", url: `${settings.appUrl}${path}` };
  const parts = split(text);
  for (const [index, part] of parts.entries()) {
    await callTelegram(settings, "sendMessage", {
      chat_id: settings.chatId,
      // Plain text, so nothing in an email is read as formatting.
      text: part,
      // A preview would have Telegram open a link found in an email.
      link_preview_options: { is_disabled: true },
      ...(index === parts.length - 1 && { reply_markup: { inline_keyboard: [[button]] } }),
    }, request);
  }
}

/** Returns false, sending nothing, when Telegram is not set up. */
export async function notify({ title, body, path }: Notification, file: TextFile, request: typeof fetch = fetch) {
  const settings = await telegramSettings(file);
  if (settings) await sendMessage(settings, `${title}\n${body}`, path, request);
  return Boolean(settings);
}

/** A message an agent or MCP client asks to have sent. */
export function parseMessage(value: unknown): Notification {
  const given = (value ?? {}) as Record<string, unknown>;
  const body = typeof given.text === "string" ? given.text.trim() : "";
  if (!body || body.length > 3000) throw invalid("\"text\" needs 1-3000 characters");
  return { title: "🤖 Message from your agent", body, path: "/#home" };
}

type EmailData = { subject?: string; from?: { name?: string; address?: string }; isRead?: boolean };

const DAY = 86_400_000;
const MAX_LISTED = 10;
const cut = (text: string, length = 120) => text.length > length ? `${text.slice(0, length - 1)}…` : text;

function line(item: AgendaItem): string {
  const { from, subject } = item.data as EmailData;
  return cut(`${from?.name || from?.address || "Unknown"}: ${subject || "(no subject)"}`);
}

/** An unread email from the last day, so a new mailbox or a review of old mail does not flood the phone. */
export function isNews(item: AgendaItem, now = new Date()): boolean {
  return item.type === "email" && !(item.data as EmailData).isRead && now.getTime() - Date.parse(item.dateTime) < DAY;
}

/** One message for all of them. Those the email agent labelled Action come first, marked. */
export function newEmails(items: AgendaItem[]): Notification {
  const urgent = (item: AgendaItem) => item.agent?.decision === "Action";
  const sorted = [...items.filter(urgent), ...items.filter((item) => !urgent(item))];
  const more = items.length - MAX_LISTED;
  return {
    title: items.length === 1 ? "📧 New email" : `📧 ${items.length} new emails`,
    body: [
      ...sorted.slice(0, MAX_LISTED).map((item) => `• ${urgent(item) ? "❗ " : ""}${line(item)}`),
      ...(more > 0 ? [`and ${more} more`] : []),
    ].join("\n"),
    path: "/#email",
  };
}

export function needsApproval(queued: QueuedAction): Notification {
  const by = queued.source === "agent" ? queued.requestedBy : "the web app";
  const what = `${queued.action.type} ${queued.action.action}: ${queued.target.subject ?? queued.target.mailbox}`;
  return { title: "✋ Approval needed", body: cut(`${by} proposes ${what}`, 200), path: "/#approvals" };
}
