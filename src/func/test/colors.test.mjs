import assert from "node:assert/strict";
import { test } from "node:test";
import { configuredColors, DEFAULT_COLORS, parseColors } from "../dist/colors.js";

test("accepts only colors and a bounded number of them, with folder names in lower case", () => {
  const sent = { folders: { Receipts: "#ff000055" }, otherFolders: ["red"], mailboxes: [], id: "other" };
  assert.deepEqual(parseColors(sent),
    { folders: { receipts: "#ff000055" }, otherFolders: ["red"], mailboxes: [] });
  assert.deepEqual(parseColors(DEFAULT_COLORS), DEFAULT_COLORS);
  for (const change of [{ folders: [] }, { folders: null }, { folders: { a: "url(x)" } }, { mailboxes: "#fff" },
    { mailboxes: [1] }, { otherFolders: Array(21).fill("#fff") }]) {
    assert.throws(() => parseColors({ ...DEFAULT_COLORS, ...change }), { status: 400 }, JSON.stringify(change));
  }
});

test("saves the default colors only when none are saved, so edits are kept", async () => {
  let saved;
  const store = { read: async () => saved, create: async (colors) => { saved = colors; } };
  assert.equal(await configuredColors(store), DEFAULT_COLORS);
  assert.equal(saved, DEFAULT_COLORS);

  saved = { ...DEFAULT_COLORS, folders: { inbox: "#fff" } };
  store.create = async () => assert.fail("must not overwrite");
  assert.equal(await configuredColors(store), saved);
});
