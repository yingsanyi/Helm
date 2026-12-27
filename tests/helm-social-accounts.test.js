const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createHash } = require("node:crypto");
const path = require("node:path");
const browser = require("../src/helm-social-browser.js");
const { renderAccounts, openBackend, capabilities, verifyIdentity, localStatus } = require("../src/helm-social-accounts.js");

const brand = { id: "br1", name: "教学", goal: "有效咨询" };
const account = {
  id: "a1", name: "课程", brandId: brand.id, platform: "小红书", active: true, identity: "creator", goal: ""
};
const alternate = { ...account, id: "a2", name: "科普", identity: "science", goal: "新增关注" };

// All filesystem calls, the launch process and the external browser are fakes.
function runtime(platform = "darwin") {
  const mac = platform === "darwin";
  const launches = [], opened = [], paths = [];
  const home = mac ? "/mock/home" : "C:\\mock\\home";
  const bin = mac ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" :
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  return {
    home, platform, path: mac ? path.posix : path.win32, launches, opened, paths, bin,
    env: { HOME: home, NODE_OPTIONS: "never-pass", PRIVATE_DATA: "never-pass" },
    hash: value => createHash("sha256").update(value).digest("hex"),
    fs: {
      async realpath(value) { return value; },
      async mkdir(value) { paths.push(value); },
      async lstat(value) {
        return { isFile: () => value === bin, isDirectory: () => paths.includes(value), isSymbolicLink: () => false };
      }
    },
    spawn(program, args, options) {
      launches.push({ program, args, options });
      const child = new EventEmitter();
      child.unref = () => {};
      queueMicrotask(() => child.emit("spawn"));
      return child;
    },
    async openExternal(url) { opened.push(url); }
  };
}

test("Mac and Windows use a separate persistent Chrome directory per vault and account", async () => {
  for (const platform of ["darwin", "win32"]) {
    const rt = runtime(platform);
    const vault = rt.path.join(rt.home, "Knowledge");
    const hostile = { ...account, id: "../../../../escape", identity: "--profile-directory=Default", url: "https://example.org/" };
    for (const item of [account, alternate, account, hostile]) await browser.launchIsolated(item, vault, rt);
    await browser.launchIsolated(account, vault + "2", rt);
    const directories = rt.launches.map(item => item.args[0]);
    assert.equal(directories[0], directories[2]);
    assert.equal(new Set(directories).size, 4);
    for (const { program, args, options } of rt.launches) {
      assert.equal(program, rt.bin);
      assert.equal(options.shell, false);
      assert.equal(options.detached, true);
      assert.equal(options.stdio, "ignore");
      assert.deepEqual(options.env, { HOME: rt.home });
      assert.match(args[0], /^--user-data-dir=.+Helm Social[\\/]Chrome[\\/][a-f0-9]{64}$/);
      assert.doesNotMatch(args.join(" "), /Knowledge|escape|profile-directory|remote-debugging|example\.org/);
      assert.equal(args.at(-1), "https://creator.xiaohongshu.com/");
    }
    assert.deepEqual(rt.opened, []);
  }
});

test("unsafe paths, unavailable Chrome, disabled accounts and untrusted URLs never launch", async () => {
  const rt = runtime();
  for (const platform of ["__proto__", "constructor", "https://example.org/"]) {
    await assert.rejects(browser.launchIsolated({ ...account, platform }, "/mock/vault", rt), /不支持/);
    await assert.rejects(browser.openDefault({ ...account, platform }, rt), /不支持/);
  }
  await assert.rejects(browser.launchIsolated({ ...account, active: false }, "/mock/vault", rt), /已停用/);
  await assert.rejects(browser.launchIsolated(account, rt.home, rt), /目录安全/);
  await assert.rejects(browser.launchIsolated(account, "../relative", rt), /目录安全/);
  const stat = rt.fs.lstat;
  rt.fs.lstat = async name => name.endsWith("Helm Social") ?
    { isDirectory: () => true, isSymbolicLink: () => true } : stat(name);
  await assert.rejects(browser.launchIsolated(account, "/mock/vault", rt), /目录安全/);
  rt.fs.lstat = async () => { throw new Error("private-path"); };
  await assert.rejects(browser.launchIsolated(account, "/mock/vault", rt), /没有找到/);
  assert.deepEqual(rt.launches, []);
  assert.deepEqual(rt.opened, []);
});

test("manual navigation is limited to creator homes, and browser failures do not expose paths", async () => {
  const rt = runtime();
  rt.spawn = () => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("error", new Error("private-path")));
    return child;
  };
  await assert.rejects(browser.launchIsolated(account, "/mock/vault", rt), error =>
    /未能启动/.test(error.message) && !error.message.includes("private-path"));
  assert.deepEqual(rt.opened, []);
  for (const platform of ["抖音", "B站"]) await browser.openDefault({ ...account, platform, url: "bad" }, rt);
  assert.deepEqual(rt.opened, ["https://creator.douyin.com/", "https://member.bilibili.com/platform/home"]);
  const access = capabilities({ ...account, authorize: true, publish: true, sync: true });
  assert.deepEqual([access.authorize, access.publish, access.sync], [false, false, false]);
});

function fixture(storage = new Map()) {
  const buttons = new Map(), fields = new Map(), notices = [];
  const svgDoc = { createElementNS: () => ({ ownerDocument: svgDoc, setAttribute() {}, appendChild() {} }) };
  const ctx = {
    brand, brandId: brand.id, accountId: "", plugin: {}, today: () => "2026-12-20",
    state: { accounts: [{ ...account }, { ...alternate }], brands: [brand], publications: [{ accountId: account.id }] },
    get accounts() { return this.state.accounts; },
    app: { vault: {}, loadLocalStorage: key => storage.get(key), saveLocalStorage: (key, row) => storage.set(key, row) },
    async write(fn) {
      const copy = structuredClone(ctx.state);
      fn(copy);
      ctx.state = copy;
    },
    async isFresh() { return true; },
    id: prefix => prefix + "-3",
    dialog() {
      ctx.modal = { body: {}, footer: {}, close() { this.onClose?.(); } };
      return ctx.modal;
    },
    select(parent, label, value) { return this.input(parent, label, value); },
    input(parent, label, value) {
      const field = { value, addEventListener() {}, parentElement: {}, setAttribute() {} };
      fields.set(label.split("（")[0], field);
      return field;
    },
    el: () => svgDoc.createElementNS(), refresh() {}, notice: value => notices.push(value),
    btn(parent, label, click) { buttons.set(label, click); },
    confirm: async () => true
  };
  const click = key => buttons.get(key)();
  const fill = (label, value) => { fields.get(label).value = value; };
  async function verify(item, value, date = "") {
    const done = verifyIdentity(ctx, item);
    fill("后台显示", value);
    fill("下次核对提醒", date);
    await click("确认核对结果");
    return done;
  }
  return { ctx, storage, notices, click, fill, verify };
}

test("manual account checks are local, expire on switching or restarting and never imply an API grant", async () => {
  const { ctx, verify, storage } = fixture();
  assert.equal(localStatus(ctx, account).verified, false);
  assert.equal(await verify(account, "checked", "2026-12-21"), true);
  assert.equal(localStatus(ctx, account).verified, true);
  assert.equal(capabilities(account).publish, false);
  assert.equal(localStatus(fixture(storage).ctx, account).verified, false);
  assert.equal(await verify(alternate, "expired"), false);
  assert.equal(localStatus(ctx, alternate).label, "需要重新登录");
  assert.equal(localStatus(ctx, account).verified, false);
  const cancel = verifyIdentity(ctx, account);
  ctx.modal.close();
  assert.equal(await cancel, false);
  assert.equal(localStatus(ctx, account).verified, false);
  ctx.today = () => "2026-12-21";
  assert.equal(localStatus(ctx, account).due, true);
  assert.equal(await verify(account, "mismatch"), false);
  assert.equal(localStatus(ctx, account).status, "mismatch");
  assert.equal(await verify(account, "unknown"), false);
  for (const row of storage.values()) assert.deepEqual(Object.keys(row).sort(), ["at", "remindAt", "status"]);
  assert.deepEqual(ctx.accounts, [account, alternate]);
});

test("another pane, a cancelled check or a changed vault cannot approve a pending identity check", async () => {
  const first = fixture();
  const second = fixture();
  second.ctx.plugin = first.ctx.plugin;
  const pending = verifyIdentity(first.ctx, account);
  first.fill("后台显示", "checked");
  await second.verify(alternate, "checked");
  await assert.rejects(first.click("确认核对结果"), /已切换/);
  first.ctx.modal.close();
  assert.equal(await pending, false);
  assert.equal(localStatus(first.ctx, account).verified, false);
  const cancelled = verifyIdentity(first.ctx, account);
  first.fill("后台显示", "checked");
  const saving = first.click("确认核对结果");
  first.ctx.modal.close();
  assert.equal(await cancelled, false);
  await assert.rejects(saving, /已切换/);
  const stale = verifyIdentity(first.ctx, account);
  first.fill("后台显示", "checked");
  first.ctx.isFresh = async () => false;
  await assert.rejects(first.click("确认核对结果"), /已变化/);
  first.ctx.modal.close();
  assert.equal(await stale, false);
  assert.equal(first.storage.size, 0);
});

test("opening a creator page clears previous checks, asks before falling back and rejects stale records", async t => {
  const { ctx, verify } = fixture();
  const opened = [];
  t.mock.method(browser, "launchIsolated", async () => { throw new Error("模拟启动失败"); });
  t.mock.method(browser, "openDefault", async row => opened.push(row.id));
  await verify(account, "checked");
  ctx.confirm = async () => false;
  assert.equal(await openBackend(ctx, account), false);
  assert.equal(localStatus(ctx, account).verified, false);
  assert.deepEqual(opened, []);
  ctx.confirm = async () => true;
  assert.equal(await openBackend(ctx, alternate), true);
  assert.deepEqual(opened, [alternate.id]);
  ctx.accounts[0].active = false;
  await assert.rejects(openBackend(ctx, account), /变动/);
  ctx.isFresh = async () => false;
  await assert.rejects(openBackend(ctx, alternate), /已变化/);
  assert.deepEqual(opened, [alternate.id]);
});

test("account editing supports inherited goals, prevents duplicates and preserves history on pause", async () => {
  const { ctx, click, fill } = fixture();
  renderAccounts(ctx, {});
  click("添加账号");
  fill("账号名称", "课程");
  await assert.rejects(click("添加账号"), /已有相同/);
  fill("平台", "B站");
  fill("平台公开账号标识", "123456");
  await click("添加账号");
  assert.equal(ctx.accounts.length, 3);
  assert.equal(ctx.accounts[2].goal, "");
  ctx.accountId = ctx.accounts[2].id;
  renderAccounts(ctx, {});
  click("编辑");
  fill("独立目标", "播放量");
  await click("保存修改");
  assert.equal(ctx.accounts[2].goal, "播放量");
  ctx.accountId = account.id;
  renderAccounts(ctx, {});
  await click("停用");
  assert.equal(ctx.accounts[0].active, false);
  assert.deepEqual(ctx.state.publications, [{ accountId: account.id }]);
  renderAccounts(ctx, {});
  await click("重新启用");
  assert.deepEqual(ctx.accounts[0], account);
});

test("saving a login-first nickname and selecting a brand keep the initially opened Chrome profile", async () => {
  for (const platform of ["win32", "darwin"]) {
    const rt = runtime(platform);
    const vault = rt.path.join(rt.home, "Writing");
    const pending = { id: "login-682d37e2-0536-497b-bd02-66514e10149d", brandId: "personal", platform: "抖音", active: true, identity: "" };
    await browser.launchIsolated(pending, vault, rt);
    await browser.launchIsolated({ ...pending, name: "课程号", brandId: "my-brand" }, vault, rt);
    await browser.launchIsolated({ ...pending, id: "login-33333333" }, vault, rt);
    assert.equal(rt.launches[0].args[0], rt.launches[1].args[0]);
    assert.notEqual(rt.launches[1].args[0], rt.launches[2].args[0]);
    assert.equal(rt.launches[1].args.at(-1), "https://creator.douyin.com/");
  }
});
