import assert from "node:assert/strict";
import { test } from "node:test";
import { findAccount, loadAccounts, parseAccounts } from "../dist/accounts.js";

const list = (...accounts) => JSON.stringify({ accounts });
const home = { name: "home", provider: "outlook", clientId: "a" };
const work = { name: "work", provider: "microsoft365", clientId: "b" };

test("the committed account list is valid", async () => {
  assert.ok((await loadAccounts()).length >= 1);
});

test("rejects lists that would mix up mailboxes", () => {
  assert.equal(parseAccounts(list(home, work)).length, 2);
  for (const text of ["{", list(), list(home, home), list({ ...home, name: "../x" }),
    list({ ...home, provider: "yahoo" }), list({ ...home, clientId: "" })]) {
    assert.throws(() => parseAccounts(text), /Invalid data\/accounts\.json/, text);
  }
});

test("needs a mailbox name only when there are several", () => {
  assert.equal(findAccount([home]).name, "home");
  assert.equal(findAccount([home, work], "work").name, "work");
  assert.throws(() => findAccount([home, work]), (error) => error.status === 400);
  assert.throws(() => findAccount([home], "other"), (error) => error.status === 404);
});
