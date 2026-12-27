const test = require("node:test");
const assert = require("node:assert/strict");
const { providers, douyin } = require("../tools/social-gateway/providers.js");
const { authorizeURL } = require("../src/helm-social-official.js");

const origin = "https://service.example";
const host = "https://open.douyin.com";
const state = "a".repeat(64);
const subject = "example-fans-user";
const nickname = "分享号 👩‍💻";
const now = 1700000000000;
const clientKey = "mock-client";
const clientSecret = "mock-secret";
const credentials = { access: "mock-access", refresh: "mock-refresh", expires: now + 3600000 };
const scope = "user_info,fans.data.bind";
const token = (overrides = {}) => ({ data: {
  error_code: 0, open_id: subject, scope, access_token: credentials.access, refresh_token: credentials.refresh,
  expires_in: 3600, ...overrides
} });
const profile = (overrides = {}) => ({ data: { error_code: "0", open_id: subject, nickname, ...overrides } });
const stats = total => ({ data: { error_code: "0", fans_data: {
  all_fans_num: total, age_distributions: [{ item: "skip", value: 23 }], unknown: "not-for-export"
} }, extra: { error_code: 0 } });
function fixture(...answers) {
  const calls = [];
  const request = async (url, opts) => {
    calls.push({ url, ...opts });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const api = douyin({ clientKey, clientSecret, request, now: () => now });
  return { calls, exchange: () => api.exchange({ code: "test+code" }),
    metrics: (opts = {}) => api.metrics({ subject, credentials, ...opts }) };
}

test("operators activate only configured providers and both authorize links satisfy the plugin's checks", () => {
  assert.deepEqual(providers({}), {});
  assert.deepEqual(providers({ HELM_DOUYIN_CLIENT_KEY: clientKey, HELM_BILI_CLIENT_SECRET: clientSecret }), {});
  const config = { HELM_DOUYIN_CLIENT_KEY: clientKey, HELM_DOUYIN_CLIENT_SECRET: clientSecret,
    HELM_BILI_CLIENT_ID: "test-id", HELM_BILI_CLIENT_SECRET: "mock-bili" };
  const api = providers(config);
  assert.equal(api.bilibili.archives, false);
  assert.equal(providers({ ...config, HELM_BILI_ARCHIVES: "1" }).bilibili.archives, true);
  assert.deepEqual(Object.keys(api).sort(), ["bilibili", "douyin"]);
  for (const [provider, adapter] of Object.entries(api)) {
    const redirectUri = origin + "/oauth/callback/" + provider;
    const url = adapter.authorize({ state, redirectUri });
    assert.equal(authorizeURL(origin, provider, { url, state }), url);
    assert.doesNotMatch(url, /mock-secret|mock-bili|access_token|refresh_token/);
    assert.throws(() => adapter.authorize({ state, redirectUri: "http://service.example" }), /invalid/);
    if (provider === "douyin") {
      assert.equal(new URL(url).searchParams.get("scope"), scope);
      assert.equal(new URL(url).searchParams.get("client_key"), clientKey);
    }
  }
});

test("Douyin exchange uses official form endpoints and projects only the authorized nickname and identifier", async () => {
  const f = fixture(token(), profile({ avatar: "private", union_id: "unused" }));
  assert.deepEqual(await f.exchange(), { subject, nickname, credentials });
  assert.deepEqual(f.calls.map(r => r.url), [host + "/oauth/access_token/", host + "/oauth/userinfo/"]);
  for (const r of f.calls) {
    assert.equal(r.method, "POST");
    assert.equal(r.headers["content-type"], "application/x-www-form-urlencoded");
  }
  assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[0].body)),
    { client_key: clientKey, client_secret: clientSecret, grant_type: "authorization_code", code: "test+code" });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[1].body)),
    { access_token: credentials.access, open_id: subject });
});

test("partial scopes, invalid token times, mismatched identity and invalid display names stop the exchange", async () => {
  for (const missing of ["", "user_info", "fans.data.bind", "user_info,fans.data.bind.extra", null]) {
    const f = fixture(token({ scope: missing }), profile());
    await assert.rejects(f.exchange(), { code: "scope" });
    assert.equal(f.calls.length, 1);
  }
  for (const fields of [
    { refresh_token: " " }, { access_token: "a\nb" }, { open_id: "" }, { access_token: "x".repeat(4097) },
    { expires_in: 0 }, { expires_in: "1e308" }, { expires_in: 1e308 }, { expires_in: true }, { expires_in: 0.1 }
  ]) {
    const f = fixture(token(fields), profile());
    await assert.rejects(f.exchange(), { code: "unavailable" });
    assert.equal(f.calls.length, 1);
  }
  for (const fields of [{ open_id: "other" }, { nickname: " " }, { nickname: "x\nb" }, { nickname: null }]) {
    await assert.rejects(fixture(token(), profile(fields)).exchange(), { code: "denied" });
  }
});

test("fan snapshots keep only the count, encode the authorized subject once and reject defaults during warm-up", async () => {
  const f = fixture(stats(101));
  const id = "test+subject&example";
  assert.deepEqual(await f.metrics({ subject: id }), { values: { 粉丝数: 101 } });
  assert.deepEqual(f.calls, [{
    url: host + "/api/douyin/v1/user/fans_data/?open_id=" + encodeURIComponent(id), method: "GET",
    headers: { "access-token": credentials.access, "content-type": "application/json" }
  }]);
  for (const n of [undefined, 0, 1, 100, 101.1, "102", null, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(fixture(stats(n)).metrics(), { code: "unavailable" });
  }
});

test("refresh checkpoints precede the fan request and cannot transfer credentials between accounts", async () => {
  const old = { ...credentials, expires: now + 300000 };
  const rotated = token({ scope: "fans.data.bind user_info", access_token: "next", refresh_token: "latest" });
  const f = fixture(rotated, { data: { error_code: 28003017 } });
  let saved, callsWhenSaved;
  await assert.rejects(f.metrics({ credentials: old, saveCredentials: async c => {
    await Promise.resolve();
    saved = c;
    callsWhenSaved = f.calls.length;
  } }), { code: "busy" });
  assert.equal(callsWhenSaved, 1);
  assert.deepEqual(saved, { access: "next", refresh: "latest", expires: credentials.expires });
  assert.equal(f.calls[0].url, host + "/oauth/refresh_token/");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[0].body)),
    { client_key: clientKey, grant_type: "refresh_token", refresh_token: old.refresh });
  assert.equal(f.calls[1].headers["access-token"], saved.access);
  for (const [fields, code] of [[{ open_id: "other" }, "denied"], [{ scope: "user_info" }, "scope"]]) {
    const g = fixture(token(fields), stats(1000));
    let touched = false;
    await assert.rejects(g.metrics({ credentials: old, saveCredentials: async () => { touched = true; } }), { code });
    assert.equal(touched, false);
    assert.equal(g.calls.length, 1);
  }
  const fallback = fixture(token({ access_token: "next", refresh_token: undefined }), stats(999));
  assert.deepEqual(await fallback.metrics({ credentials: old }),
    { credentials: { ...credentials, access: "next" }, values: { 粉丝数: 999 } });
});

test("error envelopes and transport failures never leak upstream messages or token material", async () => {
  for (const [answer, code] of [
    [null, "unavailable"], [{ data: { fans_data: { all_fans_num: 150 } } }, "unavailable"],
    [{ ...stats(999), err_no: 10010 }, "expired"], [{ ...stats(999), error_code: 28001008 }, "expired"],
    [{ ...stats(999), extra: { error_code: 28001016 } }, "scope"],
    [{ data: { error_code: 10004, description: credentials.access } }, "scope"],
    [new Error(credentials.access), "unavailable"], [Object.assign(new Error(credentials.refresh), { code: "busy" }), "busy"]
  ]) {
    await assert.rejects(fixture(answer).metrics(), err => err.code === code && err.message === code && !err.cause);
  }
  await assert.rejects(fixture(new Error(clientSecret)).exchange(), { message: "unavailable" });
});
