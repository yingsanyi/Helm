const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { listSources, canReadSource, validateSource, readVault } = require("../src/helm-social-vault-reports.js");
const { MAX_IMPORT_BYTES } = require("../src/helm-social-import.js");
const { EMPTY } = require("../src/helm-social-model.js");
const { configure, scanAccount, syncDue, settings, readPending } = require("../src/helm-social-sync.js");
const inbox = require("../src/helm-social-inbox.js");

const hash = data => crypto.createHash("sha256").update(data).digest("hex");
const folder = path => ({ kind: "folder", path });
const file = path => ({ kind: "file", path });
const collect = async generator => {
  const items = [];
  for await (const report of generator) items.push(report);
  return items;
};

function fixture() {
  const account = { id: "owner", brandId: "brand", platform: "小红书", active: true, name: "创作者", identity: "demo" };
  const nodes = new Map(), calls = [], excluded = ["保密"];
  const vault = {
    configDir: "系统",
    getAbstractFileByPath: key => nodes.get(key),
    getAllLoadedFiles: () => [...nodes.values()],
    async readBinary(node) {
      calls.push(node.path);
      return node.bytes.buffer;
    }
  };
  const app = { vault, metadataCache: { getFileCache: node => ({ frontmatter: node.meta }) } };
  const plugin = {
    app, settings: { hiddenModuleFolders: ["隐藏"], secureJournalFolder: "日记", folderBindings: { cards: "卡片" } },
    getPrivacyExcludedFolders: () => excluded
  };
  const ctx = { app, plugin, rootPath: "内容计划", state: { accounts: [{ ...account }] } };
  function add(key, body) {
    const name = key.split("/").pop();
    const bytes = new TextEncoder().encode(body);
    const node = body == null ? { path: key, name, children: [] } :
      { path: key, name, bytes, stat: { size: bytes.byteLength, mtime: nodes.size + 1 } };
    const parent = key.split("/").slice(0, -1).join("/");
    nodes.set(key, node);
    if (parent) (nodes.get(parent) || add(parent)).children.push(node);
    return node;
  }
  const scan = (source, seen, guard) => collect(readVault(ctx, account, source, seen, guard));
  return { account, ctx, vault, plugin, nodes, calls, add, scan, excluded };
}

test("picker offers only current eligible Vault paths and never reads content while listing or binding", async () => {
  const { ctx, account, add, calls, plugin } = fixture();
  const hidden = ["隐藏", "保密", "日记", "系统", ".git", ".obsidian", "运营记录", "内容计划/运营记录", "卡片",
    "dist", "node_modules", "secret.helm-workspace", "nested/.hidden"];
  for (const root of hidden) add(root + "/a.csv", "test");
  for (const name of ["readme.md", "book.csv.helm-enc", "key.helm-file-enc.csv", "~$temp.xlsx", ".test.tsv", "file.pdf"]) {
    add("报表/" + name, "test");
  }
  add("报表/private.csv", "test").meta = { helm_private: true };
  add("报表/disabled.csv", "test").meta = { helm_ai: false };
  const files = ["报表/data.CSV", "报表/renamed.TSV", "报表/月报.XLSX", "内容计划/周报.xls", "stats.csv"];
  for (const name of files) add(name, "test");
  const options = listSources(ctx, "folder");
  assert.ok(options.includes("报表"));
  assert.ok(options.includes("内容计划"));
  assert.ok(hidden.every(h => !options.includes(h)));
  assert.deepEqual(new Set(listSources(ctx, "file")), new Set(files));
  assert.deepEqual(await validateSource(ctx, account, { ...file("stats.csv"), extra: true }), file("stats.csv"));
  assert.deepEqual(await validateSource(ctx, account, folder("报表")), folder("报表"));
  for (const source of [null, {}, folder(""), folder("/"), folder("stats.csv"), file("报表"), file("报表/../stats.csv"),
    file("missing.tsv"), file("报表/.test.tsv"), file("/etc/secret.csv"), file("C:\\temp\\test.csv"), ...hidden.map(folder)]) {
    assert.equal(canReadSource(ctx, account, source), false);
    await assert.rejects(validateSource(ctx, account, source), /来源不可用/);
  }
  plugin.getPrivacyExcludedFolders = () => null;
  assert.deepEqual(listSources(ctx, "file"), []);
  assert.equal(canReadSource(ctx, account, file("stats.csv")), false);
  assert.deepEqual(calls, []);
});

test("a file binding sees replacements at the same path, never neighboring reports or subfolders", async () => {
  const { scan, add, calls, nodes } = fixture();
  const one = add("本月/粉丝.csv", "粉丝数\n22");
  add("本月/其他.csv", "ignore");
  add("本月/旧档/粉丝.csv", "old");
  const source = file(one.path);
  const [first] = await scan(source);
  assert.equal(first.name, "粉丝.csv");
  assert.equal(first.digest, hash(one.bytes));
  assert.deepEqual(first.bytes, one.bytes);
  assert.equal(first.valid(), true);
  assert.deepEqual(calls, [source.path]);
  const seen = new Set([first.digest]);
  assert.deepEqual(await scan(source, seen), []);
  const replacement = add(source.path, "粉丝数\n25");
  assert.equal(first.valid(), false);
  const [next] = await scan(source, seen);
  assert.equal(next.digest, hash(replacement.bytes));
  assert.equal(next.valid(), true);
  assert.equal(seen.size, 1);
  nodes.delete(source.path);
  assert.equal(next.valid(), false);
  await assert.rejects(scan(source), /来源不可用/);
  assert.ok(calls.every(key => key === source.path));
});

test("folder scan is shallow and obeys privacy rules even for mislinked children and hidden files", async () => {
  const { scan, add, calls, nodes } = fixture();
  const data = "粉丝数\n233";
  add("专用/2026-01-10.csv", data);
  add("专用/2026-01-11.csv", data);
  add("专用/复制-20260111.csv", data);
  add("专用/已归档/old.xlsx", "hidden");
  add("专用/任意.md", "hidden");
  add("专用/~temp.xls", "hidden");
  add("专用/private.csv", "hidden").meta = { helm_private: true };
  const outside = add("专用2/outside.csv", "hidden");
  nodes.get("专用").children.push(outside);
  const reports = await scan(folder("专用"));
  assert.deepEqual(reports.map(item => item.digest), ["2026-01-11", "2026-01-10"].map(day => hash(day + "/" + hash(data))));
  assert.equal(calls.length, 3);
  assert.ok(calls.every(key => key.startsWith("专用/") && !key.includes("旧") && !key.includes("hidden")));
  const seen = new Set(reports.map(item => item.digest));
  assert.deepEqual(await scan(folder("专用"), seen), []);
});

test("account, source, privacy and stale-file guards cover asynchronous reads and later commits", async () => {
  for (const change of ["disabled", "profile", "brand", "platform", "private", "folder", "closed", "file"]) {
    const { scan, add, ctx, vault, nodes, excluded } = fixture();
    add("来源/报表.csv", "metric");
    const source = folder("来源");
    const [prior] = await scan(source);
    const read = vault.readBinary;
    vault.readBinary = async node => {
      if (change === "disabled") ctx.state.accounts[0].active = false;
      if (change === "profile") ctx.state.accounts[0].identity = "different";
      if (change === "brand") ctx.brandId = "different";
      if (change === "platform") ctx.platform = "抖音";
      if (change === "private") excluded.push("来源");
      if (change === "closed") ctx.closed = true;
      if (change === "file") nodes.delete(node.path);
      if (change === "folder") nodes.delete(source.path);
      return read(node);
    };
    await assert.rejects(scan(source), /来源不可用/);
    assert.equal(prior.valid(), false);
  }
});

test("invalid, oversize, changing and inaccessible reports cannot return partial contents or leak errors", async () => {
  const { scan, add, calls, vault } = fixture();
  add("来源/空.csv", "");
  add("来源/过大.xlsx", "nothing").stat.size = MAX_IMPORT_BYTES + 1;
  add("来源/变化.tsv", "value");
  add("来源/异常.xls", "value");
  add("来源/不完整.csv", "value");
  const read = vault.readBinary;
  vault.readBinary = async node => {
    if (node.name === "异常.xls") throw new Error("private-message");
    if (node.name === "变化.tsv") node.stat.mtime++;
    if (node.name === "不完整.csv") return new ArrayBuffer(0);
    return read(node);
  };
  const reports = await scan(folder("来源"));
  assert.equal(reports.length, 5);
  assert.ok(reports.every(item => item.error && !item.digest && !item.bytes));
  assert.equal(JSON.stringify(reports).includes("private-message"), false);
  assert.deepEqual(calls, ["来源/变化.tsv"]);
});

test("processed reports do not exhaust the per-run item limit, cancellation prevents further reads", async () => {
  const { scan, add, calls } = fixture();
  const source = folder("来源");
  for (let n = 0; n < 36; n++) add("来源/" + n + ".csv", "report" + n);
  const reports = await scan(source);
  assert.equal(reports.length, 33);
  assert.match(reports.at(-1).error, /32 份/);
  const seen = new Set(reports.filter(item => item.digest).map(item => item.digest));
  assert.equal((await scan(source, seen)).length, 4);
  calls.length = 0;
  await assert.rejects(scan(source, seen, () => {
    if (calls.length) throw new Error("stopped");
  }), /stopped/);
  assert.equal(calls.length, 1);
});

test("real desktop adapter rejects symlinks, hard links and directory aliases before Vault.readBinary", async t => {
  const { ctx, account, vault, scan, add } = fixture();
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "helm-vault-reports-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const root = path.join(home, "test-vault"), base = path.join(root, "exports");
  await fs.mkdir(base, { recursive: true });
  vault.adapter = { getBasePath: () => root };
  const original = path.join(home, "outside.csv");
  await fs.writeFile(original, "outside");
  await fs.writeFile(path.join(base, "safe.csv"), "safe");
  await fs.link(original, path.join(base, "hard.csv"));
  await fs.symlink(base, path.join(root, "alias"), "junction");
  add("alias/safe.csv", "safe");
  add("exports/hard.csv", "outside");
  add("exports/safe.csv", "safe");
  if (process.platform !== "win32") {
    await fs.symlink(original, path.join(base, "unsafe.csv"));
    add("exports/unsafe.csv", "outside");
    await assert.rejects(validateSource(ctx, account, file("exports/unsafe.csv")), /来源不可用/);
  }
  await assert.rejects(validateSource(ctx, account, folder("alias")), /来源不可用/);
  await assert.rejects(scan(file("alias/safe.csv")), /来源不可用/);
  await assert.rejects(scan(file("exports/hard.csv")), /来源不可用/);
  const reads = [];
  vault.readBinary = async node => {
    reads.push(node.path);
    return fs.readFile(path.join(root, node.path));
  };
  const rows = await scan(folder("exports"));
  assert.deepEqual(reads, ["exports/safe.csv"]);
  assert.equal(rows.filter(row => row.bytes).length, 1);
  assert.equal(rows.filter(row => row.error).length, process.platform === "win32" ? 1 : 2);
  assert.equal(JSON.stringify(rows).includes(home), false);
  vault.readBinary = async node => {
    const location = path.join(root, node.path);
    const bytes = await fs.readFile(location);
    await fs.writeFile(location, "edited");
    return bytes;
  };
  assert.match((await scan(file("exports/safe.csv")))[0].error, /正在变化/);
});

function integration() {
  const setup = fixture();
  const { ctx, account } = setup;
  const local = new Map(), notices = [];
  let id = 0;
  ctx.app.loadLocalStorage = key => structuredClone(local.get(key));
  ctx.app.saveLocalStorage = (key, value) => local.set(key, structuredClone(value));
  const other = { ...account, id: "other", brandId: "other-brand", platform: "B站", name: "另一账号", identity: "another" };
  ctx.state = {
    ...EMPTY(), brands: [{ id: account.brandId, name: "甲" }, { id: other.brandId, name: "乙" }],
    accounts: [{ ...account }, { ...other }]
  };
  ctx.isFresh = async () => true;
  ctx.today = () => "2026-03-31";
  ctx.id = type => type + "-" + ++id;
  ctx.notice = msg => notices.push(msg);
  ctx.write = async (change, expected) => {
    assert.equal(expected, ctx.state);
    const next = structuredClone(ctx.state);
    change(next);
    ctx.state = next;
  };
  const bind = (owner, source, options = {}) => configure(ctx, owner,
    { enabled: true, automatic: true, mode: "total", trust: false, source, ...options });
  return { ...setup, other, bind, local, notices };
}

test("account bindings exclude equal paths and direct overlaps in either order, but subfolders remain independent", async () => {
  const { ctx, bind, add, account, other } = integration();
  const parent = folder("导出"), direct = file("导出/账号.csv"), nested = folder("导出/另一账号");
  add(direct.path, "data");
  add(nested.path);
  await bind(account, parent);
  await assert.rejects(bind(other, parent), /其他账号/);
  await assert.rejects(bind(other, direct), /其他账号/);
  await bind(other, nested);
  assert.deepEqual(settings(ctx, other).source, nested);
  await configure(ctx, account, { enabled: false });
  await bind(other, direct);
  await assert.rejects(bind(account, direct), /其他账号/);
  await assert.rejects(bind(account, parent), /其他账号/);
  assert.equal(settings(ctx, account).enabled, false);
});

test("automatic detection follows updates to the same report, deduplicates observations and stops after unbinding", async () => {
  const { ctx, add, bind, account, calls, notices } = integration();
  const source = file("导出/month.csv");
  const original = "账号ID,日期,粉丝数\ndemo,2026-03-05,15";
  add(source.path, original);
  add("导出/unbound.csv", "账号ID,日期,粉丝数\ndemo,2026-03-08,2500");
  await bind(account, source, { automatic: false });
  await syncDue(ctx);
  assert.equal(calls.length, 0);
  assert.equal((await scanAccount(ctx, account)).added, 1);
  await bind(account, source);
  assert.equal((await scanAccount(ctx, account)).files, 0);
  add(source.path, original + "\ndemo,2026-03-06,19");
  await syncDue(ctx);
  assert.deepEqual(ctx.state.accountMetrics.map(row => row.value), [15, 19]);
  assert.equal(settings(ctx, account).seen.length, 2);
  assert.equal((await scanAccount(ctx, account)).files, 0);
  assert.equal(JSON.stringify(ctx.state).includes("month.csv"), false);
  assert.equal(notices.length, 1);
  assert.ok(calls.every(name => name === source.path));
  await configure(ctx, account, { enabled: false });
  const reads = calls.length;
  add(source.path, original + "\ndemo,2026-03-07,23");
  await syncDue(ctx);
  await assert.rejects(scanAccount(ctx, account), /启用/);
  assert.equal(calls.length, reads);
  assert.equal(ctx.state.accountMetrics.length, 2);
});

test("rechecking visibility prevents pending and automatic writes after report access is revoked", async () => {
  const { ctx, bind, add, account, excluded, calls } = integration();
  const report = add("来源/metrics.csv", "日期,点赞量\n2026-03-09,150");
  const source = folder("来源");
  await bind(account, source);
  const result = await scanAccount(ctx, account);
  assert.equal(result.pending, 1);
  const review = await readPending(ctx, account, result.details[0]);
  report.meta = { helm_private: true };
  assert.throws(review.guard, /变化/);
  assert.equal((await scanAccount(ctx, account)).files, 0);
  report.meta = undefined;
  await bind(account, source, { trust: true });
  const write = ctx.write;
  ctx.write = async (...args) => {
    report.meta = { helm_ai: false };
    return write(...args);
  };
  await assert.rejects(scanAccount(ctx, account), /变化/);
  assert.equal(ctx.state.accountMetrics.length, 0);
  assert.equal(settings(ctx, account).seen.length, 0);
  excluded.push("来源");
  const before = calls.length;
  await syncDue(ctx);
  await assert.rejects(scanAccount(ctx, account), /保护/);
  assert.equal(calls.length, before);
  assert.equal(ctx.state.accountMetrics.length, 0);
});

test("pre-binding local inbox configuration still scans the inbox and switches only after an explicit Vault binding", async t => {
  const { ctx, account, bind, calls, local, add } = integration();
  let scans = 0;
  t.mock.method(inbox, "ensureInbox", async () => {});
  t.mock.method(inbox, "readInbox", async function* (_, a, seen) {
    scans++;
    assert.equal(a.id, account.id);
    const bytes = new TextEncoder().encode("账号ID,日期,粉丝数\ndemo,2026-03-01,87");
    const digest = hash(bytes);
    if (!seen.has(digest)) yield { name: "legacy.csv", digest, bytes };
  });
  await bind(account, undefined);
  const stored = [...local.values()][0];
  delete stored.source;
  await syncDue(ctx);
  assert.deepEqual(settings(ctx, account).source, { kind: "inbox", path: "" });
  assert.deepEqual(calls, []);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.value), [87]);
  add("新报表.csv", "账号ID,日期,粉丝数\ndemo,2026-03-02,101");
  await bind(account, file("新报表.csv"));
  assert.equal(settings(ctx, account).seen.length, 0);
  await syncDue(ctx);
  assert.equal(scans, 1);
  assert.deepEqual(calls, ["新报表.csv"]);
  assert.deepEqual(ctx.state.accountMetrics.map(m => m.value), [87, 101]);
});
