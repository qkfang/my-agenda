import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, parseAction, withCalendar } from "../dist/actions.js";
import { parseChat, readChat, startChat } from "../dist/assistant.js";
import { googleWriter } from "../dist/googleWriter.js";
import { graphWriter } from "../dist/graphWriter.js";

const draft = { to: ["sam@example.com"], subject: "Lunch 🍜 on Friday, at the usual place near the station", body: "Hi Sam,\r\nFree?" };
const action = { type: "email", action: "draft", mailbox: "home", draft };

function recorder(reply = () => ({})) {
  const sent = [];
  const fetch = async (url, init = {}) => {
    sent.push({ url: String(url), method: init.method ?? "GET", body: init.body && JSON.parse(init.body) });
    return Response.json(reply(String(url)));
  };
  return { sent, fetch };
}

test("saves a draft in Outlook and Gmail without sending it", async () => {
  for (const [writer, path] of [[graphWriter, /me\/messages$/], [googleWriter, /users\/me\/drafts$/]]) {
    const { sent, fetch } = recorder();
    const open = async () => ({ writer: writer("token", { fetch }) });
    assert.deepEqual(await applyAction(parseAction(action), { open, store: {} }), { drafted: true });
    assert.equal(sent.length, 1);
    assert.match(sent[0].url, path);
    if (writer === graphWriter) {
      assert.deepEqual(sent[0].body.toRecipients, [{ emailAddress: { address: "sam@example.com" } }]);
      assert.equal(sent[0].body.body.content, "Hi Sam,\nFree?");
      continue;
    }
    const [headers, body] = Buffer.from(sent[0].body.message.raw, "base64url").toString().split("\r\n\r\n");
    assert.match(headers, /^To: sam@example\.com\r\n/);
    const words = [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
    assert.ok(words.every(([word]) => word.length <= 75));
    assert.equal(words.map(([, data]) => Buffer.from(data, "base64")).join(""), draft.subject);
    assert.equal(Buffer.from(body, "base64").toString(), "Hi Sam,\r\nFree?");
  }
});

test("rejects drafts that could add email headers or have nothing to say", () => {
  for (const change of [{ to: ["a@b.com\r\nBcc: c@d.com"] }, { to: "a@b.com" }, { cc: ["Sam <a@b.com>"] },
    { subject: "Hi\nBcc: c@d.com" }, { body: " " }]) {
    assert.throws(() => parseAction({ ...action, draft: { ...draft, ...change } }),
      (error) => error.status === 400, JSON.stringify(change));
  }
});

test("gives a proposed event the default calendar, or the one it names", async () => {
  const { fetch } = recorder(() => ({ value: [{ id: "c2", name: "Family" },
    { id: "c1", name: "Calendar", isDefaultCalendar: true }] }));
  const open = async () => ({ writer: graphWriter("token", { fetch }) });
  const create = { type: "calendar", action: "create", mailbox: "home" };

  assert.equal((await withCalendar(create, open)).calendarId, "c1");
  assert.equal((await withCalendar({ ...create, calendar: "family" }, open)).calendarId, "c2");
  await assert.rejects(withCalendar({ ...create, calendar: "Work" }, open), (error) => error.status === 400);
  assert.equal(await withCalendar(action, open), action);
});

test("continues a chat in the same hosted session and returns the reply", async () => {
  const { sent, fetch } = recorder(() => ({ id: "caresp_2", status: "completed", agent_session_id: "s1",
    output: [{ content: [{ type: "output_text", text: "Done." }] }] }));
  const service = { endpoint: "https://agent.example/openai", token: async () => "token", fetch };
  const chat = parseChat({ message: "Lunch tomorrow\nat noon", timeZone: "Australia/Sydney",
    previousResponseId: "caresp_1", sessionId: "s1" });

  const expected = { id: "caresp_2", status: "completed", sessionId: "s1", reply: "Done." };
  assert.deepEqual(await startChat(chat, service, new Date("2026-12-26T09:00:00Z")), expected);
  const { body } = sent[0];
  assert.deepEqual([body.previous_response_id, body.agent_session_id, body.background], ["caresp_1", "s1", true]);
  assert.match(body.input, /^\[Now: Saturday.+8:00.+Time zone: Australia\/Sydney\]\nLunch tomorrow\nat noon$/);
  assert.deepEqual(await readChat("caresp_2", service), expected);

  for (const bad of [{ message: "" }, { timeZone: "Mars/Base" }, { sessionId: "../x" }]) {
    assert.throws(() => parseChat({ message: "Hi", timeZone: "UTC", ...bad }),
      (error) => error.status === 400, JSON.stringify(bad));
  }
});
