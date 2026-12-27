import assert from "node:assert/strict";
import { test } from "node:test";
import { addMailbox, mailboxName, newMailbox } from "../dist/newMailbox.js";

const home = { name: "hotmail-jo", provider: "outlook", clientId: "a" };

function stores() {
  const added = [];
  const files = new Map();
  return {
    added,
    files,
    store: { create: async (account) => !added.some(({ name }) => name === account.name) && added.push(account) > 0 },
    tokenFile: (name) => ({ write: async (text) => { files.set(name, text); } }),
  };
}

test("a mailbox added from the web reuses its type's app and needs a free name", () => {
  assert.deepEqual(newMailbox({ provider: "outlook", name: "" }, [home]), { provider: "outlook", clientId: "a" });
  assert.deepEqual(newMailbox({ provider: "outlook", name: "second" }, [home]),
    { provider: "outlook", clientId: "a", name: "second" });
  assert.equal(newMailbox({ provider: "outlook", name: "my_box" }, [home]).name, "my_box");

  assert.deepEqual(newMailbox({ provider: "gmail" }, [home], "google"), { provider: "gmail", clientId: "google" });

  for (const [request, status] of [[{ provider: "gmail" }, 400], [{ provider: "microsoft365" }, 400],
    [{ provider: "yahoo" }, 400],
    [{ provider: "outlook", name: "../x" }, 400], [{ provider: "outlook", name: "_telegram" }, 400],
    [{ provider: "outlook", name: "a".repeat(41) }, 400], [{ provider: "outlook", name: "hotmail-jo" }, 409]]) {
    assert.throws(() => newMailbox(request, [home]), (error) => error.status === status, JSON.stringify(request));
  }
});

test("names a mailbox after its address, without taking another's name", () => {
  assert.equal(mailboxName("Jo.Smith@Hotmail.com", [home]), "hotmail-jo-smith");
  assert.equal(mailboxName("jo@hotmail.com", [home]), "hotmail-jo-2");
  const long = mailboxName(`${"a".repeat(60)}@hotmail.com`, []);
  assert.deepEqual([long.length, /^[a-z0-9-]+$/.test(long)], [40, true]);
});

test("saves a new mailbox and its sign-in, but never the same address twice", async () => {
  const { added, files, store, tokenFile } = stores();
  const context = {
    accounts: [home], statuses: [{ id: "hotmail-jo", address: "jo@hotmail.com" }], store, tokenFile,
  };
  const mailbox = { provider: "outlook", clientId: "a" };

  await assert.rejects(addMailbox(mailbox, { address: "JO@hotmail.com", signIn: "t" }, context),
    (error) => error.status === 409 && /hotmail-jo/.test(error.message));
  assert.equal(files.size, 0);

  assert.equal(await addMailbox(mailbox, { address: "sam@hotmail.com", signIn: "tokens" }, context), "hotmail-sam");
  assert.deepEqual(added, [{ name: "hotmail-sam", provider: "outlook", clientId: "a", address: "sam@hotmail.com" }]);
  assert.equal(files.get("hotmail-sam"), "tokens");
  // Taken between the check and the save.
  await assert.rejects(addMailbox({ ...mailbox, name: "hotmail-sam" }, { address: "al@hotmail.com", signIn: "x" }, context),
    (error) => error.status === 409);
  assert.equal(files.get("hotmail-sam"), "tokens");
  // A Microsoft account using a Gmail address does not stand for the Gmail mailbox.
  context.statuses = [{ id: "hotmail-jo", address: "jo@gmail.com" }];
  assert.equal(await addMailbox({ provider: "gmail", clientId: "g" }, { address: "jo@gmail.com", signIn: "g" }, context),
    "gmail-jo");
});
