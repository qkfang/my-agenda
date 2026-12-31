import assert from "node:assert/strict";
import { test } from "node:test";
import { findAccount, registerAccount, setGroup, setScopes } from "../dist/accounts.js";

const home = { name: "home", provider: "outlook", clientId: "a" };
const work = { name: "work", provider: "microsoft365", clientId: "b" };

test("needs a mailbox name only when there are several", () => {
  assert.equal(findAccount([home]).name, "home");
  assert.equal(findAccount([home, work], "work").name, "work");
  assert.throws(() => findAccount([home, work]), (error) => error.status === 400);
  assert.throws(() => findAccount([home], "other"), (error) => error.status === 404);
  assert.throws(() => findAccount([]), (error) => error.status === 404);
});

test("puts a mailbox in a group, or takes it out, keeping what else is saved", async () => {
  const saved = [];
  const added = { ...home, address: "jo@hotmail.com", group: "Focus" };
  const store = { list: async () => [added, work], save: async (account) => saved.push(account) };

  await setGroup("home", "Spare", store);
  await setGroup("home", "", store);
  assert.deepEqual(saved, [{ ...added, group: "Spare" }, { ...home, address: "jo@hotmail.com" }]);

  await assert.rejects(setGroup("home", "Other", store), (error) => error.status === 400);
  await assert.rejects(setGroup("gone", "Focus", store), (error) => error.status === 404);
  assert.equal(saved.length, 2);
});

test("saves the scopes chosen for a mailbox, of those its provider has", async () => {
  const saved = [];
  const gmail = { name: "gmail", provider: "gmail", clientId: "g", group: "Spare" };
  const store = { list: async () => [home, gmail], save: async (account) => saved.push(account) };

  assert.deepEqual(await setScopes("home", "General, Task,Email", store), ["Email", "Task"]);
  assert.deepEqual(await setScopes("gmail", ["General"], store), []);
  assert.deepEqual(saved, [{ ...home, scopes: ["Email", "Task"] }, { ...gmail, scopes: [] }]);

  for (const [name, scopes] of [["gmail", ["Task"]], ["home", ["Contacts"]], ["home", 1]]) {
    await assert.rejects(setScopes(name, scopes, store), (error) => error.status === 400);
  }
  assert.equal(saved.length, 2);
});

test("registers a mailbox without losing what is saved about it", async () => {
  const saved = [];
  const added = { ...home, address: "jo@hotmail.com" };
  const store = { list: async () => [added], save: async (account) => saved.push(account) };

  await registerAccount(home, store);
  await registerAccount({ ...home, clientId: "new" }, store);
  await registerAccount(work, store);
  assert.deepEqual(saved, [{ ...added, clientId: "new" }, work]);

  for (const account of [{ ...home, provider: "gmail" }, { ...work, name: "../x" },
    { ...work, provider: "yahoo" }, { ...work, clientId: "" }]) {
    await assert.rejects(registerAccount(account, store), JSON.stringify(account));
  }
  assert.equal(saved.length, 2);
});
