const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { attachSite, partitionFor, officialHost, canEmbed, preferredBrowser, rememberBrowser } = require("../src/helm-social-webview.js");
const { beginLogin } = require("../src/helm-social-login.js");
const { openBackend } = require("../src/helm-social-accounts.js");
const browser = require("../src/helm-social-browser.js");

const acct = { platform: "小红书", brandId: "personal", active: true, id: "login-12345678", identity: "", name: "科普" };
function fixture(t, account = acct) {
  const buttons = new Map(), storage = new Map(), guests = [];
  const original = Module._load;
  t.mock.method(Module, "_load", function (request, ...args) {
    return request === "obsidian" ? { Platform: { isDesktopApp: true } } : original.call(this, request, ...args);
  });
  const doc = {
    createElement(tag) {
      const callbacks = new Map();
      const node = {
        ownerDocument: doc, children: [], style: {}, classList: { add() {} }, attributes: new Map(),
        appendChild(child) {
          this.children.push(child);
          if (child.tag === "webview") guests.push(child);
        },
        setAttribute(key, value) { this.attributes.set(key, value); },
        addEventListener(name, cb) { callbacks.set(name, cb); },
        fire(name, info = {}) { callbacks.get(name)?.(info); },
        remove() { this.removed = true; }, tag
      };
      if (tag === "webview") {
        node.getURL = () => node.address || node.attributes.get("src");
        node.reload = () => {};
      }
      return node;
    }
  };
  const dialog = { body: doc.createElement("div"), footer: doc.createElement("div"), node: doc.createElement("dialog") };
  const ctx = {
    doc, plugin: {}, rootPath: "运营", brandId: account.brandId, isFresh: async () => true,
    state: { accounts: [account] }, id: () => "login-55555555",
    app: { vault: { adapter: { getBasePath: () => "/test-vault" } },
      loadLocalStorage: key => storage.get(key), saveLocalStorage: (key, v) => storage.set(key, v) },
    btn(parent, name, cb) { buttons.set(name, cb); },
    el(parent, tag, className, text) {
      const item = doc.createElement(tag);
      Object.assign(item, { className, textContent: text });
      parent.appendChild(item);
      return item;
    },
    dialog() { return dialog; }, refresh() {}
  };
  return { ctx, dialog, guests, buttons, storage };
}

test("desktop account slots prefer Helm and never launch Chrome on selection", async t => {
  const { ctx, dialog, guests } = fixture(t);
  const external = t.mock.method(browser, "launchIsolated", async () => {});
  assert.equal(canEmbed(ctx.doc), true);
  assert.equal(canEmbed({ createElement: () => ({}) }), false);
  assert.equal(canEmbed(null), false);
  assert.equal((await beginLogin(ctx, "小红书")).embedded, true);
  assert.equal(await openBackend(ctx, acct), true);
  assert.equal(guests.length, 1);
  assert.equal(external.mock.callCount(), 0);
  dialog.onClose();
  assert.equal(guests[0].removed, true);
});

test("partitions survive first save and differ by vault, account, platform and identity", t => {
  const { ctx } = fixture(t);
  const key = partitionFor(ctx, acct);
  assert.match(key, /^persist:helm-social-[a-f0-9]{64}$/);
  assert.equal(key, partitionFor(ctx, { ...acct, brandId: "new-brand", name: "新昵称" }));
  for (const change of [{ platform: "B站" }, { identity: "changed" }, { id: "login-22222222" }]) {
    assert.notEqual(key, partitionFor(ctx, { ...acct, ...change }));
  }
  ctx.app.vault.adapter.getBasePath = () => "/other";
  assert.notEqual(key, partitionFor(ctx, acct));
  assert.throws(() => partitionFor(ctx, { ...acct, active: false }));
  assert.throws(() => partitionFor(ctx, { ...acct, platform: "未知" }));
  ctx.app.vault.adapter.getBasePath = () => "";
  assert.throws(() => partitionFor(ctx, acct));
});

test("only HTTPS top-level creator and sign-in hosts for the matching platform are accepted", () => {
  for (const platform of ["小红书", "抖音", "B站"]) {
    const url = browser.creatorUrl(platform);
    assert.equal(officialHost(platform, url), new URL(url).hostname);
  }
  assert.equal(officialHost("B站", "https://passport.bilibili.com/login?x=1"), "passport.bilibili.com");
  for (const url of ["https://creator.xiaohongshu.com.example.net", "http://creator.xiaohongshu.com",
    "https://name@creator.xiaohongshu.com", "https://creator.xiaohongshu.com:8443", "file:///dev/null", "invalid",
    "javascript:void(0)", "https://passport.bilibili.com/login", "https://creator.douyin.com/"]) {
    assert.equal(officialHost("小红书", url), "");
  }
});

test("no preloads, popups or Node integration and no confirmation on untrusted redirects", t => {
  const { ctx, dialog, guests, buttons } = fixture(t);
  const panel = attachSite(ctx, dialog, acct, () => assert.fail("no automatic fallback"));
  t.after(panel.destroy);
  const [guest] = guests;
  const keys = [...guest.attributes.keys()];
  assert.ok(keys.indexOf("partition") < keys.indexOf("src"));
  assert.equal(guest.attributes.get("src"), browser.creatorUrl(acct.platform));
  for (const name of ["allowpopups", "nodeintegration", "preload", "disablewebsecurity"]) assert.ok(!guest.attributes.has(name));
  assert.match(guest.attributes.get("webpreferences"), /sandbox=yes,contextIsolation=yes,nodeIntegration=no/);
  assert.equal(panel.canConfirm(), false);
  guest.fire("dom-ready");
  assert.equal(panel.canConfirm(), true);
  guest.fire("did-start-navigation", { isMainFrame: false, url: "https://cdn.invalid/" });
  assert.equal(panel.canConfirm(), true);
  guest.fire("did-start-navigation", { isMainFrame: true, url: "https://other.invalid/" });
  assert.equal(guest.removed, true);
  assert.equal(panel.canConfirm(), false);
  buttons.get("重新加载")();
  assert.equal(guests.length, 2);
  assert.equal(guest.attributes.get("partition"), guests[1].attributes.get("partition"));
  guest.fire("dom-ready");
  assert.equal(panel.canConfirm(), false);
  guests[1].fire("did-fail-load", { isMainFrame: true, errorCode: -105 });
  assert.equal(guests[1].removed, true);
  assert.equal(panel.canConfirm(), false);
});

test("Chrome is an explicit alternative and the device preference is separate from the vault", async t => {
  const { ctx, dialog, guests, buttons, storage } = fixture(t);
  let accepted = false;
  const panel = attachSite(ctx, dialog, acct, async () => accepted);
  t.after(panel.destroy);
  await buttons.get("在 Chrome 中打开")();
  assert.equal(panel.mode, "helm");
  assert.equal(guests[0].removed, undefined);
  accepted = true;
  await buttons.get("在 Chrome 中打开")();
  assert.equal(guests[0].removed, true);
  assert.equal(panel.mode, "external");
  assert.equal(preferredBrowser(ctx, acct), "helm");
  rememberBrowser(ctx, acct, panel.mode);
  assert.equal(preferredBrowser(ctx, acct), "external");
  assert.equal(preferredBrowser(ctx, { ...acct, id: "other" }), "helm");
  assert.deepEqual([...storage.values()], ["external"]);
  panel.destroy();
  assert.equal(panel.canConfirm(), false);
});

test("a user-initiated read stays on the attached dashboard and expires after navigation", async t => {
  const { ctx, dialog, guests } = fixture(t);
  const panel = attachSite(ctx, dialog, acct, () => {});
  t.after(panel.destroy);
  const guest = guests[0];
  let calls = 0, script = "";
  const info = { identity: "", cards: [], blocked: false, tables: [] };
  guest.executeJavaScript = async (source, gesture) => {
    calls++;
    script = source;
    assert.equal(gesture, false);
    return info;
  };
  await assert.rejects(panel.readPage(), /加载/);
  guest.address = "https://creator.xiaohongshu.com/login";
  guest.fire("dom-ready");
  await assert.rejects(panel.readPage(), /登录/);
  guest.address = "https://creator.xiaohongshu.com/new/home?opaque=not-in-script";
  guest.fire("did-navigate-in-page", { isMainFrame: true, url: guest.address });
  assert.equal(calls, 0);
  const { snapshot, guard } = await panel.readPage();
  assert.deepEqual(snapshot, info);
  assert.equal(calls, 1);
  assert.ok(!script.includes("not-in-script") && !script.includes(acct.name) && !script.includes(acct.id));
  assert.doesNotMatch(script, /document\.cookie|localStorage|sessionStorage|fetch\(|XMLHttpRequest|require\(|\.innerHTML|\.innerText/);
  guard();
  guest.fire("did-start-navigation", { isMainFrame: true, url: guest.address });
  assert.throws(guard, /切换/);
  guest.fire("dom-ready");
  guest.executeJavaScript = async () => { guest.address = "https://creator.xiaohongshu.com/new/data"; return info; };
  await assert.rejects(panel.readPage(), /切换/);
  guest.executeJavaScript = async () => { throw Error("private failure payload"); };
  await assert.rejects(panel.readPage(), e => !e.message.includes("private") && /未能读取/.test(e.message));
  ctx.closed = true;
  await assert.rejects(panel.readPage(), /登录/);
});

test("passport, Chrome and closed windows do not expose a page reader", async t => {
  const account = { ...acct, platform: "B站" };
  const { ctx, dialog, guests, buttons } = fixture(t, account);
  const panel = attachSite(ctx, dialog, account, async () => true);
  const guest = guests[0];
  guest.executeJavaScript = async () => assert.fail("not a readable page");
  guest.address = "https://passport.bilibili.com/login";
  guest.fire("dom-ready");
  assert.equal(panel.readable(), false);
  await assert.rejects(panel.readPage(), /登录/);
  await buttons.get("在 Chrome 中打开")();
  await assert.rejects(panel.readPage(), /登录/);
  panel.destroy();
  assert.equal(panel.readable(), false);
});
