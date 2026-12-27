// Starts email triage in a hosted agent session, and reports how it went.
// The request structure is spec/agent-input.schema.json.
import { setTimeout as delay } from "node:timers/promises";
import { invalid, text } from "./actions.js";
import { IntegrationError } from "./errors.js";

const TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/;
const TEXT_FIELDS = ["mailbox", "search", "since", "before", "category"] as const;
const FLAG_FIELDS = ["unreadOnly", "flaggedOnly", "unlabelledOnly"] as const;
/** The conditions each task's agent accepts: "triage" is the email agent, "spam" the spam agent. */
const TASKS = {
  triage: ["ids", ...TEXT_FIELDS, ...FLAG_FIELDS],
  spam: ["ids", "mailbox", "unlabelledOnly"],
} as const;

export type EmailFilter =
  & { ids?: string[] }
  & { [field in typeof TEXT_FIELDS[number]]?: string }
  & { [field in typeof FLAG_FIELDS[number]]?: boolean };

export type TriageRequest = { task: keyof typeof TASKS; filter: EmailFilter; limit?: number };

export type TriageRun = {
  id: string;
  /** queued, in_progress, completed, failed, cancelled or incomplete. */
  status: string;
  sessionId?: string;
  /** What the agent did, once completed. */
  report?: object;
  error?: string;
};

function object(value: unknown, field: string, allowed: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(`"${field}" must be an object`);
  // A misspelled condition would otherwise widen the search.
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw invalid(`"${field}" has an unknown field "${unknown.slice(0, 40)}"`);
  return value as Record<string, unknown>;
}

export function parseTriage(value: unknown): TriageRequest {
  const body = object(value, "request", ["task", "filter", "limit"]);
  if (body.task !== "triage" && body.task !== "spam") throw invalid("\"task\" must be triage or spam");
  const { task } = body;
  const given = object(body.filter ?? {}, "filter", TASKS[task]);
  const filter: EmailFilter = {};

  if (given.ids !== undefined) {
    const { ids } = given;
    if (!Array.isArray(ids) || ids.length < 1 ||
        !ids.every((id) => typeof id === "string" && /^[0-9a-f]{64}$/.test(id))) {
      throw invalid("\"filter.ids\" needs one or more email IDs");
    }
    filter.ids = ids as string[];
  }
  for (const field of TEXT_FIELDS) {
    if (given[field] === undefined) continue;
    const result = text(given[field], `filter.${field}`, 100);
    if ((field === "since" || field === "before") && !TIME.test(result)) {
      throw invalid(`"filter.${field}" must be a UTC date or time, such as 2026-01-31`);
    }
    filter[field] = result;
  }
  for (const field of FLAG_FIELDS) {
    const flag = given[field];
    if (flag === undefined) continue;
    if (typeof flag !== "boolean") throw invalid(`"filter.${field}" must be true or false`);
    filter[field] = flag;
  }

  const { limit } = body;
  if (limit !== undefined && !(typeof limit === "number" && Number.isInteger(limit) && limit >= 1)) {
    throw invalid("\"limit\" must be a whole number, 1 or more");
  }
  return { task, filter, ...(limit !== undefined && { limit: limit as number }) };
}

export interface AgentService {
  /** The agent's OpenAI endpoint, ending in /endpoint/protocols/openai. */
  endpoint: string;
  token(): Promise<string>;
  fetch?: typeof fetch;
}

export type AgentResponse = {
  id: string;
  status: string;
  agent_session_id?: string;
  output?: { content?: { type: string; text?: string }[] }[];
};

export async function callAgent(path: string, { endpoint, token, fetch: request = fetch }: AgentService, body?: object) {
  const response = await request(`${endpoint}/${path}?api-version=v1`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${await token()}`, ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
    redirect: "error",
    // A new session can take a while to start.
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    // The body can quote mailbox content, so only the status is reported.
    await response.body?.cancel();
    const { status } = response;
    if (status === 401 || status === 403) {
      throw new IntegrationError("The Function App is not allowed to use the agent.", 502);
    }
    if (status === 404) throw new IntegrationError("The agent or that run was not found. Is it deployed?", 404);
    throw new IntegrationError(`The agent request failed (HTTP ${status}).`, 502);
  }
  return await response.json() as AgentResponse;
}

/** The run's state, and the text it replied with once completed. */
export function readRun({ id, status, agent_session_id: sessionId, output }: AgentResponse) {
  const run: TriageRun = { id, status, ...(sessionId && { sessionId }) };
  if (status === "failed" || status === "incomplete" || status === "cancelled") {
    return { run: { ...run, error: "The agent run did not finish. See the agent's logs in Foundry." } };
  }
  if (status !== "completed") return { run };
  const reply = (output ?? []).flatMap((item) => item.content ?? [])
    .filter((part) => part.type === "output_text").map((part) => part.text ?? "").join("");
  return { run, reply };
}

function toRun(response: AgentResponse): TriageRun {
  const { run, reply } = readRun(response);
  if (reply === undefined) return run;
  try {
    const report = JSON.parse(reply) as { error?: string };
    // The agent reports a request it rejected instead of failing the run.
    return report.error ? { ...run, status: "failed", error: report.error } : { ...run, report };
  } catch {
    return { ...run, status: "failed", error: "The agent did not return a report. Deploy its latest version." };
  }
}

/** Returns at once; the agent carries on in the background. */
export async function startTriage(request: TriageRequest, service: AgentService) {
  return toRun(await callAgent("responses", service, { input: JSON.stringify(request), background: true, store: true }));
}

export function runId(value: unknown, field = "id"): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw invalid(`"${field}" is not a run ID`);
  return value;
}

export function readTriage(id: string, service: AgentService) {
  const path = `responses/${runId(id)}`;
  return callAgent(path, service).then(toRun);
}

// Leaves time for the scheduled pull itself within the function's time limit in host.json.
const WAIT = 5 * 60_000;
const POLL = 5000;

/** Starts triage and waits for it to end. Returns the run as it is if that takes too long. */
export async function runTriage(
  request: TriageRequest, service: AgentService,
  sleep: (ms: number) => Promise<unknown> = delay, now = Date.now,
) {
  const deadline = now() + WAIT;
  let run = await startTriage(request, service);
  while (["queued", "in_progress"].includes(run.status) && now() < deadline) {
    await sleep(POLL);
    run = await readTriage(run.id, service);
  }
  return run;
}
