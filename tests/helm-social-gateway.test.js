const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { createHandler } = require("../tools/social-gateway/server.js");

const origin = "https://operator.example";
const hex = () => crypto.randomBytes(32).toString("hex");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");

function fixture(t, provider = "douyin") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helm-social-gateway-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const verifier = hex(), platformKey = hex();
  const challenge = sha(verifier);
  let ts = 1700000000000;
  const uri = origin + "/oauth/callback/" + provider;
  const api = {
    authorize({ state, redirectUri }) {
      assert.equal(redirectUri, uri);
      const base = provider === "bilibili" ? "https://account.bilibili.com/pc/account-pc/auth/oauth" :
        "https://open.douyin.com/platform/oauth/connect/";
      return base + "?state=" + state;
    },
    async exchange({ code, redirectUri }) {
      assert.equal(code, "mock-code");
      assert.equal(redirectUri, uri);
      return { subject: "subject-a", nickname: "演示账号", credentials: { token: platformKey }, extra: platformKey };
    },
    async metrics({ subject, credentials }) {
      assert.equal(subject, "subject-a");
      assert.equal(credentials.token, platformKey);
      return { values: { "粉丝数": 123, "播放量": 0 }, credentials: { token: "rotated" }, extra: platformKey };
    }
  };
  const options = { origin, dir, key: hex(), providers: { douyin: api, bilibili: api }, now: () => ts };
  let handle = createHandler(options);
  async function request(url, body, token, headers = {}) {
    const get = body === undefined;
    const req = Readable.from(get ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = get ? "GET" : "POST";
    req.headers = { "content-type": "application/json", host: "other.example", ...headers };
    if (token) req.headers.authorization = "Bearer " + token;
    req.url = url;
    const res = {
      headers: {}, statusCode: 200,
      setHeader(k, v) { this.headers[k] = v; },
      end(value) { this.value = value; }
    };
    await handle(req, res);
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.equal(res.headers["Referrer-Policy"], "no-referrer");
    assert.ok(!res.value.includes(platformKey));
    if (get) {
      assert.ok(!res.value.includes("mock-code"));
      return res.statusCode;
    }
    const result = JSON.parse(res.value);
    assert.equal(result.error ? res.statusCode >= 400 : res.statusCode === 200, true);
    return result;
  }
  const start = () => request("/v1/start", { provider, challenge, redirectUri: "https://other.example" });
  const callback = (state, params = "code=mock-code") => request("/oauth/callback/" + provider + "?state=" + state + "&" + params);
  const claim = state => request("/v1/claim", { provider, state, verifier });
  const metrics = token => request("/v1/metrics", { provider }, token);
  const disconnect = token => request("/v1/disconnect", { provider }, token);
  async function pair() {
    const { state } = await start();
    assert.equal(await callback(state), 200);
    return claim(state);
  }
  return {
    api, dir, provider, request, start, callback, claim, pair, metrics, disconnect, options, verifier, platformKey,
    restart: () => { handle = createHandler(options); },
    advance: ms => { ts += ms; }
  };
}

test("only the initiating verifier can claim one account, once, after a one-time callback", async t => {
  const f = fixture(t);
  const { url, state } = await f.start();
  assert.match(state, /^[a-f0-9]{64}$/);
  assert.equal(new URL(url).searchParams.get("state"), state);
  assert.deepEqual(await f.claim(state), { pending: true });
  assert.equal(await f.request("/oauth/callback/bilibili?state=" + state + "&code=mock-code"), 401);
  assert.equal(await f.callback(state, "code=mock-code&state=another"), 400);
  assert.equal(await f.callback(state), 200);
  assert.equal(await f.callback(state), 401);
  assert.deepEqual(await f.request("/v1/claim", { provider: f.provider, verifier: hex(), state }), { error: "denied" });
  assert.deepEqual(fs.readdirSync(f.dir), []);
  const { token, ...info } = await f.claim(state);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.deepEqual(info, { subject: "subject-a", nickname: "演示账号" });
  assert.deepEqual(await f.claim(state), { error: "expired" });
  assert.deepEqual(fs.readdirSync(f.dir), [sha(token) + ".session"]);
  const data = fs.readFileSync(path.join(f.dir, sha(token) + ".session"));
  for (const word of [token, f.platformKey, f.verifier, state, info.subject, info.nickname]) assert.ok(!data.includes(word));
});

test("expired or denied states and upstream errors are terminal and reveal no private details", async t => {
  const f = fixture(t);
  const a = await f.start();
  f.advance(300000);
  assert.equal(await f.callback(a.state), 401);
  assert.deepEqual(await f.claim(a.state), { error: "expired" });
  const b = await f.start();
  assert.equal(await f.callback(b.state, "error=access_denied"), 401);
  assert.deepEqual(await f.claim(b.state), { error: "denied" });
  for (const code of ["scope", "unknown"]) {
    const { state } = await f.start();
    f.api.exchange = async () => { throw Object.assign(new Error(f.platformKey), { code }); };
    assert.equal(await f.callback(state), code === "scope" ? 403 : 503);
    assert.deepEqual(await f.claim(state), { error: code === "scope" ? "scope" : "unavailable" });
    assert.deepEqual(await f.claim(state), { error: "expired" });
  }
  assert.deepEqual(fs.readdirSync(f.dir), []);
});

test("only allowlisted integer metrics leave the gateway and rotated credentials survive restart", async t => {
  const f = fixture(t);
  const { token } = await f.pair();
  assert.deepEqual(await f.request("/v1/metrics", { provider: "bilibili" }, token), { error: "expired" });
  assert.deepEqual(await f.metrics(token), { subject: "subject-a", values: { "粉丝数": 123, "播放量": 0 } });
  f.restart();
  f.api.metrics = async ({ credentials }) => {
    assert.equal(credentials.token, "rotated");
    return { values: { "点赞量": 4 } };
  };
  assert.deepEqual(await f.metrics(token), { subject: "subject-a", values: { "点赞量": 4 } });
  for (const values of [{ "点赞量": -1 }, { "播放量": 5.1 }, { "粉丝数": "5" }, { secret: 100 }, {}]) {
    f.api.metrics = async () => ({ values });
    assert.deepEqual(await f.metrics(token), { error: "unavailable" });
  }
  assert.deepEqual(await f.disconnect(token), { ok: true });
  assert.deepEqual(await f.metrics(token), { error: "expired" });
});

test("concurrent disconnect cancels an in-flight refresh and prevents session resurrection", async t => {
  const f = fixture(t);
  const { token } = await f.pair();
  let start, release;
  const entered = new Promise(resolve => { start = resolve; });
  const result = new Promise(resolve => { release = resolve; });
  f.api.metrics = async () => { start(); return result; };
  const inFlight = f.metrics(token);
  await entered;
  assert.deepEqual(await f.metrics(token), { error: "busy" });
  assert.deepEqual(await f.disconnect(token), { ok: true });
  release({ values: { "投币量": 3 }, credentials: { token: "rotated" } });
  assert.deepEqual(await inFlight, { error: "expired" });
  assert.deepEqual(fs.readdirSync(f.dir), []);
});

test("reject unsafe config, oversized requests, untrusted routes, and excessive starts", async t => {
  const f = fixture(t);
  for (const changes of [{ origin: "http://example.org" }, { origin: origin + "/path" }, { key: "x" }, { dir: "local" }]) {
    assert.throws(() => createHandler({ ...f.options, ...changes }));
  }
  assert.deepEqual(await f.request("/v1/metrics", { provider: f.provider }), { error: "denied" });
  assert.deepEqual(await f.request("/v1/start", { provider: "__proto__", challenge: hex() }), { error: "invalid" });
  assert.deepEqual(await f.request("/v1/start", { data: "x".repeat(4096) }), { error: "invalid" });
  assert.deepEqual(await f.request("/v1/start", {}, null, { "content-type": "text/plain" }), { error: "invalid" });
  for (let i = 0; i < 60; i++) assert.ok((await f.start()).state);
  assert.deepEqual(await f.start(), { error: "busy" });
  f.advance(60000);
  assert.ok((await f.start()).state);
});

test("Bilibili work insights require the original consent and copy allowed fields only", async t => {
  const f = fixture(t, "bilibili");
  assert.equal((await f.start()).archives, false);
  const first = await f.pair();
  f.api.archives = true;
  assert.deepEqual(await f.metrics(first.token), { error: "scope" });
  assert.equal((await f.start()).archives, true);
  const { token } = await f.pair();
  const post = { externalId: "BV123", title: "课堂笔记 👩‍💻", publishedAt: "2026-03-02T04:00:00.000Z", values: { "点赞量": 0 } };
  const values = { "粉丝数": 0 };
  f.api.metrics = async () => ({ values, posts: [{ ...post, extra: f.platformKey }] });
  assert.deepEqual(await f.metrics(token), { subject: "subject-a", values, posts: [post] });
  for (const posts of [
    [{ ...post, title: "标题\n错误" }], [{ ...post, title: "x".repeat(301) }], [{ ...post, externalId: "other" }],
    [{ ...post, publishedAt: "2026-03-03" }], [{ ...post, values }], [post, post], Array(11).fill(post)
  ]) {
    f.api.metrics = async () => ({ values, posts });
    assert.deepEqual(await f.metrics(token), { error: "unavailable" });
  }
  f.api.archives = false;
  assert.deepEqual(await f.metrics(token), { error: "scope" });
  assert.deepEqual(await f.disconnect(token), { ok: true });
});

test("a proactive rotation survives later upstream errors, but the callback cannot write after completion", async t => {
  const f = fixture(t);
  const { token } = await f.pair();
  let save;
  f.api.metrics = async ({ saveCredentials }) => {
    save = saveCredentials;
    await saveCredentials({ token: "next" });
    throw Object.assign(new Error(f.platformKey), { code: "busy" });
  };
  assert.deepEqual(await f.metrics(token), { error: "busy" });
  await assert.rejects(save({ token: "stale" }), /expired/);
  f.restart();
  f.api.metrics = async ({ credentials, saveCredentials }) => {
    assert.equal(credentials.token, "next");
    await saveCredentials({ token: "updated" });
    assert.deepEqual(await f.disconnect(token), { ok: true });
    await saveCredentials({ token: "stale" });
    return { values: { "粉丝数": 5 } };
  };
  assert.deepEqual(await f.metrics(token), { error: "expired" });
  assert.deepEqual(fs.readdirSync(f.dir), []);
});
