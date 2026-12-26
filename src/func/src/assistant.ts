// The Assistant tab's chats with the hosted assistant agent. Each message is one background run, and the
// conversation is saved here, so that it can be continued later.
import { randomUUID } from "node:crypto";
import { invalid } from "./actions.js";
import { callAgent, readRun, runId } from "./agent.js";
import type { AgentResponse, AgentService } from "./agent.js";
import { IntegrationError } from "./errors.js";
import type { ActionStore, QueuedAction } from "./queue.js";

const AGENT = "assistant-agent";
const MAX_MESSAGE = 3000;
// The earlier turns sent again when a chat's hosted session cannot be continued.
const HISTORY_MESSAGES = 20;
const HISTORY_CHARS = 30_000;
// Longer than the agent's time limit for a reply, so a run still going by now is lost.
const RUN_LIMIT = 15 * 60_000;

export type ChatMessage = {
  role: "user" | "assistant";
  text: string;
  at: string;
  failed?: boolean;
  /** The changes proposed while this reply was made. */
  actionIds?: string[];
};

export type Chat = {
  id: string;
  type: "chat";
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  /** The last answered run, and the hosted session that holds the conversation. */
  previousResponseId?: string;
  sessionId?: string;
  /** The run answering the last message. `resumed` if it continues a saved session. */
  run?: { id: string; startedAt: string; timeZone: string; resumed: boolean };
  /** How many of the messages are stored. */
  saved?: number;
  /** Set by Cosmos DB. */
  _etag?: string;
};

export type ChatSummary = Pick<Chat, "id" | "title" | "updatedAt">;

export interface ChatStore {
  /** The latest first. */
  list(): Promise<ChatSummary[]>;
  read(id: string): Promise<Chat | undefined>;
  create(chat: Chat): Promise<void>;
  /** Returns false if the chat changed since it was read. */
  replace(chat: Chat): Promise<boolean>;
}

export interface ChatDependencies {
  chats: ChatStore;
  queue: Pick<ActionStore, "read" | "proposals">;
  /** Asked for only when the agent is needed. */
  agent(): AgentService;
  now?: Date;
}

export type ChatRequest = {
  message: string;
  /** The user's IANA time zone, for times such as "tomorrow at 3pm". */
  timeZone: string;
  /** The saved chat to continue; without it, a new one is started. */
  chatId?: string;
};

export function parseChatId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/.test(value)) throw invalid("\"chatId\" is not a chat ID");
  return value;
}

export function parseChat(value: unknown): ChatRequest {
  const body = (value ?? {}) as Record<string, unknown>;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(message)) {
    throw invalid(`"message" needs 1-${MAX_MESSAGE} characters`);
  }
  const { timeZone, chatId } = body;
  try {
    if (typeof timeZone !== "string" || !/^[A-Za-z0-9_+\-/]{1,60}$/.test(timeZone)) throw new RangeError();
    new Intl.DateTimeFormat("en-AU", { timeZone });
  } catch {
    throw invalid("\"timeZone\" must be a time zone such as Australia/Sydney");
  }
  return { message, timeZone, ...(chatId !== undefined && { chatId: parseChatId(chatId) }) };
}

/** The turns before the last message, newest kept, without replies that failed. */
function history(messages: ChatMessage[]) {
  const kept: { role: ChatMessage["role"]; content: string }[] = [];
  let size = 0;
  for (const { role, text, failed } of messages.slice(0, -1).reverse()) {
    if (failed) continue;
    size += text.length;
    if (kept.length >= HISTORY_MESSAGES || size > HISTORY_CHARS) break;
    kept.unshift({ role, content: text });
  }
  return kept;
}

/** Starts a run that answers the chat's last message, and notes it on the chat. */
async function ask(chat: Chat, timeZone: string, service: AgentService, now: Date) {
  const message = chat.messages.at(-1)!.text;
  const local = new Intl.DateTimeFormat("en-AU", { timeZone, dateStyle: "full", timeStyle: "short" }).format(now);
  const input = `[Now: ${local}. Time zone: ${timeZone}]\n${message}`;
  const start = (body: object) => callAgent("responses", service, { ...body, background: true, store: true });
  const run = { startedAt: now.toISOString(), timeZone };

  if (chat.previousResponseId) {
    try {
      const { id } = await start({
        input,
        previous_response_id: chat.previousResponseId,
        // The same session keeps the conversation's saved state.
        ...(chat.sessionId && { agent_session_id: chat.sessionId }),
      });
      chat.run = { ...run, id, resumed: true };
      return;
    } catch (error) {
      // The saved session may be gone, so a new one is given the earlier turns.
      if (!(error instanceof IntegrationError)) throw error;
    }
  }
  delete chat.previousResponseId;
  delete chat.sessionId;
  const earlier = history(chat.messages);
  const response = await start({ input: earlier.length ? [...earlier, { role: "user", content: input }] : input });
  if (response.agent_session_id) chat.sessionId = response.agent_session_id;
  chat.run = { ...run, id: response.id, resumed: false };
}

/** Saves the reply once the chat's run has finished, and returns the chat as it now is. */
async function settle(chat: Chat, { chats, queue, agent, now = new Date() }: ChatDependencies): Promise<Chat> {
  const { run } = chat;
  if (!run) return chat;
  let response: AgentResponse | undefined;
  try {
    response = await callAgent(`responses/${runId(run.id)}`, agent());
  } catch (error) {
    // A run that is gone will never answer.
    if (!(error instanceof IntegrationError && error.status === 404)) throw error;
  }
  const result = response && readRun(response);
  const status = result?.run.status ?? "failed";
  const working = status === "queued" || status === "in_progress";
  if (working && now.getTime() - Date.parse(run.startedAt) < RUN_LIMIT) return chat;

  const next: Chat = { ...chat, updatedAt: now.toISOString() };
  if (status === "failed" && run.resumed) {
    // Its session may be gone, so it is asked once more in a new one.
    delete next.previousResponseId;
    delete next.sessionId;
    await ask(next, run.timeZone, agent(), now);
  } else {
    const failed = status !== "completed";
    // What the agent proposed is what it added to the queue since the message was sent.
    const sent = chat.messages.at(-1)!.at;
    const until = new Date(Date.parse(sent) + 2 * RUN_LIMIT).toISOString();
    const shown = new Set(chat.messages.flatMap((each) => each.actionIds ?? []));
    const actionIds = (await queue.proposals(AGENT, sent, until)).map(({ id }) => id).filter((id) => !shown.has(id));
    next.messages = [...chat.messages, {
      role: "assistant",
      text: failed
        ? result?.run.error ?? "The assistant did not reply. Send your message again."
        : result?.reply || "(No reply.)",
      at: next.updatedAt,
      ...(failed && { failed }),
      ...(actionIds.length && { actionIds }),
    }];
    delete next.run;
    if (!failed) {
      next.previousResponseId = run.id;
      const sessionId = response?.agent_session_id ?? chat.sessionId;
      if (sessionId) next.sessionId = sessionId;
    }
  }
  // Read again for its new version. If another request saved it first, this is what that one saved.
  await chats.replace(next);
  return (await chats.read(chat.id))!;
}

async function savedChat(id: string, chats: ChatStore) {
  const chat = await chats.read(id);
  if (!chat) throw new IntegrationError("That chat is not saved.", 404);
  return chat;
}

/** Saves the message and asks the agent. It returns at once; the agent carries on in the background. */
export async function sendChat({ message, timeZone, chatId }: ChatRequest, dependencies: ChatDependencies) {
  const { chats, agent, now = new Date() } = dependencies;
  const at = now.toISOString();
  let chat: Chat = {
    id: randomUUID(), type: "chat", title: message.replace(/\s+/g, " ").slice(0, 60),
    createdAt: at, updatedAt: at, messages: [],
  };
  if (chatId) {
    chat = await settle(await savedChat(chatId, chats), dependencies);
    if (chat.run) throw new IntegrationError("The assistant is still answering in this chat.", 409);
  }
  chat = { ...chat, updatedAt: at, messages: [...chat.messages, { role: "user", text: message, at }] };
  await ask(chat, timeZone, agent(), now);
  if (!chatId) await chats.create(chat);
  else if (!await chats.replace(chat)) {
    throw new IntegrationError("This chat changed while you were sending. Send it again.", 409);
  }
  return { id: chat.id };
}

/** A saved chat for the web app, with each proposed change as it is now. */
export async function openChat(id: string, dependencies: ChatDependencies) {
  const { chats, queue } = dependencies;
  const chat = await settle(await savedChat(parseChatId(id), chats), dependencies);
  const messages = await Promise.all(chat.messages.map(async ({ role, text, failed, actionIds = [] }) => ({
    role,
    text,
    ...(failed && { failed }),
    actions: (await Promise.all(actionIds.map((each) => queue.read(each))))
      .filter((action): action is QueuedAction => action !== undefined),
  })));
  return { id: chat.id, title: chat.title, messages, running: Boolean(chat.run) };
}
