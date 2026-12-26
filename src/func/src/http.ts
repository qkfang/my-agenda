import { IntegrationError } from "./errors.js";

const MAX_ATTEMPTS = 4;
const MAX_RETRY_DELAY = 30_000;

export interface RequestOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: Date;
}

/** Sends one change to a mail service. It is not retried, so a change is never applied twice. */
export async function sendJson(
  service: string, method: string, url: string, headers: Record<string, string>,
  body: unknown, options: RequestOptions,
): Promise<unknown> {
  const response = await (options.fetch ?? fetch)(url, {
    method,
    headers: { ...headers, ...(body !== undefined && { "Content-Type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const { status } = response;
    if (status === 401 || status === 403) {
      throw new IntegrationError(`${service} refused the change. Sign in to this mailbox again to allow changes.`, 409);
    }
    if (status === 404 || status === 410) throw new IntegrationError(`This is no longer in ${service}.`, 404);
    throw new IntegrationError(`${service} request failed (HTTP ${status}).`, 502);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

/** Reads JSON from a mail service, waiting when it asks to. Response bodies are never put in errors. */
export async function getJson(
  service: string, url: string, headers: Record<string, string>, options: RequestOptions,
): Promise<unknown> {
  const request = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    const response = await request(url, { headers, redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (response.ok) return response.json();
    await response.body?.cancel();
    const { status } = response;
    if (status === 401 || status === 403) {
      throw new IntegrationError(`${service} refused access. Run "npm run connect" to sign in again.`, 502);
    }
    const seconds = Number(response.headers.get("Retry-After") ?? 2 ** attempt);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : MAX_RETRY_DELAY;
    if (![429, 503, 504].includes(status) || attempt >= MAX_ATTEMPTS || delay > MAX_RETRY_DELAY) {
      throw new IntegrationError(`${service} request failed (HTTP ${status}).`, status === 429 ? 503 : 502);
    }
    await sleep(delay);
  }
}
