const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { bilibili } = require("../tools/social-gateway/bilibili.js");

const MS = Date.parse("2026-01-02T10:00:00Z");
const SEC = MS / 1000;
const BASE = "https://member.bilibili.com/arcopen/fn/";
const TOKEN = "https://api.bilibili.com/x/account-oauth2/v1/";
const ID = "example-app";
const SECRET = "example-signing-secret";
const REDIRECT = "https://example.org/oauth/callback/bilibili";
const SCOPES = ["USER_INFO", "USER_DATA"];
const ALL = [...SCOPES, "ARC_BASE", "ARC_DATA"];
const SUBJECT = "example-openid";
const CREDS = { access: "test-access", refresh: "test-refresh", expires: MS + 86400000 };
const GRANT = BASE + "user/account/scopes";
const ACCOUNT = BASE + "data/user/stat";
const PROFILE = BASE + "user/account/info";
const LIST = BASE + "archive/viewlist?pn=1&ps=10&status=pubed";
const WORK = BASE + "data/arc/stat?resource_id=";
const success = data => ({ code: 0, data });
const grant = (scopes = SCOPES, openid = SUBJECT) => success({ openid, scopes });
const stats = { view: 15, danmaku: 0, reply: 1, favorite: 2, coin: 3, share: 4, like: 5 };
const post = i => ({
  resource_id: "BV" + String(i).padStart(10, "0"), title: "作品 " + i, ptime: SEC - 600,
  addit_info: { state: 0 }, desc: "not for the client"
});
const rotated = { access: "renewed-access", refresh: "renewed-refresh", expires: MS + 172800000 };
const token = c => success({ access_token: c.access, refresh_token: c.refresh, expires_in: c.expires / 1000 });

// Every request terminates here. Never contact an upstream service.
function mock(extra = {}, archives = false) {
  const calls = [];
  const routes = {
    [TOKEN + "token"]: token(CREDS),
    [TOKEN + "refresh_token"]: token(rotated),
    [GRANT]: grant(archives ? ALL : SCOPES),
    [PROFILE]: success({ name: "演示", openid: SUBJECT, face: "not for the client" }),
    [ACCOUNT]: success({ follower: 0, following: 12, arc_passed_total: 10 }),
    ...extra
  };
  const api = bilibili({
    clientId: ID, clientSecret: SECRET, now: () => MS, archives,
    request: async (url, options) => {
      calls.push({ url, ...options });
      const value = routes[url];
      return typeof value === "function" ? value() : value;
    }
  });
  const metrics = (credentials = CREDS, saveCredentials) =>
    api.metrics({ subject: SUBJECT, credentials, saveCredentials });
  return { api, calls, routes, metrics };
}

test("Bilibili PC OAuth uses the registered callback and exposes no client secret or provider token", async () => {
  const { calls, api } = mock();
  const state = "1".repeat(64);
  const url = new URL(api.authorize({ redirectUri: REDIRECT, state }));
  assert.equal(url.origin + url.pathname, "https://account.bilibili.com/pc/account-pc/auth/oauth");
  assert.deepEqual([...url.searchParams], [["client_id", ID], ["gourl", REDIRECT], ["state", state]]);
  for (const redirectUri of ["invalid", "http://example.org/", "https://operator@example.org/", REDIRECT + "#fragment"]) {
    assert.throws(() => api.authorize({ redirectUri, state }), { code: "invalid" });
  }
  const result = await api.exchange({ code: "test-authorization+code", redirectUri: REDIRECT });
  assert.deepEqual(result, { subject: SUBJECT, nickname: "演示", credentials: CREDS });
  assert.deepEqual(calls.map(c => c.url), [TOKEN + "token", PROFILE, GRANT]);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers["content-type"], "application/x-www-form-urlencoded");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)),
    { client_id: ID, client_secret: SECRET, grant_type: "authorization_code", code: "test-authorization+code" });
});

test("signed v2 GET requests use a fresh nonce, empty body hash and a verified per-app identity", async () => {
  const { metrics, calls } = mock();
  assert.deepEqual(await metrics(), { values: { 粉丝数: 0 } });
  assert.deepEqual(calls.map(c => c.url), [GRANT, ACCOUNT]);
  const nonces = new Set();
  for (const { headers, method, body } of calls) {
    assert.equal(method, "GET");
    assert.equal(body, undefined);
    assert.equal(headers["access-token"], CREDS.access);
    assert.equal(headers["content-type"], "application/json");
    assert.equal(headers.accept, "application/json");
    const nonce = headers["x-bili-signature-nonce"];
    assert.ok(nonce && !nonces.has(nonce));
    nonces.add(nonce);
    const expected = [
      "x-bili-accesskeyid:" + ID, "x-bili-content-md5:d41d8cd98f00b204e9800998ecf8427e",
      "x-bili-signature-method:HMAC-SHA256", "x-bili-signature-nonce:" + nonce,
      "x-bili-signature-version:2.0", "x-bili-timestamp:" + SEC
    ].join("\n");
    assert.equal(headers.authorization, crypto.createHmac("sha256", SECRET).update(expected).digest("hex"));
  }
});

test("the provider uses absolute expiry, validates rotation and saves before reading statistics", async () => {
  const old = { ...CREDS, expires: MS + 12 * 60 * 60 * 1000 };
  const { calls, metrics, routes } = mock();
  const saved = [];
  routes[ACCOUNT] = () => { throw new Error("do not forward these credentials"); };
  await assert.rejects(metrics(old, async data => saved.push(data)), { code: "unavailable", message: "unavailable" });
  assert.deepEqual(saved, [rotated]);
  assert.deepEqual(calls.map(c => c.url), [TOKEN + "refresh_token", GRANT, ACCOUNT]);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)), {
    client_id: ID, client_secret: SECRET, grant_type: "refresh_token", refresh_token: old.refresh
  });
  assert.ok(calls.slice(1).every(c => c.headers["access-token"] === rotated.access));
  const next = mock();
  assert.deepEqual(await next.metrics(old), { values: { 粉丝数: 0 }, credentials: rotated });
  const expired = mock();
  await assert.rejects(expired.metrics({ ...CREDS, expires: MS }), { code: "expired" });
  assert.deepEqual(expired.calls, []);
  const mismatched = mock({ [GRANT]: grant(ALL, "another") });
  await assert.rejects(mismatched.metrics(old, c => saved.push(c)), { code: "denied" });
  assert.deepEqual(saved, [rotated]);
  assert.equal(mismatched.calls.length, 2);
});

test("changed subjects, incomplete consent and revoked grants stop before data calls", async () => {
  const changed = mock({ [GRANT]: grant(SCOPES, "unrelated") });
  await assert.rejects(changed.api.exchange({ code: "test" }), { code: "denied" });
  const incomplete = mock({ [TOKEN + "token"]: success({ ...token(CREDS).data, scopes: ["USER_INFO"] }) });
  await assert.rejects(incomplete.api.exchange({ code: "test" }), { code: "scope" });
  assert.equal(incomplete.calls.length, 1);
  for (const [scopes, archives] of [[["USER_DATA"], false], [["USER_INFO"], false], [SCOPES, true], [[...SCOPES, "ARC_BASE"], true]]) {
    const denied = mock({ [GRANT]: grant(scopes) }, archives);
    await assert.rejects(denied.metrics(), { code: "scope" });
    assert.deepEqual(denied.calls.map(c => c.url), [GRANT]);
  }
});

test("only explicitly enabled public archive statistics leave the adapter, capped at ten", async () => {
  const list = Array.from({ length: 12 }, (_, i) => post(i + 1));
  const routes = { [LIST]: success({ list }) };
  for (const row of list) routes[WORK + row.resource_id] = success(stats);
  const { calls, metrics } = mock(routes, true);
  const { posts } = await metrics();
  assert.equal(posts.length, 10);
  assert.equal(calls.filter(c => c.url.startsWith(WORK)).length, 10);
  assert.deepEqual(posts[0], {
    externalId: post(1).resource_id, title: "作品 1", publishedAt: "2026-01-02T09:50:00.000Z",
    values: { 播放量: 15, 弹幕量: 0, 评论量: 1, 收藏量: 2, 投币量: 3, 分享量: 4, 点赞量: 5 }
  });
  assert.ok(!JSON.stringify(posts).includes("not for the client"));
  const disabled = mock({ ...routes, [GRANT]: grant(ALL) });
  assert.deepEqual(await disabled.metrics(), { values: { 粉丝数: 0 } });
  assert.deepEqual(disabled.calls.map(c => c.url), [GRANT, ACCOUNT]);
});

test("duplicate and non-public videos are skipped, invalid or incomplete statistics never yield partial success", async () => {
  const list = [post(1), post(1), { ...post(2), addit_info: { state: -1 } }, { ...post(3), addit_info: null }];
  const { routes, metrics, calls } = mock({ [LIST]: success({ list }), [WORK + post(1).resource_id]: success(stats) }, true);
  assert.equal((await metrics()).posts.length, 1);
  assert.deepEqual(calls.map(c => c.url), [GRANT, ACCOUNT, LIST, WORK + post(1).resource_id]);
  routes[WORK + post(1).resource_id] = success({ ...stats, like: null });
  await assert.rejects(metrics(), { code: "unavailable" });
  routes[LIST] = success({ list: [{ ...post(1), resource_id: "BV1validID&access_token=bad" }] });
  await assert.rejects(metrics(), { code: "unavailable" });
  assert.equal(calls.at(-1).url, LIST);
  for (const follower of [null, undefined, "0", 1.2, -1, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(mock({ [ACCOUNT]: success({ follower }) }).metrics(), { code: "unavailable" });
  }
});

test("Bilibili errors are mapped to actionable gateway codes without forwarding upstream messages", async () => {
  for (const [code, reason] of [[127001, "expired"], [127011, "scope"], [127306, "busy"], [4002, "unavailable"]]) {
    const { metrics } = mock({ [ACCOUNT]: { code, message: "private error detail", data: { follower: 20 } } });
    await assert.rejects(metrics(), { code: reason, message: reason });
  }
  const { metrics } = mock({ [GRANT]: () => { throw Object.assign(new Error("private"), { code: "busy" }); } });
  await assert.rejects(metrics(), { code: "busy", message: "busy" });
});
