const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EMPTY } = require("../src/helm-social-model.js");

// Drive the platform tile and the confirmation callback, including the dialog
// rebuilt after binding a directory that already contains synced brands.
function fixture(t, { bound = true, brands = [], accounts = [], discovered = [] } = {}) {
  const launches = [], bindings = [], saved = [], dialogs = [], storage = new Map();
  let writes = 0, ids = 0;
  const app = {
    vault: { adapter: { getBasePath: () => "/test-only" } },
    loadLocalStorage: (key) => storage.get(key),
    saveLocalStorage: (key, value) => storage.set(key, value)
  };
  const plugin = { app };
  const store = {
    plugin, state: { ...EMPTY(), brands, accounts }, path: bound ? "已有运营目录" : "", ready: bound, closed: false,
    async bind(path) {
      bindings.push(path);
      this.path = path;
      this.ready = true;
      this.state = { ...EMPTY(), brands: discovered };
    },
    async write(change, expected) {
      assert.equal(expected, this.state);
      const copy = structuredClone(this.state);
      change(copy);
      this.state = copy;
      writes++;
    }
  };
  const view = {
    store, brandId: brands[0]?.id || "", platform: "", accountId: "",
    go(page) { this.page = page; }
  };
  const node = () => ({
    dataset: {}, children: [], setAttribute() {}, appendChild(child) { this.children.push(child); },
    ownerDocument: { createElementNS: () => node() }
  });
  function makeContext() {
    const rootPath = store.path;
    return {
      app, plugin, brandId: view.brandId, rootPath, id: (key) => key + "-" + String(++ids).padStart(8, "0"),
      get state() { return store.state; },
      get closed() { return store.path !== rootPath; },
      isFresh: async () => store.ready,
      el(parent) { const child = node(); parent.appendChild(child); return child; },
      btn(parent, label, click) {
        const button = { ...node(), label, click };
        parent.appendChild(button);
        return button;
      },
      dialog() {
        const d = { body: node(), footer: node(), fields: new Map(), close() { d.closed = true; d.onClose?.(); } };
        dialogs.push(d);
        return d;
      },
      input(parent, label, value) {
        const field = { value };
        dialogs.at(-1).fields.set(label, field);
        return field;
      },
      select(parent, label, value) { return this.input(parent, label, value); },
      refresh() {}, notice() {}, confirm: async () => assert.fail("Unexpected browser fallback")
    };
  }
  const load = Module._load;
  const browser = {
    launchIsolated: async (account) => { launches.push(account.id); },
    openDefault: async () => assert.fail("Unexpected navigation")
  };
  t.mock.method(Module, "_load", function (request, ...args) {
    if (request === "./helm-social-browser.js") return browser;
    if (request === "./helm-social-webview.js") return { canEmbed: () => false };
    if (request === "./helm-social-view.js") return { makeContext };
    return load.call(this, request, ...args);
  });
  const file = require.resolve("../src/helm-social-login.js");
  delete require.cache[file];
  t.after(() => { delete require.cache[file]; });
  const api = require(file);
  const ctx = makeContext();
  const root = node();
  api.renderLoginPanel(ctx, root, view, { reset() {}, saved(a) { saved.push(a); } }, !brands.length);
  function find(parent, predicate) {
    if (predicate(parent)) return parent;
    for (const child of parent.children) {
      const result = find(child, predicate);
      if (result) return result;
    }
  }
  async function open(platform) {
    const tile = find(root, (button) => button.dataset.platform === platform);
    assert.ok(tile, platform);
    await tile.click();
    assert.equal(writes, 0);
    return dialogs.at(-1);
  }
  async function confirm() {
    const button = find(dialogs.at(-1).footer, (b) => b.label === "我已登录，保存账号");
    assert.ok(button, "missing save button");
    await button.click();
  }
  return { ctx, view, store, dialogs, bindings, launches, saved, open, confirm, api, writes: () => writes };
}

const primary = { id: "primary", name: "科普" };
const second = { id: "second", name: "课程" };
const nickname = "账号昵称（选填）";

for (const platform of ["小红书", "抖音", "B站"]) {
  test(platform + " saves with a bound folder, no path input, no existing brand and a blank nickname", async (t) => {
    const f = fixture(t);
    const dialog = await f.open(platform);
    assert.equal(dialog.fields.has("笔记库目录"), false);
    assert.equal(dialog.fields.get(nickname).value, "");
    await f.confirm();
    assert.deepEqual(f.bindings, []);
    assert.equal(f.writes(), 1);
    assert.equal(f.store.state.brands.length, 1);
    assert.equal(f.store.state.brands[0].name, "个人品牌");
    assert.equal(f.store.state.accounts[0].brandId, f.store.state.brands[0].id);
    assert.equal(f.store.state.accounts[0].name, "我的" + platform);
    assert.deepEqual(f.launches, [f.saved[0].id]);
    assert.ok(dialog.closed);
    assert.equal(f.view.page, "accounts");
  });
}

test("a bound brand reuses its folder and numbers a whitespace-only nickname after an existing account", async (t) => {
  const original = { id: "old", name: "我的抖音", brandId: primary.id, platform: "抖音" };
  const f = fixture(t, { brands: [primary], accounts: [original] });
  const d = await f.open("抖音");
  assert.equal(d.fields.has("笔记库目录"), false);
  d.fields.get(nickname).value = "  ";
  await f.confirm();
  assert.deepEqual(f.bindings, []);
  assert.deepEqual(f.store.state.brands, [primary]);
  assert.deepEqual(f.store.state.accounts[0], original);
  assert.equal(f.saved[0].brandId, primary.id);
  assert.equal(f.saved[0].name, "我的抖音 2");
});

test("a bound multi-brand login respects the selected brand and trims the entered nickname", async (t) => {
  const f = fixture(t, { brands: [primary, second] });
  const d = await f.open("B站");
  assert.equal(d.fields.has("笔记库目录"), false);
  d.fields.get("归属品牌").value = second.id;
  d.fields.get(nickname).value = "  教学演示  ";
  await f.confirm();
  assert.equal(f.saved[0].brandId, second.id);
  assert.equal(f.saved[0].name, "教学演示");
  assert.equal(f.view.brandId, second.id);
  assert.deepEqual(f.bindings, []);
});

test("saving into a new empty directory closes the only dialog and opens account management", async (t) => {
  const f = fixture(t, { bound: false });
  const d = await f.open("小红书");
  d.fields.get("笔记库目录").value = "  新建运营目录  ";
  assert.ok(!d.closed);
  await f.confirm();
  assert.deepEqual(f.bindings, ["新建运营目录"]);
  assert.equal(f.dialogs.length, 1);
  assert.ok(d.closed);
  assert.equal(f.view.page, "accounts");
  assert.equal(f.view.brandId, f.store.state.brands[0].id);
  assert.equal(f.writes(), 1);
  assert.equal(f.saved[0].name, "我的小红书");
});

test("binding a populated synced folder asks for a brand again, then saves without a second path field", async (t) => {
  const f = fixture(t, { bound: false, discovered: [primary, second] });
  const first = await f.open("小红书");
  first.fields.get("笔记库目录").value = "  运营/同步目录  ";
  first.fields.get(nickname).value = "  新账号  ";
  await f.confirm();
  assert.deepEqual(f.bindings, ["运营/同步目录"]);
  assert.equal(f.writes(), 0);
  assert.equal(f.saved.length, 0);
  const next = f.dialogs.at(-1);
  assert.notEqual(first, next);
  assert.ok(first.closed);
  assert.ok(!next.closed);
  assert.equal(next.fields.has("笔记库目录"), false);
  assert.equal(next.fields.get(nickname).value.trim(), "新账号");
  next.fields.get("归属品牌").value = second.id;
  await f.confirm();
  assert.ok(next.closed);
  assert.equal(f.writes(), 1);
  assert.equal(f.saved[0].brandId, second.id);
  assert.equal(f.saved[0].name, "新账号");
  assert.deepEqual(f.launches, [f.saved[0].id]);
  assert.equal(f.bindings.length, 1);
});

test("an existing single brand discovered after setup can save without any nickname", async (t) => {
  const f = fixture(t, { bound: false, discovered: [primary] });
  await f.open("抖音");
  await f.confirm();
  assert.equal(f.writes(), 0);
  assert.equal(f.dialogs.at(-1).fields.has("笔记库目录"), false);
  await f.confirm();
  assert.equal(f.saved[0].brandId, primary.id);
  assert.equal(f.saved[0].name, "我的抖音");
  assert.deepEqual(f.store.state.brands, [primary]);
  assert.equal(f.bindings.length, 1);
});

test("the bound save API accepts omitted optional nickname and path arguments", async (t) => {
  const f = fixture(t, { brands: [primary] });
  const attempt = await f.api.beginLogin(f.ctx, "小红书");
  const result = await f.api.saveLogin(f.ctx, f.store, attempt, primary.id);
  assert.equal(result.name, "我的小红书");
  assert.deepEqual(f.bindings, []);
  assert.equal(f.writes(), 1);
});
