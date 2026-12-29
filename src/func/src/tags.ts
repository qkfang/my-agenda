// The app's own tags on saved items. The mailbox is not changed, so they are not queued for approval.
import { invalid } from "./actions.js";
import { IntegrationError } from "./errors.js";
import { mergeTags } from "./items.js";
import type { ItemStore } from "./items.js";

const TYPES = ["email", "calendar", "task", "spam"] as const;
const MAX_TAGS = 20;
const MAX_LENGTH = 50;

export type TagChange = {
  type: typeof TYPES[number];
  id: string;
  /** All the item's tags. With "was", only if those are still the ones it has. */
  tags?: string[];
  was?: string[];
  add?: string[];
  remove?: string[];
};

function tagList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_TAGS) throw invalid(`"${field}" must be a list of up to ${MAX_TAGS} tags`);
  return mergeTags(value.map((each) => {
    const tag = typeof each === "string" ? each.trim() : "";
    if (!tag || tag.length > MAX_LENGTH || /[\u0000-\u001f,]/.test(tag)) {
      throw invalid(`each tag needs 1-${MAX_LENGTH} characters without commas`);
    }
    return tag;
  }));
}

export function parseTagChange(value: unknown): TagChange {
  const body = (value ?? {}) as Record<string, unknown>;
  const type = TYPES.find((each) => each === body.type);
  if (!type) throw invalid(`"type" must be one of ${TYPES.join(", ")}`);
  const { id } = body;
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) throw invalid("\"id\" is not an item ID");
  if (body.tags !== undefined) {
    return {
      type, id, tags: tagList(body.tags, "tags"),
      ...(body.was !== undefined && { was: tagList(body.was, "was") }),
    };
  }
  const add = tagList(body.add ?? [], "add");
  const remove = tagList(body.remove ?? [], "remove");
  if (!add.length && !remove.length) throw invalid("give \"tags\", \"add\" or \"remove\"");
  return { type, id, add, remove };
}

export interface TagStores {
  items?: ItemStore | undefined;
  spam?: ItemStore | undefined;
  tasks?: ItemStore | undefined;
}

const lower = (tags: string[]) => tags.map((tag) => tag.toLowerCase()).sort().join(",");

export async function changeTags({ type, id, tags, was, add, remove }: TagChange, stores: TagStores) {
  const store = type === "spam" ? stores.spam : type === "task" ? stores.tasks : stores.items;
  if (!store) throw new IntegrationError("That container is not set up. Run deploy.ps1.", 500);
  const itemType = type === "spam" ? "email" : type;
  for (let attempt = 0; attempt < 3; attempt++) {
    const item = await store.read(id, itemType);
    if (!item) throw new IntegrationError("That item is not saved.", 404);
    const current = item.tags ?? [];
    if (was && lower(was) !== lower(current)) {
      throw new IntegrationError("The tags have changed since they were loaded. Reload and try again.", 409);
    }
    const gone = new Set((remove ?? []).map((tag) => tag.toLowerCase()));
    const next = tags ?? mergeTags(current, add).filter((tag) => !gone.has(tag.toLowerCase()));
    if (next.length > MAX_TAGS) throw invalid(`an item has up to ${MAX_TAGS} tags`);
    const { tags: _, ...rest } = item;
    if (await store.replace({ ...rest, ...(next.length && { tags: next }) }, item._etag) !== false) {
      return { id, tags: next };
    }
  }
  throw new IntegrationError("The item kept changing, so its tags were not saved. Try again.", 409);
}
