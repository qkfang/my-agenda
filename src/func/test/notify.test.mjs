import assert from "node:assert/strict";
import { test } from "node:test";
import { saveItems, toItem } from "../dist/items.js";
import { isNews, newEmails, notify, telegramSettings } from "../dist/notify.js";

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

test("lists new emails in one message, those that need action first, and cuts a long one", () => {
  const labelled = (id, decision) => ({ ...email(id), agent: { decision } });
  const some = newEmails([email("1"), labelled("2", "Info"), labelled("3", "Action")]);
  assert.match(some.title, /3 new emails$/);
  assert.equal(some.body, "• ❗ Sam: Subject 3\n• Sam: Subject 1\n• Sam: Subject 2");

  const many = newEmails(Array.from({ length: 12 }, (_, index) => email(`${index + 1}`)));
  assert.match(many.body, /• Sam: Subject 10\nand 2 more$/);
  const long = newEmails([email("x", { subject: "s".repeat(5000) })]);
  assert.match(long.title, /New email$/);
  assert.equal(long.body.length, 122);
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
