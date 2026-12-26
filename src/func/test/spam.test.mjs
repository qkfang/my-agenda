import assert from "node:assert/strict";
import { test } from "node:test";
import { labelSpam, parseSpamLabel } from "../dist/spam.js";

const id = "a".repeat(64);
const request = { id, label: "Normal", agent: { name: "spam-agent", reasoning: "A receipt." } };

test("saves only a Spam or Normal label, and only on spam that exists", async () => {
  const saved = new Map([[id, { id, type: "email", data: { categories: [] } }]]);
  const store = { read: async (key) => saved.get(key), replace: async (item) => { saved.set(item.id, item); } };

  await labelSpam(parseSpamLabel(request), store, new Date("2026-12-26T00:00:00Z"));
  assert.deepEqual(saved.get(id).agent, {
    name: "spam-agent", reasoning: "A receipt.", decision: "Normal", label: "Normal",
    decidedAt: "2026-12-26T00:00:00.000Z",
  });
  assert.deepEqual(saved.get(id).data, { categories: [] });

  for (const bad of [{ label: "Clean" }, { id: "1" }, { agent: {} }]) {
    assert.throws(() => parseSpamLabel({ ...request, ...bad }), (error) => error.status === 400, JSON.stringify(bad));
  }
  await assert.rejects(labelSpam(parseSpamLabel({ ...request, id: "b".repeat(64) }), store),
    (error) => error.status === 404);
});
