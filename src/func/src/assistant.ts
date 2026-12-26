// The Assistant tab's chat with the hosted assistant agent. Each message is one background run.
import { invalid } from "./actions.js";
import { callAgent, readRun, runId } from "./agent.js";
import type { AgentResponse, AgentService } from "./agent.js";

const MAX_MESSAGE = 3000;

export type ChatRequest = {
  message: string;
  /** The user's IANA time zone, for times such as "tomorrow at 3pm". */
  timeZone: string;
  /** The run this message follows, and the hosted session that holds the conversation. */
  previousResponseId?: string;
  sessionId?: string;
};

export function parseChat(value: unknown): ChatRequest {
  const body = (value ?? {}) as Record<string, unknown>;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(message)) {
    throw invalid(`"message" needs 1-${MAX_MESSAGE} characters`);
  }
  const { timeZone, previousResponseId, sessionId } = body;
  try {
    if (typeof timeZone !== "string" || !/^[A-Za-z0-9_+\-/]{1,60}$/.test(timeZone)) throw new RangeError();
    new Intl.DateTimeFormat("en-AU", { timeZone });
  } catch {
    throw invalid("\"timeZone\" must be a time zone such as Australia/Sydney");
  }
  return {
    message,
    timeZone,
    ...(previousResponseId !== undefined && { previousResponseId: runId(previousResponseId, "previousResponseId") }),
    ...(sessionId !== undefined && { sessionId: runId(sessionId, "sessionId") }),
  };
}

function toChatRun(response: AgentResponse) {
  const { run, reply } = readRun(response);
  return { ...run, ...(reply !== undefined && { reply }) };
}

/** Returns at once; the agent carries on in the background. */
export async function startChat(
  { message, timeZone, previousResponseId, sessionId }: ChatRequest, service: AgentService, now = new Date(),
) {
  const local = new Intl.DateTimeFormat("en-AU", { timeZone, dateStyle: "full", timeStyle: "short" }).format(now);
  return toChatRun(await callAgent("responses", service, {
    input: `[Now: ${local}. Time zone: ${timeZone}]\n${message}`,
    background: true,
    store: true,
    ...(previousResponseId && { previous_response_id: previousResponseId }),
    // The same session keeps the conversation's saved state.
    ...(sessionId && { agent_session_id: sessionId }),
  }));
}

export async function readChat(id: string, service: AgentService) {
  return toChatRun(await callAgent(`responses/${runId(id)}`, service));
}
