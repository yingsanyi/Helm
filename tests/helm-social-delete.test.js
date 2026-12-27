const test = require("node:test");
const assert = require("node:assert/strict");
const { deleteAccount, clearDeletedLocal } = require("../src/helm-social-delete.js");
const { SocialStore, EMPTY, serialize, materialize, changesBetween } = require("../src/helm-social-model.js");
const { changeRelease, planPublication } = require("../src/helm-social-workflow.js");
const { checkKey, localStatus, renderAccounts } = require("../src/helm-social-accounts.js");
const { browserKey } = require("../src/helm-social-webview.js");
const { scopeKey, validOwner } = require("../src/helm-social-sync.js");
const api = require("../src/helm-social-official.js");

const at = "2024-01-02T01:00:00.000Z";
const marker = { id: "a", brandId: "b", platform: "抖音", name: "已删除账号", active: false, deleted: true };
const event = (id, changes) => ({ id, schema: 1, at, changes });

async function fixture(active = true, history = false) {
  const account = { id: "a", brandId: "b", platform: "抖音", name: "一号", identity: "original", active, goal: "播放量" };
  const peer = { ...account, id: "p", name: "二号", identity: "other" };
  const state = EMPTY();
  state.brands.push({ id: "b", name: "团队" });
  state.accounts.push(account, peer);
  if (history) {
    state.works.push({ id: "w", brandId: "b", versionId: "one", title: "标题", body: "保留正文", targetId: "a", assetPaths: ["素材/图.png"] });
    for (const status of ["published", "review", "scheduled", "ready", "failed", "submitted", "unknown", "cancelled"]) {
      state.publications.push({ id: status, brandId: "b", workId: "w", platform: account.platform, accountId: "a",
        accountIdentity: account.identity, status, confirmedAt: at, scheduledAt: "2024-01-03T13:00", attempts: [] });
    }
    state.publications.push({ ...state.publications[2], id: "peer", accountId: "p", accountIdentity: peer.identity });
    state.metrics.push({ id: "m", brandId: "b", accountId: "a", publicationId: "published", value: 55, metric: "播放量" });
    state.accountMetrics.push({ id: "am", brandId: "b", accountId: "a", source: "manual", mode: "total",
      day: "2024-01-02", value: 15, metric: "粉丝数" });
    state.reports.push({ id: "report", brandId: "b", body: "复盘", accountRefs: { A1: "a" } });
  }
  const folder = { path: "运营/运营记录", children: [] };
  function add(path, text) {
    assert.ok(!folder.children.some(f => f.path === path));
    const file = { path, text, name: path.split("/").pop(), extension: "md", stat: { mtime: 1, size: text.length } };
    folder.children.push(file);
    return file;
  }
  const base = event("hs-base", changesBetween(EMPTY(), state, new Map()));
  add(folder.path + "/hs-base.md", serialize(base));
  const local = new Map();
  const vault = {
    configDir: "Config", getAbstractFileByPath: path => path === folder.path ? folder : null,
    read: async f => f.text, create: async (path, text) => add(path, text)
  };
  const app = { vault, loadLocalStorage: k => local.get(k), saveLocalStorage: (k, value) => local.set(k, value) };
  const plugin = { app, settings: { socialFolder: "运营" }, getPrivacyExcludedFolders: () => [] };
  const store = new SocialStore(plugin);
  const prompts = [], notices = [];
  const ctx = {
    plugin, app, rootPath: "运营", brandId: "b", accountId: "", brand: state.brands[0],
    get state() { return store.state; }, get accounts() { return store.state.accounts; },
    write: (fn, before) => store.write(fn, before), isFresh: before => store.isFresh(before),
    confirm: async (...args) => { prompts.push(args); return true; }, notice: m => notices.push(m), refresh() {}
  };
  const keys = a => [checkKey(a), browserKey(a), scopeKey(ctx, a)];
  for (const a of [account, peer]) for (const k of keys(a)) local.set(k, "本机配置");
  await store.refresh();
  return { account, peer, ctx, store, keys, local, prompts, notices, base, folder, add };
}

test("active and disabled profiles each offer deletion, disappear from management and free only their own local settings", async () => {
  for (const active of [true, false]) {
    const { ctx, account, peer, keys, local, folder, prompts } = await fixture(active);
    const paint = () => {
      const buttons = [];
      const doc = { createElementNS: () => ({ ownerDocument: doc, appendChild() {}, setAttribute() {} }) };
      const view = Object.create(ctx);
      view.el = () => doc.createElementNS();
      view.btn = (_, name, action) => { if (name === "删除账号") buttons.push(action); return {}; };
      renderAccounts(view, {});
      return buttons;
    };
    const buttons = paint();
    assert.equal(buttons.length, 2);
    await buttons[0]();
    assert.equal(paint().length, 1);
    assert.match(prompts[0][0], /团队.*抖音.*一号/);
    assert.match(prompts[0][1], /不会注销平台账号/);
    assert.deepEqual(ctx.state.accounts, [marker, peer]);
    assert.equal(folder.children.length, 2);
    assert.doesNotMatch(folder.children[1].text, /一号|original|播放量/);
    assert.equal(validOwner(ctx, account), false);
    for (const k of keys(account)) assert.equal(local.get(k), null);
    for (const k of keys(peer)) assert.equal(local.get(k), "本机配置");
    await assert.rejects(deleteAccount(ctx, account), /变化/);
  }
});

test("confirmation is scoped to one immutable snapshot and can be cancelled without side effects", async () => {
  const { ctx, account, peer, keys, local, folder } = await fixture();
  ctx.confirm = async () => false;
  assert.equal(await deleteAccount(ctx, account), false);
  ctx.accountId = peer.id;
  await assert.rejects(deleteAccount(ctx, account), /变化/);
  ctx.accountId = "";
  ctx.confirm = async () => {
    await ctx.write(s => { s.accounts[0].name = "已更名"; });
    return true;
  };
  await assert.rejects(deleteAccount(ctx, account), /变化/);
  assert.equal(folder.children.length, 2);
  assert.equal(ctx.state.accounts[0].name, "已更名");
  for (const k of keys(account)) assert.equal(local.get(k), "本机配置");
});

test("deleting preserves drafts, final releases, metrics and reports, drops pending schedules and allows actual platform outcomes", async () => {
  const { ctx, account, prompts, folder } = await fixture(true, true);
  const before = structuredClone(ctx.state);
  await deleteAccount(ctx, account);
  const next = ctx.state;
  assert.match(prompts[0][1], /取消 4 条.*\n保留 2 条待核实/);
  assert.match(prompts[0][1], /1 份草稿/);
  assert.match(prompts[0][1], /1 条已公开作品和 2 项历史指标/);
  assert.doesNotMatch(folder.children[1].text, /保留正文|素材|一号|original/);
  assert.deepEqual(next.works[0], { ...before.works[0], targetId: "" });
  for (const key of ["reports", "metrics", "accountMetrics"]) assert.deepEqual(next[key], before[key]);
  for (const row of next.publications) {
    if (["scheduled", "ready", "failed", "review"].includes(row.id)) {
      assert.equal(row.status, "cancelled");
      assert.equal(row.confirmedAt, "");
    } else assert.deepEqual(row, before.publications.find(v => v.id === row.id));
  }
  assert.throws(() => planPublication(next, next.works[0], account, { title: "x", body: "y" }), /账号/);
  await ctx.write(s => {
    changeRelease(s, "submitted", "published", { url: "https://douyin.com/video/12345", publishedAt: at });
    changeRelease(s, "unknown", "notSent");
  });
  assert.equal(ctx.state.publications.find(p => p.id === "submitted").status, "published");
  assert.equal(ctx.state.publications.find(p => p.id === "unknown").status, "cancelled");
});

test("an offline schedule can merge after deletion without mutating cached revisions and two deletions coalesce", async () => {
  const { base, ctx, account } = await fixture();
  const before = ctx.state;
  const edit = structuredClone(before);
  edit.works.push({ id: "w", brandId: "b", targetId: "a" });
  edit.publications.push({ id: "late", brandId: "b", workId: "w", accountId: "a", status: "ready" });
  const late = event("hs-other", changesBetween(before, edit, new Map()));
  await deleteAccount(ctx, account);
  const changes = changesBetween(before, ctx.state, materialize([base]).heads);
  const revisions = [base, late, event("hs-mac", changes), event("hs-win", changes)];
  for (const events of [revisions, [...revisions].reverse()]) {
    const merged = materialize(events);
    assert.equal(merged.conflicts.length, 0);
    assert.equal(merged.state.publications[0].status, "cancelled");
    assert.equal(merged.state.works[0].targetId, "");
  }
  assert.equal(late.changes.find(op => op.key === "publications").value.status, "ready");
  assert.equal(late.changes.find(op => op.key === "works").value.targetId, "a");
});

test("a conflicting rename cannot resurrect a deleted profile or restore a previous sync permission", async () => {
  const { add, folder, account, store, ctx } = await fixture();
  await deleteAccount(ctx, account);
  const rename = event("hs-rename", [{ key: "accounts", id: "a", parents: ["hs-base"], value: { ...account, name: "冲突" } }]);
  add(folder.path + "/hs-rename.md", serialize(rename));
  await store.refresh();
  const conflict = store.conflicts[0];
  await assert.rejects(store.resolve(conflict, conflict.versions.find(v => !v.value.deleted)), /已删除/);
  await store.resolve(conflict, conflict.versions.find(v => v.value.deleted));
  assert.equal(store.ready, true);
  assert.deepEqual(ctx.state.accounts[0], marker);
});

function linked(t, fail = false) {
  const config = { origin: "https://operator.example", provider: "douyin", revision: "original", ref: "sample" };
  const calls = [];
  t.mock.method(api, "binding", () => ({ ...config }));
  t.mock.method(api, "disconnect", async () => {
    calls.push("disconnect");
    if (fail) throw new Error("sensitive upstream detail");
  });
  t.mock.method(api, "forget", () => calls.push("forget"));
  return { calls, config };
}

test("remote disconnect and local credential cleanup require explicit approval of the same connection", async t => {
  const { ctx, account } = await fixture();
  const { calls, config } = linked(t);
  ctx.confirm = async (_, detail, label) => {
    assert.match(detail, /operator\.example/);
    assert.match(label, /断开连接/);
    return false;
  };
  assert.equal(await deleteAccount(ctx, account), false);
  assert.deepEqual(calls, []);
  ctx.confirm = async () => { config.revision = "changed"; return true; };
  await assert.rejects(deleteAccount(ctx, account), /变化/);
  assert.deepEqual(calls, []);
  ctx.confirm = async () => true;
  await deleteAccount(ctx, account);
  assert.deepEqual(calls, ["disconnect", "forget"]);
});

test("when the service cannot confirm revocation, the user may cancel or explicitly remove only the local connection", async t => {
  const { ctx, account, notices } = await fixture(false);
  const { calls } = linked(t, true);
  const choices = [true, false, true, true];
  ctx.confirm = async () => choices.shift();
  assert.equal(await deleteAccount(ctx, account), false);
  assert.deepEqual(calls, ["disconnect"]);
  assert.equal(ctx.state.accounts[0].deleted, undefined);
  assert.equal(await deleteAccount(ctx, account), true);
  assert.deepEqual(calls, ["disconnect", "disconnect", "forget"]);
  assert.ok(notices.some(m => m.includes("未确认服务端已断开")));
  assert.doesNotMatch(notices.join(""), /sensitive upstream/);
});

test("synced cleanup ignores non-deleted records, never inspects credentials and tolerates local storage failures", async t => {
  const { account, ctx, peer, store, local, keys } = await fixture();
  const add = event("hs-remote", [{ key: "accounts", id: "a", parents: ["hs-base"], value: marker }]);
  const accessed = [];
  t.mock.method(api, "binding", () => accessed.push("binding"));
  t.mock.method(api, "disconnect", () => accessed.push("disconnect"));
  t.mock.method(api, "forget", () => accessed.push("forget"));
  assert.equal(clearDeletedLocal(ctx, account), false);
  const expected = keys(account);
  await ctx.app.vault.create("运营/运营记录/hs-remote.md", serialize(add));
  ctx.app.saveLocalStorage = (k, v) => {
    if (k === expected[0]) throw new Error("offline");
    local.set(k, v);
  };
  await store.refresh();
  assert.equal(store.ready, true);
  assert.equal(local.get(expected[1]), null);
  assert.equal(local.get(expected[2]), null);
  assert.equal(localStatus(ctx, ctx.state.accounts[0]).verified, false);
  assert.equal(clearDeletedLocal(ctx, peer), false);
  assert.deepEqual(accessed, []);
});

test("a failed Vault write cannot claim successful deletion or keep using a credential already disconnected", async t => {
  const { ctx, account, local, keys, notices } = await fixture();
  const { calls } = linked(t);
  ctx.write = async () => { throw new Error("目录变化"); };
  await assert.rejects(deleteAccount(ctx, account), /目录变化/);
  assert.deepEqual(calls, ["disconnect", "forget"]);
  assert.equal(ctx.state.accounts[0].deleted, undefined);
  for (const k of keys(account)) assert.equal(local.get(k), "本机配置");
  assert.match(notices.join(""), /已断开.*删除尚未确认/);
  assert.doesNotMatch(notices.join(""), /已从 Helm 删除/);
});
