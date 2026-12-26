// The junk agent's labels, saved on items in the junk container. The mailbox is not changed.
import { agentNote, invalid } from "./actions.js";
import { IntegrationError } from "./errors.js";
import type { ItemStore } from "./items.js";

export const JUNK_LABELS = ["Junk", "Normal"];

export function parseJunkLabel(value: unknown) {
  const { id, label, agent } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) throw invalid("\"id\" is not an item ID");
  if (typeof label !== "string" || !JUNK_LABELS.includes(label)) throw invalid("\"label\" must be Junk or Normal");
  return { id, label, agent: agentNote(agent) };
}

/** Kept beside the mail's data, so a later pull does not lose it. */
export async function labelJunk(
  { id, label, agent }: ReturnType<typeof parseJunkLabel>, store: ItemStore, now = new Date(),
) {
  const item = await store.read(id, "email");
  if (!item) throw new IntegrationError("That junk email is not saved.", 404);
  const labelled = { ...item, agent: { ...agent, decision: label, label, decidedAt: now.toISOString() } };
  await store.replace(labelled);
  return labelled;
}
