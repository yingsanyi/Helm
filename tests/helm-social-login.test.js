const test = require("node:test");
const assert = require("node:assert/strict");
const { createId } = require("../src/id-utils.js");
const browser = require("../src/helm-social-browser.js");
const { PLATFORMS, beginLogin, saveLogin } = require("../src/helm-social-login.js");
const { EMPTY } = require("../src/helm-social-model.js");

function fixture(t) {
  const launches = [];
  const storage = new Map();
  let writes = 0;
  const app = {
    vault: { adapter: { getBasePath: () => "/example" } },
    saveLocalStorage: (key, value) => storage.set(key, value),
    loadLocalStorage: key => storage.get(key)
  };
  const store = {
    state: EMPTY(), closed: false, ready: false, path: "",
    async bind(path) { this.path = path; this.ready = true; },
    async write(fn, expected) {
      assert.equal(this.state, expected);
      const copy = structuredClone(this.state);
      fn(copy);
      this.state = copy;
      writes++;
    }
  };
  const ctx = { plugin: { app }, app, brandId: "", rootPath: "", id: createId,
    get state() { return store.state; }, isFresh: async () => store.ready, confirm: async () => false };
  t.mock.method(browser, "launchIsolated", async (a, path) => launches.push([a.id, a.platform, path]));
  return { ctx, store, launches, storage, writes: () => writes };
}

test("the very first action opens each official login before setup, and does not fabricate a saved account", async t => {
  const { ctx, store, launches, writes, storage } = fixture(t);
  for (const platform of PLATFORMS) {
    const attempt = await beginLogin(ctx, platform);
    assert.equal(attempt.account.platform, platform);
    assert.match(attempt.account.id, /^login-/);
    assert.equal(launches.at(-1)[2], "/example");
    assert.equal(store.path, "");
    assert.equal(writes(), 0);
    assert.equal(ctx.state.brands.length + ctx.state.accounts.length, 0);
  }
  assert.deepEqual(launches.map(row => row[1]), ["小红书", "抖音", "B站"]);
  assert.equal(new Set(launches.map(row => row[0])).size, 3);
  for (const value of storage.values()) assert.match(value, /^login-[a-z0-9-]+$/);
  await assert.rejects(beginLogin(ctx, "https://example.invalid"), /支持登录/);
  assert.equal(launches.length, 3);
});

test("resuming uses the same browser slot, explicit confirmation saves exactly one personal account", async t => {
  const { ctx, store, writes } = fixture(t);
  const first = await beginLogin(ctx, "小红书");
  const again = await beginLogin({ ...ctx, plugin: {} }, "小红书");
  assert.equal(first.account.id, again.account.id);
  const saved = await saveLogin(ctx, store, first, "", "", "社媒运营");
  assert.equal(saved.name, "我的小红书");
  assert.equal(saved.id, first.account.id);
  assert.equal(ctx.state.brands[0].name, "个人品牌");
  assert.equal(saved.brandId, ctx.state.brands[0].id);
  assert.equal(ctx.state.accounts.length, 1);
  assert.equal(writes(), 1);
  await assert.rejects(saveLogin(ctx, store, first, "", "", "社媒运营"), /已变化/);
  ctx.brandId = saved.brandId;
  ctx.rootPath = store.path;
  const second = await beginLogin(ctx, "小红书");
  assert.notEqual(second.account.id, saved.id);
  await assert.rejects(saveLogin(ctx, store, second, saved.brandId, saved.name), /已有同名/);
  const other = await saveLogin(ctx, store, second, saved.brandId, "");
  assert.equal(other.name, "我的小红书 2");
  assert.equal(ctx.state.brands.length, 1);
  assert.equal(ctx.state.accounts.length, 2);
  assert.equal(writes(), 2);
});

test("cancelled launch, expired ticket and newly discovered synced brands never register a phantom account", async t => {
  const { ctx, store, writes } = fixture(t);
  const ok = await beginLogin(ctx, "抖音");
  ok.ticket.save(null);
  await assert.rejects(saveLogin(ctx, store, ok, "", "", "运营"), /已变化/);
  const again = await beginLogin(ctx, "B站");
  store.state.brands.push({ id: "saved", name: "已有品牌" });
  assert.equal(await saveLogin(ctx, store, again, "", "", "已有目录"), null);
  assert.equal(store.state.accounts.length, 0);
  const account = await saveLogin(ctx, store, again, "saved", "课程号");
  assert.equal(account.brandId, "saved");
  assert.equal(writes(), 1);
  browser.launchIsolated.mock.mockImplementation(async () => { throw new Error("Chrome 不可用"); });
  t.mock.method(browser, "openDefault", async () => { throw new Error("不应自动访问"); });
  assert.equal(await beginLogin(ctx, "抖音"), null);
  assert.equal(browser.openDefault.mock.callCount(), 0);
  assert.equal(writes(), 1);
});

test("saving a different platform first preserves a postponed sign-in through initial setup", async t => {
  const { ctx, store } = fixture(t);
  const paused = await beginLogin(ctx, "小红书");
  const next = await beginLogin(ctx, "B站");
  const saved = await saveLogin(ctx, store, next, "", "", "社媒运营");
  const fresh = { ...ctx, rootPath: store.path, brandId: saved.brandId };
  const resumed = await beginLogin(fresh, "小红书");
  assert.equal(resumed.account.id, paused.account.id);
  assert.equal(store.state.accounts.length, 1);
});
