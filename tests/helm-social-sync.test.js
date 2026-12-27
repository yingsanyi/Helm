const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");
const inbox = require("../src/helm-social-inbox.js");
const { configure, settings, scanAccount, sourceDay, syncDue } = require("../src/helm-social-sync.js");
const { periodFor, storeSettings } = require("../src/helm-social-ai.js");
const { localDate } = require("../src/helm-social-model.js");

if (!globalThis.crypto) globalThis.crypto = crypto.webcrypto;

function loadCenter() {
  const load = Module._load;
  try {
    Module._load = function (name) {
      if (name === "obsidian") return { Notice: class {}, setIcon() {} };
      return load.apply(this, arguments);
    };
    return { ...require("../src/helm-social.js"), ...require("../src/helm-social-view.js") };
  } finally {
    Module._load = load;
  }
}
const { SocialCenter, makeContext } = loadCenter();

const account = { id: "a", brandId: "b", active: true, name: "课程", platform: "抖音", identity: "demo" };
const other = { ...account, id: "second", name: "科普", identity: "other" };
const on = { enabled: true, automatic: true, mode: "total", trust: false };
const date = "2024-01-03";
function csv(text, name = "private-export.csv") {
  const bytes = new TextEncoder().encode(text);
  return { name, bytes, digest: crypto.createHash("sha256").update(bytes).digest("hex") };
}
const fans = () => csv("账号ID,统计日期,粉丝数,净增粉丝\ndemo," + date + ",543,-2");
const plays = (day = date) => csv("账号ID,统计日期,作品ID,播放量\ndemo," + day + ",777,1234");

// Use the real revision store and scheduler. No real Vault, directory handles,
// browser, credentials, HTTP transport or model are involved.
async function fixture(t) {
  const nodes = new Map(), created = [], scanned = [], files = [], notices = [];
  const vault = {
    getAbstractFileByPath: path => nodes.get(path),
    async createFolder(path) { nodes.set(path, { path, children: [] }); },
    async create(path, text) {
      assert.ok(!nodes.has(path));
      const file = { path, name: path.split("/").pop(), text, extension: "md", stat: { mtime: 1, size: text.length } };
      nodes.set(path, file);
      nodes.get(path.slice(0, path.lastIndexOf("/"))).children.push(file);
      return file;
    },
    getMarkdownFiles: () => [...nodes.values()].filter(f => f.extension === "md"),
    read: async file => file.text
  };
  const hooks = {};
  t.mock.method(inbox, "ensureInbox", async (_, a) => { created.push(a.id); });
  t.mock.method(inbox, "readInbox", async function* (_, a, seen) {
    scanned.push(a.id);
    if (hooks.before) await hooks.before();
    for (const file of files) if (!seen.has(file.digest)) yield file;
  });
  async function machine() {
    const local = new Map();
    const plugin = {
      settings: {}, getPrivacyExcludedFolders: () => [], async persistSettings() {},
      app: { vault, loadLocalStorage: key => structuredClone(local.get(key)),
        saveLocalStorage: (key, val) => local.set(key, structuredClone(val)) }
    };
    const center = plugin.social = new SocialCenter(plugin);
    await center.bind("运营");
    const ctx = makeContext(center);
    ctx.notice = value => notices.push(value);
    return { local, ctx, center };
  }
  const home = await machine();
  await home.ctx.write(s => {
    s.brands.push({ id: "b", name: "教育", goal: "播放量" });
    s.accounts.push({ ...account }, { ...other });
    s.works.push({ id: "w", brandId: "b", title: "教学案例", body: "草稿" });
    s.publications.push({
      id: "p", brandId: "b", accountId: "a", workId: "w", platform: "抖音", status: "published",
      title: "公开案例", body: "正文", externalId: "777", accountIdentity: "demo", publishedAt: "2024-01-01T08:00:00Z"
    });
  });
  return { ...home, vault, files, created, scanned, notices, hooks, machine };
}

test("startup and manual-only configuration never schedule an unapproved scan", async t => {
  const { ctx, center, files, created, scanned } = await fixture(t);
  files.push(fans());
  await center.checkDue();
  await syncDue(ctx);
  assert.equal(settings(ctx, account).enabled, false);
  await assert.rejects(scanAccount(ctx, account), /启用/);
  assert.deepEqual(created, []);
  assert.deepEqual(scanned, []);
  await configure(ctx, account, { ...on, automatic: false });
  await syncDue(ctx);
  assert.deepEqual(created, [account.id]);
  assert.deepEqual(scanned, []);
  assert.equal((await scanAccount(ctx, account)).added, 2);
  assert.deepEqual(scanned, [account.id]);
});

test("automatic scans persist metrics through the model and keep file hashes on the configured device", async t => {
  const { ctx, machine, files, vault, local } = await fixture(t);
  files.push(fans(), plays());
  await configure(ctx, account, on);
  await syncDue(ctx);
  assert.deepEqual(ctx.state.accountMetrics.map(m => [m.metric, m.value, m.mode]).sort(),
    [["净增粉丝", -2, "daily"], ["粉丝数", 543, "total"]]);
  assert.equal(ctx.state.metrics[0].value, 1234);
  assert.equal(ctx.state.metrics[0].publicationId, "p");
  assert.equal(settings(ctx, account).seen.length, 2);
  const count = vault.getMarkdownFiles().length;
  files[0] = { ...files[0], name: "renamed.csv" };
  const second = await scanAccount(ctx, account);
  assert.equal(second.files, 0);
  assert.equal(vault.getMarkdownFiles().length, count);
  const peer = await machine();
  assert.deepEqual(peer.ctx.state.accountMetrics, ctx.state.accountMetrics);
  assert.equal(settings(peer.ctx, account).enabled, false);
  assert.equal(settings(ctx, other).enabled, false);
  assert.equal(settings(ctx, { ...account, identity: "new" }).enabled, false);
  assert.equal(settings({ ...ctx, rootPath: "新目录" }, account).enabled, false);
  const disk = vault.getMarkdownFiles().map(f => f.text).join("");
  assert.doesNotMatch(disk + JSON.stringify([...local]), /private-export|renamed\.csv/);
  for (const file of files) assert.equal(disk.includes(file.digest), false);
  await configure(peer.ctx, account, on);
  const repeated = await scanAccount(peer.ctx, account);
  assert.equal(repeated.added, 0);
  assert.equal(repeated.duplicates, 3);
  assert.equal(vault.getMarkdownFiles().length, count);
});

test("ambiguous, incomplete and mixed-account reports are held in full, even if the folder is trusted", async t => {
  const { ctx, files, vault } = await fixture(t);
  await configure(ctx, account, on);
  files.push(
    csv("账号ID,粉丝数\ndemo,40"),
    csv("账号ID,日期,粉丝数\ndemo,2999-01-01,40"),
    csv("账号ID,日期,粉丝数\ndemo,2024-01-01,40\nother,2024-01-02,45"),
    csv("账号ID,日期,作品ID,作品标题,播放量\ndemo,2024-01-01,889,新发现作品,860"),
    csv("账号ID,日期,粉丝数\ndemo,2024-01-01,1\ndemo,2024-01-01,2"),
    csv("日期,粉丝数\n2024-01-01,19")
  );
  const before = vault.getMarkdownFiles().length;
  const review = await scanAccount(ctx, account);
  assert.equal(review.pending, files.length);
  assert.equal(review.added, 0);
  assert.match(review.details[0].reason, /日期/);
  assert.match(review.details[1].reason, /未来/);
  assert.match(review.details[2].reason, /账号/);
  assert.match(review.details[3].reason, /历史作品/);
  assert.match(review.details[4].reason, /冲突/);
  assert.match(review.details[5].reason, /账号/);
  assert.equal(vault.getMarkdownFiles().length, before);
  assert.deepEqual(settings(ctx, account).seen, []);
  await configure(ctx, account, { ...on, trust: true });
  const trusted = await scanAccount(ctx, account, true);
  assert.equal(trusted.pending, files.length - 1);
  assert.equal(trusted.added, 1);
  assert.deepEqual(trusted.details, []);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.value), [19]);
  assert.equal(ctx.state.publications.length, 1);
  assert.equal(ctx.state.works.length, 1);
  files.splice(0, files.length, csv("账号ID,日期,粉丝数,互动量\ndemo,2024-01-01,20,5"));
  assert.equal((await scanAccount(ctx, account)).pending, 1);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.value), [19]);
});

test("filename date fallback requires exactly one valid date", () => {
  assert.equal(sourceDay("2024-02-29.csv"), "2024-02-29");
  assert.equal(sourceDay("report_20240115.xlsx"), "2024-01-15");
  assert.equal(sourceDay("2024-02-01至2024-02-29.csv"), "");
  assert.equal(sourceDay("2023-02-29.tsv"), "");
  assert.equal(sourceDay("1202402299.xls"), "");
});

test("parallel scans and disabling during read cannot create duplicate or late writes", async t => {
  const { ctx, files, scanned, hooks } = await fixture(t);
  await configure(ctx, account, on);
  files.push(plays());
  let signal, resume;
  const started = new Promise(resolve => { signal = resolve; });
  const hold = new Promise(resolve => { resume = resolve; });
  hooks.before = () => { signal(); return hold; };
  const running = scanAccount(ctx, account, true);
  await started;
  await assert.rejects(scanAccount(ctx, account), /同步/);
  await syncDue(ctx);
  assert.deepEqual(scanned, [account.id]);
  await configure(ctx, account, { ...on, enabled: false });
  resume();
  await assert.rejects(running, /变化/);
  assert.equal(ctx.state.metrics.length, 0);
  assert.equal(settings(ctx, account).enabled, false);
  hooks.before = null;
  await configure(ctx, account, on);
  assert.equal((await scanAccount(ctx, account)).added, 1);
});

test("closing a directory or changing accounts midway blocks the old binding", async t => {
  const { ctx, files, hooks, center } = await fixture(t);
  await configure(ctx, account, on);
  files.push(fans());
  hooks.before = () => ctx.write(s => { s.accounts.find(a => a.id === account.id).identity = "changed"; });
  await assert.rejects(scanAccount(ctx, account), /变化/);
  assert.equal(ctx.state.accountMetrics.length, 0);
  const updated = ctx.state.accounts.find(a => a.id === account.id);
  await configure(ctx, updated, on);
  hooks.before = () => center.bind("其他运营");
  await assert.rejects(scanAccount(ctx, updated), /变化/);
  assert.equal(ctx.closed, true);
  assert.equal(ctx.state.accountMetrics.length, 0);
});

test("a changed opt-in between preview and commit invalidates the pending write", async t => {
  const { ctx, files } = await fixture(t);
  files.push(fans());
  await configure(ctx, account, on);
  const write = ctx.write;
  ctx.write = async (fn, state) => {
    await configure(ctx, account, { ...on, automatic: false });
    return write(fn, state);
  };
  await assert.rejects(scanAccount(ctx, account, true), /变化/);
  assert.deepEqual(ctx.state.accountMetrics, []);
  assert.deepEqual(settings(ctx, account).seen, []);
});

test("retrying after a failed local checkpoint reuses the committed Vault facts without duplicating them", async t => {
  const { ctx, files, vault } = await fixture(t);
  files.push(fans());
  await configure(ctx, account, on);
  const save = ctx.app.saveLocalStorage;
  ctx.app.saveLocalStorage = () => { throw new Error("unsafe-storage-error"); };
  await assert.rejects(scanAccount(ctx, account, true), /本机报表配置/);
  assert.equal(ctx.state.accountMetrics.length, 2);
  const revisions = vault.getMarkdownFiles().length;
  ctx.app.saveLocalStorage = save;
  assert.deepEqual(settings(ctx, account).seen, []);
  const result = await scanAccount(ctx, account, true);
  assert.equal(result.added, 0);
  assert.equal(result.duplicates, 2);
  assert.equal(vault.getMarkdownFiles().length, revisions);
  assert.deepEqual(settings(ctx, account).seen, [files[0].digest]);
});

test("errors and untrusted cell content cannot leak into notices, settings or Vault revisions", async t => {
  const { ctx, files, hooks, local, notices, vault } = await fixture(t);
  await configure(ctx, account, on);
  files.push({ name: "unsafe-name.csv", error: "unsafe-path" },
    csv("账号ID,统计日期,粉丝数\ndemo,2024-01-01,=unsafe-formula"),
    csv("<script>unsafe-payload</script>", "unsafe-file.exe"),
    csv("账号ID,统计日期,粉丝数,备注\ndemo,2024-01-03,90,<script>unsafe-value</script>"));
  await syncDue(ctx);
  assert.equal(settings(ctx, account).pending, 3);
  assert.deepEqual(settings(ctx, account).seen, [files[3].digest]);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.value), [90]);
  hooks.before = () => { throw new Error("unsafe-system-message"); };
  await syncDue(ctx);
  await syncDue(ctx);
  assert.equal(notices.filter(n => n.includes("未完成同步")).length, 1);
  const disk = vault.getMarkdownFiles().map(f => f.text).join("");
  assert.doesNotMatch(disk + JSON.stringify([...local]) + notices.join(""), /unsafe-|private-export|<script>/);
});

test("the automatic check finishes the report sync before composing this period's local review", async t => {
  const { ctx, center, files, local } = await fixture(t);
  const brand = ctx.state.brands[0];
  local.set("helm-social-device", "device-test");
  ctx.confirm = async () => true;
  await storeSettings(ctx, brand, { enabled: true, master: "device-test", cadence: "daily", folders: [] });
  await configure(ctx, account, on);
  const yesterday = periodFor(localDate(), "daily").from;
  files.push(plays(yesterday));
  await center.checkDue();
  assert.equal(ctx.state.metrics.length, 1);
  assert.equal(ctx.state.reports.length, 1);
  assert.equal(ctx.state.reports[0].method, "local");
  assert.match(ctx.state.reports[0].body, /公开案例.*1234/);
  await center.checkDue();
  assert.equal(ctx.state.reports.length, 1);
  assert.equal(ctx.state.metrics.length, 1);
});

test("a pending file is rechecked by content and name, then a confirmed review is remembered only locally", async t => {
  const { ctx, files, vault } = await fixture(t);
  const { readPending, parseFile, commit } = require("../src/helm-social-sync.js");
  const { planSync } = require("../src/helm-social-sync-data.js");
  await configure(ctx, account, on);
  const original = csv("粉丝数,点赞量\n118,50", "2024-01-08.csv");
  files.push(original);
  const { details: [item] } = await scanAccount(ctx, account);
  files[0] = csv("粉丝数,点赞量\n500,150", original.name);
  await assert.rejects(readPending(ctx, account, item), /内容有变/);
  files[0] = { ...original, name: "2024-01-09.csv" };
  await assert.rejects(readPending(ctx, account, item), /内容有变/);
  files[0] = original;
  const pending = await readPending(ctx, account, item);
  const plan = planSync(ctx.state, parseFile(ctx, account, pending.file, "total"));
  assert.equal(await commit(ctx, account, ctx.state, plan, new Map(), "import", pending.guard), 2);
  pending.finish();
  assert.equal(settings(ctx, account).pending, 0);
  assert.equal((await scanAccount(ctx, account)).files, 0);
  assert.ok(ctx.state.accountMetrics.every(m => m.day === "2024-01-08"));
  assert.equal(vault.getMarkdownFiles().some(f => f.text.includes(original.name) || f.text.includes(original.digest)), false);
  await assert.rejects(readPending(ctx, account, item), /已处理/);
});

test("previewing a pending report does not authorize a write after the local directory rules change", async t => {
  const { ctx, files } = await fixture(t);
  const { readPending, parseFile, commit } = require("../src/helm-social-sync.js");
  const { planSync } = require("../src/helm-social-sync-data.js");
  await configure(ctx, account, on);
  files.push(csv("统计日期,粉丝数\n2024-01-08,0"));
  const { details: [item] } = await scanAccount(ctx, account);
  const pending = await readPending(ctx, account, item);
  const plan = planSync(ctx.state, parseFile(ctx, account, pending.file, "total"));
  await configure(ctx, account, { ...on, automatic: false });
  await assert.rejects(commit(ctx, account, ctx.state, plan, new Map(), "import", pending.guard), /已变化/);
  assert.throws(() => pending.finish(), /已变化/);
  assert.equal(ctx.state.accountMetrics.length, 0);
});
