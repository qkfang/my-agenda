import assert from "node:assert/strict";
import { test } from "node:test";
import {
  connectGoogle, finishGoogleSignIn, getGoogleToken, parseWebClient, pullGoogle, pullGoogleSpam, startGoogleSignIn,
} from "../dist/google.js";
import { googleWriter } from "../dist/googleWriter.js";

const now = new Date("2026-12-26T00:00:00Z");
const encode = (text) => Buffer.from(text).toString("base64url");

function memoryFile(text) {
  return { text, async read() { return this.text; }, async write(value) { this.text = value; } };
}

test("signs in with PKCE and no send scope, then refreshes with the saved secret", async () => {
  const file = memoryFile();
  const forms = [];
  const fakeFetch = async (url, init) => {
    if (!String(url).includes("/token")) return Response.json({ emailAddress: "me@gmail.com" });
    forms.push(init.body);
    return Response.json({ access_token: `access-${forms.length}`, refresh_token: "refresh" });
  };
  let authorize;
  const address = await connectGoogle("client", "secret", file, async (url) => {
    authorize = new URL(url);
    const redirect = new URL(authorize.searchParams.get("redirect_uri"));
    redirect.search = new URLSearchParams({ code: "code", state: authorize.searchParams.get("state") });
    setTimeout(() => fetch(redirect).catch(() => {}), 20);
  }, { fetch: fakeFetch });

  assert.equal(address, "me@gmail.com");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.ok(!/send|compose|mail\.google\.com\/$/.test(authorize.searchParams.get("scope")));
  assert.ok(forms[0].get("code_verifier"));
  assert.deepEqual(await getGoogleToken("client", file, "mail", { fetch: fakeFetch }),
    { token: "access-2", address: "me@gmail.com" });
  assert.deepEqual([forms[1].get("refresh_token"), forms[1].get("client_secret")], ["refresh", "secret"]);
});

test("asks to connect again when there is no sign-in or Google rejects it", async () => {
  await assert.rejects(getGoogleToken("client", memoryFile(), "mail"), (error) => error.status === 409);
  const file = memoryFile(JSON.stringify({ address: "a", clientSecret: "s", refreshToken: "r" }));
  await assert.rejects(getGoogleToken("client", file, "mail",
    { fetch: async () => Response.json({ error: "invalid_grant" }, { status: 400 }) }),
  (error) => error.status === 409 && /Control plane/.test(error.message));
});

test("a web sign-in saves tokens only for the expected account with every permission", async () => {
  const redirectUri = "https://example.net/";
  const { url, state, verifier } = startGoogleSignIn("client", redirectUri);
  const query = new URL(url).searchParams;
  assert.deepEqual([query.get("redirect_uri"), query.get("state"), query.get("access_type")],
    [redirectUri, state, "offline"]);

  let scope = query.get("scope");
  const fakeFetch = async (input) => String(input).includes("/token")
    ? Response.json({ access_token: "access", refresh_token: "refresh", scope })
    : Response.json({ emailAddress: "me@gmail.com" });
  const file = memoryFile();
  const finish = (expected) => finishGoogleSignIn("client", "secret", file,
    { code: "code", verifier, redirectUri }, expected, { fetch: fakeFetch });

  await assert.rejects(finish("other@gmail.com"), (error) => error.status === 409);
  scope = scope.split(" ")[0];
  await assert.rejects(finish(), (error) => error.status === 400);
  assert.equal(file.text, undefined);
  scope = query.get("scope");
  assert.equal(await finish("ME@gmail.com"), "me@gmail.com");
  assert.equal(JSON.parse(file.text).refreshToken, "refresh");
});

test("a Gmail calendar without email signs in and pulls with only the calendar", async () => {
  const redirectUri = "https://example.net/";
  const { url, verifier } = startGoogleSignIn("client", redirectUri, undefined, ["Calendar"]);
  const scope = new URL(url).searchParams.get("scope");
  assert.match(scope, /^openid email \S+calendar\.readonly \S+calendar\.events$/);

  const asked = [];
  const fakeFetch = async (input) => {
    asked.push(String(input));
    if (String(input).includes("/token")) return Response.json({ access_token: "a", refresh_token: "r", scope });
    return Response.json(String(input).includes("userinfo") ? { email: "me@gmail.com" } : { items: [] });
  };
  assert.equal(await finishGoogleSignIn("client", "secret", memoryFile(), { code: "c", verifier, redirectUri },
    undefined, { fetch: fakeFetch }, ["Calendar"]), "me@gmail.com");
  await pullGoogle("a", { now, fetch: fakeFetch }, undefined, { email: false, calendar: true });
  assert.ok(!asked.some((each) => each.includes("gmail.googleapis.com")));
});

test("takes only a web application client for web sign-ins", () => {
  assert.deepEqual(parseWebClient('{"web":{"client_id":"a","client_secret":"b"}}'), { clientId: "a", clientSecret: "b" });
  for (const json of ['{"installed":{"client_id":"a","client_secret":"b"}}', "not json"]) {
    assert.throws(() => parseWebClient(json), (error) => error.status === 500);
  }
});

test("reads an email's HTML on demand, with its attached images embedded", async () => {
  const calls = [];
  const fakeFetch = async (input, init) => {
    const url = new URL(input);
    calls.push(url.pathname.split("/messages/")[1]);
    if (url.pathname.endsWith("/attachments/a1")) return Response.json({ data: encode("PNG") });
    if (url.pathname.endsWith("/m2")) return Response.json({ payload: { mimeType: "text/plain" } });
    const image = (contentId, mimeType, attachmentId) => ({ mimeType, filename: "f",
      headers: [{ name: "Content-ID", value: contentId }], body: { attachmentId, size: 3 } });
    return Response.json({ payload: { parts: [
      { mimeType: "text/html", body: { data: encode('<img src="cid:logo@x"><img src="cid:other">') } },
      image("<logo@x>", "image/png", "a1"), image("<unused>", "image/png", "a2"), image("<other>", "text/html", "a3"),
    ] } });
  };
  const original = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  try {
    const writer = googleWriter("token");
    assert.equal(await writer.html("m1"),
      `<img src="data:image/png;base64,${Buffer.from("PNG").toString("base64")}"><img src="cid:other">`);
    assert.deepEqual(calls, ["m1", "m1/attachments/a1"]);
    assert.equal(await writer.html("m2"), undefined);
  } finally {
    globalThis.fetch = original;
  }
});

test("a Gmail spam pull asks for spam, which Gmail otherwise leaves out", async () => {
  const lists = [];
  const spam = await pullGoogleSpam("token", { now, fetch: async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/labels")) return Response.json({ labels: [] });
    if (url.pathname.endsWith("/messages")) {
      lists.push(url);
      return Response.json({ messages: [{ id: "s1" }] });
    }
    return Response.json({ id: "s1", internalDate: "1798192800000", labelIds: ["SPAM"], payload: {} });
  } });

  assert.deepEqual(["labelIds", "includeSpamTrash"].map((name) => lists[0].searchParams.get(name)), ["SPAM", "true"]);
  assert.deepEqual(spam.emails.map((email) => [email.id, email.folder.name]), [["s1", "Spam"]]);
});

test("maps Gmail messages and Google Calendar events to the shared snapshot shape", async () => {
  const headers = (values) => Object.entries(values).map(([name, value]) => ({ name, value }));
  const snapshot = await pullGoogle("token", { now, fetch: async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/labels")) {
      return Response.json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" },
        { id: "Label_1", name: "Travel", type: "user" }] });
    }
    if (url.pathname.endsWith("/messages")) {
      return url.searchParams.has("pageToken")
        ? Response.json({ messages: [{ id: "m2" }] })
        : Response.json({ messages: [{ id: "m1" }], nextPageToken: "2" });
    }
    if (url.pathname.endsWith("/messages/m1")) {
      return Response.json({ id: "m1", internalDate: "1798192800000", labelIds: ["INBOX", "UNREAD", "STARRED", "Label_1"],
        payload: {
        headers: headers({ Subject: "Hi", From: '"Lee, Ann" <ann@example.com>', To: "bob@example.com, Cat <c@x.com>" }),
        parts: [{ mimeType: "text/html", body: { data: encode("<p>Hello &amp; bye</p><style>p{}</style>") } },
          { mimeType: "application/pdf", filename: "a.pdf" }],
      } });
    }
    if (url.pathname.endsWith("/messages/m2")) {
      return Response.json({ id: "m2", internalDate: "1798192800000",
        payload: { mimeType: "text/plain", body: { data: encode("Plain") } } });
    }
    if (url.pathname.endsWith("/calendarList")) return Response.json({ items: [{ id: "c1", summary: "Home" }] });
    return Response.json({ items: [
      { id: "e1", summary: "Trip", start: { date: "2026-12-28" }, end: { date: "2026-12-29" } },
      { id: "e2", start: { dateTime: "2026-12-27T11:00:00+11:00" }, end: { dateTime: "2026-12-27T12:00:00+11:00" } },
    ] });
  } });

  const [first, second] = snapshot.emails;
  assert.deepEqual(first.from, { name: "Lee, Ann", address: "ann@example.com" });
  assert.deepEqual(first.to.map((entry) => entry.address), ["bob@example.com", "c@x.com"]);
  assert.deepEqual([first.body, first.isRead, first.hasAttachments], ["Hello & bye", false, true]);
  assert.deepEqual([first.categories, first.isFlagged], [["Travel"], true]);
  assert.equal(second.body, "Plain");
  const [trip, meeting] = snapshot.calendars[0].events;
  assert.deepEqual([trip.id, trip.start, trip.isAllDay], ["c1/e1", "2026-12-28T00:00:00Z", true]);
  assert.equal(meeting.start, "2026-12-27T00:00:00Z");
});
