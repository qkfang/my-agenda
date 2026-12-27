import assert from "node:assert/strict";
import { test } from "node:test";
import { saveItems, toItem } from "../dist/items.js";
import { isNews, needsAction, newEmails, notify, telegramSettings } from "../dist/notify.js";

const mailbox = { name: "home", provider: "outlook", address: "me@example.com" };
const now = new Date("2026-12-27T01:00:00Z");
const email = (id, data = {}, at = "2026-12-27T00:50:00Z") =>
  toItem(mailbox, "email", id, at, { subject: `Subject ${id}`, from: { name: "Sam" }, ...data }, now.toISOString());
const file = (text) => ({ read: async () => text });
const settings = file(JSON.stringify({ token: "123:secret", chatId: 42, appUrl: "https://web.example" }));

test("only newly saved, unread and recent emails are news", async () => {
  const saved = new Map();
  const store = {
    read: async (id) => saved.get(id),
    create: async (item) => Boolean(saved.set(item.id, item)),
    replace: async () => {},
  };
  await saveItems([email("old")], store);
  const added = [];
  await saveItems([email("old", { subject: "Changed" }), email("new")], store, added);
  assert.deepEqual(added.map((item) => item.sourceId), ["new"]);

  assert.equal(isNews(email("a"), now), true);
  assert.equal(isNews(email("b", { isRead: true }), now), false);
  assert.equal(isNews(email("c", {}, "2026-12-25T00:00:00Z"), now), false);
  assert.equal(isNews({ ...email("d"), type: "calendar" }, now), false);
});

test("sums up new emails, and cuts a long one", () => {
  const one = newEmails([email("1")]);
  assert.match(one.title, /New email$/);
  assert.equal(one.body, "Sam: Subject 1");
  const many = newEmails(["1", "2", "3", "4", "5", "6"].map((id) => email(id)));
  assert.match(many.title, /6 new emails$/);
  assert.match(many.body, /Subject 4\nand 2 more$/);
  assert.equal(needsAction(email("x", { subject: "s".repeat(5000) })).body.length, 120);
});

test("sends a Telegram message with a button to the page, and no link preview", async () => {
  const sent = [];
  const request = async (url, init) => {
    sent.push([url, JSON.parse(init.body)]);
    return Response.json({ ok: true });
  };
  await notify({ title: "Hi", body: "There", path: "/#home" }, settings, request);
  assert.deepEqual(sent, [["https://api.telegram.org/bot123:secret/sendMessage", {
    chat_id: 42,
    text: "Hi\nThere",
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: "Open My Agenda", url: "https://web.example/#home" }]] },
  }]]);
});

test("sends nothing until set up, and a refusal does not quote the token", async () => {
  const note = { title: "Hi", body: "There", path: "/" };
  for (const off of [file(undefined), file("{}")]) {
    assert.equal(await telegramSettings(off), undefined);
    await notify(note, off, async () => assert.fail("must not call"));
  }
  const refuse = async () => Response.json({ ok: false }, { status: 401 });
  await assert.rejects(notify(note, settings, refuse),
    (error) => /HTTP 401/.test(error.message) && !error.message.includes("secret"));
});
