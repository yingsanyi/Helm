const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const api = require("../src/helm-social-official.js");
const { commit } = require("../src/helm-social-sync.js");
const { planSync } = require("../src/helm-social-sync-data.js");
const { EMPTY, changesBetween, serialize } = require("../src/helm-social-model.js");
const { createHandler } = require("../tools/social-gateway/server.js");
const { douyin } = require("../tools/social-gateway/providers.js");
const { bilibili } = require("../tools/social-gateway/bilibili.js");

const origin = "https://gateway.example";
const stamp = "2026-04-09";
const random = () => crypto.randomBytes(32).toString("hex");
function fixture(platform = "抖音") {
  const a = { name: "教学", brandId: "b", id: "first", active: true, platform, identity: "creator" };
  const settings = new Map(), secrets = new Map(), revisions = [];
  const ctx = {
    app: {
      secretStorage: { getSecret: k => secrets.get(k), setSecret: (k, v) => secrets.set(k, v) },
      loadLocalStorage: k => structuredClone(settings.get(k)), saveLocalStorage: (k, v) => settings.set(k, structuredClone(v))
    },
    plugin: {}, rootPath: "演示", state: { ...EMPTY(), accounts: [a], brands: [{ id: "b", name: "科普" }] },
    isFresh: async () => true, id: name => name + "-" + random(), today: () => stamp, notice() {},
    async write(fn, before) {
      assert.equal(before, this.state);
      const next = structuredClone(before);
      fn(next);
      revisions.push(serialize({ schema: 1, id: "test", at: stamp, changes: changesBetween(before, next, new Map()) }));
      this.state = next;
    }
  };
  const provider = platform === "抖音" ? "douyin" : "bilibili";
  const adapter = platform === "抖音" ? douyin({ clientKey: "demo", clientSecret: "mock", request: async () => {} }) :
    bilibili({ clientId: "demo", clientSecret: "mock", request: async () => {} });
  const token = random();
  const simulation = {
    count: 0, subject: "demo-subject", fans: 201, posts: [], revoked: 0,
    async send(site, route, body, bearer) {
      assert.equal(site, origin);
      assert.equal(body.provider, provider);
      if (route === "start") {
        simulation.challenge = body.challenge;
        const state = simulation.state = random();
        return { url: adapter.authorize({ state, redirectUri: site + "/oauth/callback/" + provider }), state, archives: platform === "B站" };
      }
      if (route === "claim") {
        assert.equal(body.state, simulation.state);
        assert.equal(crypto.createHash("sha256").update(body.verifier).digest("hex"), simulation.challenge);
        return { subject: simulation.subject, token, nickname: "测试昵称" };
      }
      assert.equal(bearer, token);
      if (route === "disconnect") { simulation.revoked++; return { ok: true }; }
      simulation.count++;
      return { subject: simulation.subject, values: { 粉丝数: simulation.fans }, posts: simulation.posts };
    }
  };
  const connect = async (yes = true) => (await api.begin(ctx, a, origin, simulation.send)).claim(async name => {
    assert.equal(name, "测试昵称");
    return yes;
  });
  return { ctx, a, simulation, connect, token, settings, secrets, revisions };
}

test("official gateway and client complete pairing, read scoped creator data and revoke without sharing vault paths", async t => {
  const { ctx, a, settings, revisions } = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helm-connector-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const clientSecret = random(), access = random(), refresh = random();
  const platform = douyin({ clientKey: "demo", clientSecret, request: async (url, options) => {
    if (url.endsWith("/oauth/access_token/")) return { data: { access_token: access, refresh_token: refresh,
      open_id: "subject-one", scope: "user_info,fans.data.bind", expires_in: 86400, error_code: 0 } };
    if (url.endsWith("/oauth/userinfo/")) return { data: { open_id: "subject-one", nickname: "模拟用户", error_code: 0 } };
    assert.ok(url.endsWith("/api/douyin/v1/user/fans_data/?open_id=subject-one"));
    assert.equal(options.headers["access-token"], access);
    return { data: { error_code: 0, fans_data: { all_fans_num: 1001, demographics: "ignored" } } };
  } });
  const handle = createHandler({ origin, dir, key: random(), providers: { douyin: platform } });
  const send = async (host, route, input, bearer) => {
    assert.equal(host, origin);
    assert.doesNotMatch(JSON.stringify(input || {}), /演示|教学|creator/);
    const req = Readable.from(input ? [Buffer.from(JSON.stringify(input))] : []);
    req.method = input ? "POST" : "GET";
    req.headers = { "content-type": "application/json" };
    if (bearer) req.headers.authorization = "Bearer " + bearer;
    req.url = input ? "/v1/" + route : route;
    const response = { statusCode: 200, setHeader() {}, end(body) { this.body = body; } };
    await handle(req, response);
    return input ? JSON.parse(response.body) : response.statusCode;
  };
  const operation = await api.begin(ctx, a, origin, send);
  assert.equal(await operation.claim(() => true), "pending");
  const state = new URL(operation.url).searchParams.get("state");
  assert.equal(await send(origin, "/oauth/callback/douyin?code=sample&state=" + state), 200);
  assert.equal(await operation.claim(name => name === "模拟用户"), "connected");
  assert.equal((await api.syncOfficial(ctx, a, true, send)).added, 1);
  assert.equal(ctx.state.accountMetrics[0].value, 1001);
  assert.equal(ctx.state.accountMetrics[0].source, "official");
  const written = JSON.stringify([...settings]) + revisions.join("");
  for (const value of ["subject-one", access, refresh, clientSecret, "demographics", "模拟用户"]) assert.ok(!written.includes(value));
  const config = api.binding(ctx, a);
  await api.disconnect(ctx, a, config, send);
  assert.equal(fs.readdirSync(dir).length, 0);
  api.forget(ctx, a, config);
  assert.equal(api.binding(ctx, a), null);
  assert.equal(ctx.app.secretStorage.getSecret(config.ref), "");
});

test("no auto-grant from a synced account, anonymous report or untrusted endpoint", async () => {
  const { ctx, a, simulation, connect, token, settings, secrets } = fixture();
  Object.assign(a, { authorize: true, sync: true, gateway: origin });
  assert.equal(api.binding(ctx, a), null);
  assert.equal(await connect(false), "cancelled");
  assert.equal(simulation.revoked, 1);
  assert.equal(secrets.size, 0);
  for (const uri of ["http://site.example", "https://user@site.example", "https://site.example/path", "https://site.example/?a=1"]) {
    assert.throws(() => api.originOf(uri));
  }
  await connect();
  assert.ok(!JSON.stringify([...settings]).includes(token));
  const local = [...settings.values()][0];
  local.origin = "https://elsewhere.example";
  await assert.rejects(api.syncOfficial(ctx, a, false, simulation.send), /过期/);
  assert.equal(simulation.count, 0);
  assert.equal(local.automatic, true);
  assert.equal(api.binding(ctx, a).automatic, false);
});

test("authorization addresses must point to the expected platform and registered callback with no extra params", async () => {
  const { simulation } = fixture();
  const good = await simulation.send(origin, "start", { provider: "douyin" });
  for (const url of [good.url + "&scope=other", good.url.replace("open.douyin.com", "untrusted.example"),
    good.url.replace("gateway.example", "redirect.example"), good.url + "#other", good.url.replace("fans.data.bind", "other")]) {
    assert.throws(() => api.authorizeURL(origin, "douyin", { ...good, url }));
  }
  assert.throws(() => api.authorizeURL(origin, "douyin", { ...good, state: random() }));
  const { ctx, a } = fixture("小红书");
  await assert.rejects(api.begin(ctx, a, origin, simulation.send));
  assert.equal(api.PROVIDERS.has(a.platform), false);
});

test("scheduled readings throttle retries and preserve same-day manual or imported values", async () => {
  const { ctx, a, simulation, connect } = fixture();
  await connect();
  const sync = auto => api.syncOfficial(ctx, a, auto, simulation.send);
  assert.equal((await sync(true)).added, 1);
  assert.equal(await sync(true), null);
  assert.equal(simulation.count, 1);
  simulation.fans = 220;
  assert.equal((await sync(false)).added, 1);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.value), [220]);
  for (const source of ["manual", "import"]) {
    ctx.state.accountMetrics[0].source = source;
    simulation.fans++;
    assert.equal((await sync(false)).skipped, 1);
    assert.equal(ctx.state.accountMetrics[0].value, 220);
  }
  ctx.today = () => "2026-04-10";
  assert.equal((await sync(false)).added, 1);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.day), [stamp, "2026-04-10"]);
  simulation.subject = "different";
  await assert.rejects(sync(false), /账号不符/);
  assert.equal(api.binding(ctx, a).automatic, false);
});

test("only confirmed Bilibili history is registered, future readings reuse the work and skip raw titles in automatic writes", async () => {
  const { ctx, a, simulation, connect } = fixture("B站");
  simulation.posts.push({ externalId: "BV1234567890", title: "历史记录", publishedAt: "2026-04-01T10:00:00Z",
    values: { 播放量: 820, 评论量: 0, 点赞量: 31 } });
  await connect();
  const sync = auto => api.syncOfficial(ctx, a, auto, simulation.send);
  const first = await sync(true);
  assert.equal(first.pending, 1);
  assert.equal(first.review, null);
  assert.equal(ctx.state.publications.length, 0);
  const { review, guard } = await sync(false);
  await commit(ctx, a, ctx.state, planSync(ctx.state, review), new Map(), "official", guard);
  assert.equal(ctx.state.publications.length, 1);
  simulation.posts[0].values.播放量 = 860;
  simulation.posts[0].title = "平台后来改过的标题";
  assert.equal((await sync(false)).added, 1);
  assert.equal(ctx.state.publications[0].title, "历史记录");
  assert.equal(ctx.state.metrics.find(m => m.metric === "播放量").value, 860);
  assert.equal(ctx.state.metrics.length, 3);
  assert.throws(() => api.parseOfficial(ctx.state, a, { values: { 粉丝数: 10 }, posts: simulation.posts }, stamp, false));
});

test("an in-flight refresh cannot commit after pausing, reassignment, or revocation", async () => {
  const { ctx, a, simulation, connect } = fixture();
  await connect();
  const config = api.binding(ctx, a);
  await assert.rejects(api.syncOfficial(ctx, a, false, async (...args) => {
    api.setAutomatic(ctx, a, config, false);
    return simulation.send(...args);
  }));
  assert.equal(ctx.state.accountMetrics.length, 0);
  assert.equal(api.binding(ctx, a).automatic, false);
  ctx.state.accounts[0] = { ...a, identity: "replacement" };
  await assert.rejects(api.syncOfficial(ctx, a, false, simulation.send));
  assert.equal(api.binding(ctx, ctx.state.accounts[0]).stale, true);
  assert.equal(simulation.count, 1);
});
