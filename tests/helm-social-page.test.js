const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { EMPTY, changesBetween, serialize, parseRevision, materialize } = require("../src/helm-social-model.js");
const { planSync, applySync } = require("../src/helm-social-sync-data.js");
const { undoImport, importBatches } = require("../src/helm-social-import.js");
const { pagePlatform, readerScript, extract, selection, metricDay, reviewPage } = require("../src/helm-social-page.js");

const account = { id: "creator1", name: "演示账号", identity: "demo1", brandId: "b", platform: "小红书", active: true };
const day = "2026-02-01";
const packet = {
  blocked: false, identity: "demo1", tables: [],
  cards: [{ label: "粉丝数", value: "567" }, { label: "昨日阅读量", value: "12,000" }, { label: "收藏", value: "0", context: "今日" }]
};
function context(a = account) {
  let id = 0;
  const state = { ...EMPTY(), brands: [{ name: "演示", id: "b" }], accounts: [a] };
  return {
    state, brandId: "b", accountId: a.id, today: () => day, id: key => key + ++id,
    async isFresh(expected) { return expected === state; },
    async write(fn, expected) { assert.equal(state, expected); fn(state); }
  };
}

test("webview routes allow creator analytics but exclude non-dashboard locations even in guest code", () => {
  assert.equal(pagePlatform("https://creator.xiaohongshu.com/new/home"), "小红书");
  assert.equal(pagePlatform("https://creator.douyin.com/creator-micro/data-center/overview"), "抖音");
  assert.equal(pagePlatform("https://member.bilibili.com/platform/data-up/video"), "B站");
  const script = readerScript();
  for (const address of ["https://creator.xiaohongshu.com/login", "https://creator.douyin.com/message", "https://passport.bilibili.com/login",
    "https://member.bilibili.com/platform/home#/login", "https://member.bilibili.com/platform/data-up/wallet",
    "https://creator.douyin.com/creator-micro/home#verify", "http://creator.xiaohongshu.com/",
    "https://creator.xiaohongshu.com.evil.example/new/home", "https://me@creator.xiaohongshu.com/",
    "https://creator.douyin.com:8443/", "https://other.example/"]) {
    assert.equal(pagePlatform(address), "");
    assert.equal(vm.runInNewContext(script, { URL, location: { href: address } }), null);
  }
});

test("pages require a valid scoped owner, reject another public ID and do not infer login from the page URL", () => {
  const ctx = context();
  assert.equal(extract(ctx, account, packet).matched, true);
  assert.equal(extract(ctx, account, { ...packet, identity: "" }).matched, false);
  assert.throws(() => extract(ctx, account, { ...packet, identity: "other" }), /不符/);
  assert.throws(() => extract(ctx, account, { ...packet, blocked: true }), /验证/);
  assert.throws(() => extract(ctx, account, { ...packet, cards: Array(49).fill({}) }), /可靠识别/);
  const noId = { ...account, identity: "" };
  const other = context(noId);
  other.state.accounts.push({ ...account, id: "other" });
  assert.throws(() => extract(other, noId, packet), /不符/);
  ctx.state.accounts = [{ ...account, active: false, deleted: true }];
  assert.throws(() => extract(ctx, account, packet), /变化/);
});

test("a page import records only normalized points, handles zero, deduplicates and is reversible across mixed batches", () => {
  const ctx = context();
  const data = extract(ctx, account, packet);
  const chosen = data.items.map(item => ({ day: metricDay(item.hint, day), include: true, mode: item.mode }));
  const parsed = selection(ctx, account, data, chosen, []);
  const at = "2026-02-01T00:00:00Z";
  assert.deepEqual(parsed.rows.map(m => [m.metric, m.value, m.day, m.mode]),
    [["粉丝数", 567, day, "total"], ["阅读量", 12000, "2026-01-31", "daily"], ["收藏量", 0, day, "daily"]]);
  const state = ctx.state;
  applySync(state, planSync(state, parsed), new Map(), "page", ctx.id, at);
  assert.equal(planSync(state, parsed).duplicates, 3);
  const page = state.accountMetrics[0].batchId;
  const corrected = planSync(state, { rows: [{ ...parsed.rows[0], value: 999 }] });
  applySync(state, corrected, new Map([[corrected.conflicts[0].key, 0]]), "import", ctx.id, at);
  const report = state.accountMetrics[0].batchId;
  assert.equal(importBatches(state, "b").length, 2);
  const event = { schema: 1, id: "hs-page", at, changes: changesBetween(EMPTY(), state, new Map()) };
  const loaded = materialize([parseRevision(serialize(event), { name: "hs-page.md" })]).state;
  assert.doesNotMatch(JSON.stringify(loaded.accountMetrics), /demo1|昨日阅读量|12,000/);
  undoImport(loaded, "b", report);
  assert.equal(loaded.accountMetrics[0].source, "page");
  assert.equal(loaded.accountMetrics[0].value, 567);
  undoImport(loaded, "b", page);
  assert.equal(loaded.accountMetrics.length, 0);
});

test("dashboard tables need a date or work ID, ignore malformed columns and require an explicit selection", () => {
  const ctx = context();
  const result = extract(ctx, account, { ...packet, cards: [], tables: [
    { headers: ["日期", "阅读量", "分享量"], rows: [["2026-01-30", "355", "3"]] },
    { headers: ["笔记ID", "笔记标题", "收藏数"], rows: [["note123", "公开笔记", "44"]] },
    { headers: ["日期", "私信内容", "阅读量"], rows: [["2026-02-01", "private", "10000"]] }
  ] });
  assert.equal(result.tables.length, 2);
  assert.doesNotMatch(JSON.stringify(result), /私信|private/);
  assert.throws(() => selection(ctx, account, result, [], []), /至少选择/);
  const parsed = selection(ctx, account, result, [], [{ include: true, mode: "daily" }, { include: true, mode: "total", day }]);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.publications.length, 1);
  assert.equal(ctx.state.publications.length, 0);
  applySync(ctx.state, planSync(ctx.state, parsed), new Map(), "page", ctx.id, "2026-02-01T02:33:00Z");
  assert.equal(ctx.state.metrics[0].source, "page");
  undoImport(ctx.state, "b", ctx.state.metrics[0].batchId);
  assert.equal(ctx.state.metrics.length, 0);
  assert.equal(ctx.state.accountMetrics.length, 0);
});

test("review is read-only until the missing identity is confirmed and the guest remains current", async () => {
  const ctx = context(), boxes = [], buttons = new Map();
  let closed = false, stale = true;
  Object.assign(ctx, {
    dialog() { return { node: { classList: { add() {} } }, close() { closed = true; } }; },
    el(parent, tag) { const el = {}; if (tag === "input") boxes.push(el); return el; },
    input: (p, key, value) => ({ value }), select: (p, key, value) => ({ value }),
    btn: (p, key, fn) => buttons.set(key, fn), notice() {}
  });
  reviewPage(ctx, account, extract(ctx, account, { ...packet, identity: "" }), () => {
    if (stale) throw new Error("导航已变化");
  }, () => {});
  const confirm = buttons.get("核对并保存");
  assert.equal(boxes[0].checked, false);
  assert.equal(boxes[1].checked, false);
  await assert.rejects(confirm(), /登录的账号/);
  boxes[0].checked = true;
  await assert.rejects(confirm(), /导航已变化/);
  assert.equal(ctx.state.accountMetrics.length, 0);
  stale = false;
  await confirm();
  assert.equal(closed, true);
  assert.equal(ctx.state.accountMetrics.length, 2);
});
