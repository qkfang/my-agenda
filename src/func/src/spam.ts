// The spam agent's labels, saved on items in the spam container. The mailbox is not changed.
import { agentNote, invalid } from "./actions.js";
import { IntegrationError } from "./errors.js";
import { replaceItem } from "./items.js";
import type { ItemStore } from "./items.js";

export const SPAM_LABELS = ["Spam", "Normal"];

export function parseSpamLabel(value: unknown) {
  const { id, label, agent } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) throw invalid("\"id\" is not an item ID");
  if (typeof label !== "string" || !SPAM_LABELS.includes(label)) throw invalid("\"label\" must be Spam or Normal");
  return { id, label, agent: agentNote(agent) };
}

/** Kept beside the mail's data, so a later pull does not lose it. */
export async function labelSpam(
  { id, label, agent }: ReturnType<typeof parseSpamLabel>, store: ItemStore, now = new Date(),
) {
  const item = await store.read(id, "email");
  if (!item) throw new IntegrationError("That spam email is not saved.", 404);
  const labelled = { ...item, agent: { ...agent, decision: label, label, decidedAt: now.toISOString() } };
  return replaceItem(labelled, store);
}
