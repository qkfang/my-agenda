import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, parseAction, withCalendar } from "../dist/actions.js";
import { openChat, parseChat, sendChat } from "../dist/assistant.js";
import { googleWriter } from "../dist/googleWriter.js";
import { graphWriter } from "../dist/graphWriter.js";
import { chatStoreIn } from "../dist/storage.js";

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

test("saves a chat, its reply and what was proposed, then continues its hosted session", async () => {
  const service = chatService();
  const { id } = await sendChat(ask("Lunch tomorrow\nat noon"), service.at("09:00"));
  assert.deepEqual(service.sent[0].body.input.split("\n").slice(1), ["Lunch tomorrow", "at noon"]);
  assert.match(service.sent[0].body.input, /^\[Now: Saturday.+8:00.+Time zone: Australia\/Sydney\]\n/);

  service.reply = { status: "in_progress" };
  assert.equal((await openChat(id, service.at("09:00"))).running, true);
  await assert.rejects(sendChat(ask("Again", id), service.at("09:00")), (error) => error.status === 409);

  service.reply = completed("Proposed.");
  service.actions.push({ id: "old", createdAt: "2026-12-26T08:00:00.000Z" },
    { id: "new", createdAt: "2026-12-26T09:00:30.000Z", status: "pending" });
  const view = await openChat(id, service.at("09:01"));
  assert.equal(view.title, "Lunch tomorrow at noon");
  assert.deepEqual(view.messages.map(({ role, text, actions }) => [role, text, actions.map((each) => each.id)]),
    [["user", "Lunch tomorrow\nat noon", []], ["assistant", "Proposed.", ["new"]]]);

  await sendChat(ask("Make it 1pm", id), service.at("09:02"));
  const { body } = service.sent.at(-1);
  assert.deepEqual([body.previous_response_id, body.agent_session_id, body.background], ["caresp_1", "s1", true]);
  assert.match(body.input, /\nMake it 1pm$/);
});

test("gives a new session the earlier turns when a chat's session is gone", async () => {
  for (const gone of ["refused", "failed"]) {
    const service = chatService();
    const { id } = await sendChat(ask("Read https://example.com/"), service.at("09:00"));
    service.reply = completed("It links to https://other.example/");
    await openChat(id, service.at("09:00"));

    service.refuse = gone === "refused";
    await sendChat(ask("And now?", id), service.at("10:00"));
    if (gone === "failed") {
      service.reply = { status: "failed" };
      assert.equal((await openChat(id, service.at("10:00"))).running, true);
    }
    const { body } = service.sent.at(-1);
    assert.equal(body.previous_response_id ?? body.agent_session_id, undefined, gone);
    // Roles are kept, so an address in a reply is never taken as one the user typed.
    assert.deepEqual(body.input.map(({ role }) => role), ["user", "assistant", "user"]);

    service.reply = { status: "failed" };
    const { messages, running } = await openChat(id, service.at("10:01"));
    assert.deepEqual([running, messages.length, messages.at(-1).failed], [false, 4, true]);
  }
});

test("stores each message on its own, and sends to a chat whose reply was never opened", async () => {
  const service = chatService();
  const { id } = await sendChat(ask("First"), service.at("09:00"));
  service.reply = completed("x".repeat(30_000));
  await sendChat(ask("Second", id), service.at("09:01"));

  assert.deepEqual([...service.items.keys()], [id, `${id}:0`, `${id}:1`, `${id}:2`]);
  assert.equal(service.items.get(id).messages, undefined);
  const { messages } = await service.at("09:01").chats.read(id);
  assert.deepEqual(messages.map(({ text }) => text.length), [5, 30_000, 6]);
});

test("rejects a malformed message or chat ID", () => {
  for (const bad of [{ message: "" }, { timeZone: "Mars/Base" }, { chatId: "../x" }]) {
    assert.throws(() => parseChat({ message: "Hi", timeZone: "UTC", ...bad }),
      (error) => error.status === 400, JSON.stringify(bad));
  }
});

const ask = (message, chatId) => parseChat({ message, timeZone: "Australia/Sydney", ...(chatId && { chatId }) });
const completed = (text) => ({ status: "completed", output: [{ content: [{ type: "output_text", text }] }] });

// The agent service and the chats container, both kept in memory, with the queue.
function chatService() {
  const items = new Map();
  let version = 0;
  const put = (item) => items.set(item.id, { ...structuredClone(item), _etag: String(++version) });
  const container = {
    item: (id) => ({ read: async () => ({ resource: structuredClone(items.get(id)) }) }),
    items: {
      query: ({ parameters }) => ({
        fetchAll: async () => ({ resources: structuredClone([...items.values()]
          .filter((item) => item.chatId === parameters[0].value).sort((a, b) => a.position - b.position)) }),
      }),
      // All or nothing, as Cosmos DB's transactional batch is.
      batch: async (operations) => {
        const stale = operations.some((each) => each.ifMatch && items.get(each.id)._etag !== each.ifMatch);
        if (!stale) operations.forEach(({ resourceBody }) => put(resourceBody));
        return { result: operations.map(({ ifMatch }) => ({ statusCode: stale ? (ifMatch ? 412 : 424) : 200 })) };
      },
    },
  };
  const service = { sent: [], actions: [], reply: undefined, refuse: false, items };
  let runs = 0;
  const fetch = async (url, init) => {
    if (init.method === "GET") return Response.json({ id: `caresp_${runs}`, agent_session_id: "s1", ...service.reply });
    const body = JSON.parse(init.body);
    if (service.refuse && body.agent_session_id) return new Response(null, { status: 404 });
    service.sent.push({ url, body });
    return Response.json({ id: `caresp_${++runs}`, status: "queued", agent_session_id: "s1" });
  };
  const chats = chatStoreIn(container);
  const queue = {
    read: async (id) => service.actions.find((action) => action.id === id),
    proposals: async (_, since, until) =>
      service.actions.filter(({ createdAt }) => createdAt >= since && createdAt <= until),
  };
  service.at = (time) => ({ chats, queue, now: new Date(`2026-12-26T${time}:00Z`),
    agent: () => ({ endpoint: "https://agent.example/openai", token: async () => "token", fetch }) });
  return service;
}
