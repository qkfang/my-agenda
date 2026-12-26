import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicClientApplication } from "@azure/msal-node";
import { connect, createClient, finishSignIn, getAccessToken, startSignIn } from "../dist/auth.js";

const clientId = "11111111-1111-1111-1111-111111111111";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function memoryFile(text) {
  return { text, writes: 0, async read() { return this.text; }, async write(value) { this.text = value; this.writes++; } };
}

// Real MSAL client with only Microsoft's HTTP endpoints replaced.
function msal(tokenResponse) {
  const requests = [];
  const authority = "https://login.microsoftonline.com/consumers";
  const client = new PublicClientApplication({
    auth: {
      clientId, authority,
      authorityMetadata: JSON.stringify({
        authorization_endpoint: `${authority}/oauth2/v2.0/authorize`,
        token_endpoint: `${authority}/oauth2/v2.0/token`,
        issuer: "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0",
        jwks_uri: `${authority}/discovery/v2.0/keys`,
      }),
      cloudDiscoveryMetadata: JSON.stringify({ tenant_discovery_endpoint: "", metadata: [{
        preferred_network: "login.microsoftonline.com", preferred_cache: "login.windows.net",
        aliases: ["login.microsoftonline.com", "login.windows.net"],
      }] }),
    },
    system: { networkClient: {
      sendGetRequestAsync: async () => { throw new Error("unexpected GET"); },
      sendPostRequestAsync: async (url, options) => {
        const form = new URLSearchParams(options.body);
        requests.push({ url, form });
        return { headers: {}, ...tokenResponse(form) };
      },
    } },
  });
  return { client, requests };
}

const tokens = (suffix, expiresIn, nonce) => ({ status: 200, body: {
  token_type: "Bearer", scope: "https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.Read",
  expires_in: expiresIn, ext_expires_in: expiresIn,
  access_token: `access-${suffix}`, refresh_token: `refresh-${suffix}`,
  client_info: encode({ uid: "user", utid: "9188040d-6c67-4c5b-b112-36a304b66dad" }),
  id_token: `${encode({ alg: "none" })}.${encode({ aud: clientId, sub: "s", oid: "user", nonce,
    tid: "9188040d-6c67-4c5b-b112-36a304b66dad", preferred_username: "me@hotmail.com",
    iss: "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0" })}.x`,
} });

async function signIn(file, expiresIn) {
  let authorize;
  const { client, requests } = msal(() => tokens("1", expiresIn, authorize.searchParams.get("nonce") ?? undefined));
  const username = await connect(client, file, async (url) => {
    authorize = new URL(url);
    const body = new URLSearchParams({ code: "auth-code", state: authorize.searchParams.get("state") });
    assert.equal(authorize.searchParams.get("response_mode"), "form_post");
    setTimeout(() => fetch(authorize.searchParams.get("redirect_uri"), { method: "POST", body }).catch(() => {}), 50);
  });
  return { authorize, requests, username };
}

test("sign-in uses the consumers authority, PKCE and no send permission, without a secret", async () => {
  const file = memoryFile();
  const { authorize, requests, username } = await signIn(file, 3600);
  assert.equal(username, "me@hotmail.com");
  assert.ok(authorize.href.startsWith("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?"));
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.equal(new URL(authorize.searchParams.get("redirect_uri")).hostname, "localhost");
  const scope = authorize.searchParams.get("scope");
  for (const name of ["Mail.Read", "Calendars.Read", "Mail.ReadWrite", "Calendars.ReadWrite", "offline_access"]) {
    assert.ok(scope.split(" ").some((item) => item.endsWith(name)), name);
  }
  assert.ok(!/Send/.test(scope));
  assert.ok(requests[0].form.get("code_verifier"));
  assert.equal(requests[0].form.get("client_secret"), null);
  assert.ok(file.text.includes("refresh-1"));
});

test("a sign-in from the web app uses PKCE, returns the code in the fragment and saves the tokens", async () => {
  const redirectUri = "https://web.example/";
  const { client, requests } = msal(() => tokens("1", 3600));
  const { url, state, verifier } = await startSignIn(client, redirectUri, "me@hotmail.com");
  const query = new URL(url).searchParams;
  assert.deepEqual(
    ["redirect_uri", "response_mode", "code_challenge_method", "state", "login_hint"].map((name) => query.get(name)),
    [redirectUri, "fragment", "S256", state, "me@hotmail.com"],
  );
  assert.equal(query.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));
  assert.ok(query.get("scope").split(" ").some((scope) => scope.endsWith("Mail.ReadWrite")));

  const file = memoryFile();
  const reply = { code: "auth-code", verifier, redirectUri };
  assert.equal(await finishSignIn(client, file, reply, "ME@hotmail.com"), "me@hotmail.com");
  assert.equal(requests[0].form.get("code_verifier"), verifier);
  assert.ok(file.text.includes("refresh-1"));
});

test("a web sign-in saves nothing for another account or a refused code", async () => {
  const reply = { code: "auth-code", verifier: "v".repeat(43), redirectUri: "http://localhost:8080/" };
  const file = memoryFile();

  await assert.rejects(finishSignIn(msal(() => tokens("1", 3600)).client, file, reply, "other@hotmail.com"),
    (error) => error.status === 409 && /other@hotmail.com/.test(error.message));
  const refused = msal(() => ({ status: 400, body: { error: "invalid_grant", error_description: "private" } }));
  await assert.rejects(finishSignIn(refused.client, file, reply),
    (error) => error.status === 400 && !error.message.includes("private"));
  assert.equal(file.writes, 0);
});

test("reuses a valid token, and refreshes and saves an expired one", async () => {
  const valid = memoryFile();
  await signIn(valid, 3600);
  const idle = msal(() => assert.fail("must not refresh"));
  assert.deepEqual(await getAccessToken(idle.client, valid, "home"), { token: "access-1", address: "me@hotmail.com" });
  assert.equal(valid.writes, 1);

  const expired = memoryFile();
  await signIn(expired, 1);
  const { client, requests } = msal(() => tokens("2", 3600));
  assert.equal((await getAccessToken(client, expired, "home")).token, "access-2");
  assert.equal(requests[0].form.get("refresh_token"), "refresh-1");
  assert.ok(expired.text.includes("refresh-2"));
});

test("asks for a new sign-in when there is none or Microsoft rejects the refresh token", async () => {
  await assert.rejects(getAccessToken(createClient({ clientId, provider: "outlook" }), memoryFile(), "home"),
    (error) => error.status === 409 && /Sign in on the Control plane/.test(error.message));
  const file = memoryFile();
  await signIn(file, 1);
  const before = file.text;
  const { client } = msal(() => ({ status: 400, body: {
    error: "invalid_grant", error_description: "AADSTS70000: The grant is expired.", error_codes: [70000] } }));
  await assert.rejects(getAccessToken(client, file, "home"),
    (error) => error.status === 409 && /expired or was revoked/.test(error.message));
  assert.equal(file.text, before);
});
