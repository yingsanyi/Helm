const test = require("node:test");
const assert = require("node:assert/strict");
const { accountSummary, indexFacts, seriesFor, renderTrends } = require("../src/helm-social-trends.js");

const a = { id: "a", brandId: "edu", platform: "小红书", name: "科普号", identity: "secret-identity" };
const b = { id: "b", brandId: "edu", platform: "B站", name: "课程号" };
const c = { id: "c", brandId: "personal", platform: "小红书", name: "private-account" };
const facts = (day, value, metric = "粉丝数", mode = "total", owner = a) => ({
  day, value, metric, mode, accountId: owner.id, brandId: owner.brandId, source: "official", batchId: "secret-batch"
});
const pub = (id, owner = a, status = "published") => ({
  id, title: "作品" + id, platform: owner.platform, accountId: owner.id, brandId: owner.brandId, status
});
const summaries = (rows, from, to) => accountSummary({ accountMetrics: rows }, a, { from, to });

test("account reporting includes only trusted records in range, accepts losses and ignores repeated sources", () => {
  const from = "2026-03-01", to = "2026-03-02";
  const rows = [
    facts(to, 100), facts("2026-02-28", 105), facts(from, 107),
    facts(from, 110, "互动量"), facts(to, 250, "互动量"),
    facts(from, 2, "净增粉丝", "daily"), facts(to, -7, "净增粉丝", "daily"),
    { ...facts(to, -7, "净增粉丝", "daily"), source: "manual" },
    facts(from, 0, "有效咨询", "daily"), facts(to, 8, "报名量"), facts("2026-03-03", 99, "报名量"),
    facts(from, 998, "粉丝数", "total", b), facts(from, 999, "粉丝数", "total", c),
    { ...facts(to, 999), brandId: "personal" }, { ...facts(to, 999), publicationId: "x" },
    facts(to, 99, "完播率"), facts(to, -1, "有效咨询", "daily"), facts(to, 999, "净增粉丝"),
    facts(to, 999, "粉丝数", "daily"), facts(to, 999, "__proto__"), facts("2026-02-29", 1)
  ];
  const before = JSON.stringify(rows);
  const summary = summaries(rows, from, to);
  assert.deepEqual(summary, {
    total: { 粉丝数: 100, 互动量: 250, 报名量: 8 },
    daily: { 净增粉丝: -5, 有效咨询: 0 },
    days: { 粉丝数: to, 互动量: to, 报名量: to, 净增粉丝: to, 有效咨询: from },
    followerChange: -5
  });
  assert.deepEqual(summaries(rows.slice().reverse(), from, to), summary);
  assert.doesNotMatch(JSON.stringify(summary), /secret-|identity|private-account/);
  assert.equal(JSON.stringify(rows), before);
});

test("a follower change requires uninterrupted data including the previous day, and zero is a real observation", () => {
  const d0 = "2024-02-28", d1 = "2024-02-29", d2 = "2024-03-01";
  const prior = facts(d0, 96), next = facts(d1, 96), current = facts(d2, 96);
  assert.equal(summaries([prior, next, current], d1, d2).followerChange, 0);
  assert.equal(summaries([prior, current], d1, d2).followerChange, null);
  assert.equal(summaries([next, current], d1, d2).followerChange, null);
  assert.equal(summaries([prior, next], d1, d2).followerChange, null);
  assert.equal(summaries([prior, next, facts(d1, 13), current], d1, d2).followerChange, null);
  assert.equal(summaries([prior, facts(d1, 0)], d1, d1).followerChange, -96);
  assert.deepEqual(summaries([prior], d1, d2), { daily: {}, total: {}, days: {}, followerChange: null });
  assert.deepEqual(accountSummary({}, a), { daily: {}, total: {}, days: {}, followerChange: null });
  assert.deepEqual(summaries([prior, current], d2, d1), { daily: {}, total: {}, days: {}, followerChange: null });
});

test("direct changes override derived daily changes per account and unresolved conflicts stay missing", () => {
  const d0 = "2026-12-30", d1 = "2026-12-31", d2 = "2027-01-01", d3 = "2027-01-02";
  const raw = indexFacts({ accountMetrics: [
    facts(d0, 55), facts(d1, 58), facts(d2, 56), facts(d3, 60),
    facts(d1, 2, "净增粉丝", "daily"), facts(d1, 2, "净增粉丝", "daily"),
    facts(d3, 1, "净增粉丝", "daily"), facts(d3, 3, "净增粉丝", "daily"),
    facts(d0, 90, "粉丝数", "total", b), facts(d1, 99, "粉丝数", "total", b),
    facts(d3, 500, "粉丝数", "total", b)
  ] }, new Map([[a.id, a], [b.id, b]]), false);
  assert.deepEqual(seriesFor(raw, "净增粉丝", "daily", d0, d3), [
    { day: d0, value: null, count: 0, derived: 0, conflicts: 0 },
    { day: d1, value: 11, count: 2, derived: 1, conflicts: 0 },
    { day: d2, value: -2, count: 1, derived: 1, conflicts: 0 },
    { day: d3, value: null, count: 0, derived: 0, conflicts: 1 }
  ]);
});

test("work totals and rates have separate populations and never absorb account totals", () => {
  const d0 = "2026-03-01", d1 = "2026-03-02", d2 = "2026-03-03";
  const work = (id, day, value, metric = "播放量") => ({ ...facts(day, value, metric), publicationId: id });
  const state = {
    accountMetrics: [facts(d0, 8800, "播放量")],
    metrics: [work("1", d0, 90), work("1", d0, 90), work("2", d0, 55),
      work("1", d2, 150), work("2", d1, 70), work("1", d0, 0, "完播率"), work("2", d0, 89, "完播率"),
      work("2", d1, 25, "完播率"), { ...work("1", d1, 150), accountId: b.id }, work("3", d0, 500)]
  };
  const rows = indexFacts(state, new Map([["1", pub("1")], ["2", pub("2")]]), true);
  const values = (metric, mode) => seriesFor(rows, metric, mode, d0, d2).map((p) => p.value);
  assert.deepEqual(values("播放量", "total"), [145, 70, 150]);
  assert.deepEqual(values("播放量", "daily"), [null, 15, null]);
  assert.deepEqual(values("完播率", "total"), [44.5, 25, null]);
  assert.deepEqual(values("完播率", "daily"), [null, null, null]);
});

function drawing(state, filter) {
  const controls = {};
  const root = { children: [] };
  const append = (parent, tag, className = "", textContent = "") => {
    const node = {
      tag, textContent, className, children: [], attrs: {}, style: {},
      setAttribute(key, value) { this.attrs[key] = value; },
      replaceChildren() { this.children = []; },
      focus() { this.onfocus(); }
    };
    parent.children.push(node);
    return node;
  };
  const ctx = {
    brandId: "edu", accounts: [a, b, c], publications: state.publications || [], state,
    el: append, input(parent, label, value) {
      controls[label] = Object.assign(append(parent, "input"), { value });
      return controls[label];
    },
    select(parent, label, value, options) {
      controls[label] = Object.assign(append(parent, "select"), { options, value });
      return controls[label];
    },
    ...filter
  };
  renderTrends(ctx, root);
  const flatten = (node) => [node, ...node.children.flatMap(flatten)];
  return {
    nodes: () => flatten(root), bars: () => flatten(root).filter((n) => n.tag === "button"), controls,
    change(label, value) { controls[label].value = value; controls[label].onchange(); }
  };
}

test("an account without published works can display negative, missing and zero follower changes by keyboard", () => {
  const ui = drawing({ accountMetrics: [
    facts("2026-07-01", 28), facts("2026-07-02", 25), facts("2026-07-04", 34), facts("2026-07-05", 34),
    facts("2026-07-05", 700, "粉丝数", "total", b)
  ] }, { accountId: a.id });
  assert.equal(ui.controls["指标"].value, "净增粉丝:daily");
  assert.equal(ui.bars().length, 30);
  ui.change("天数", "7");
  const bars = ui.bars();
  assert.equal(bars.length, 7);
  assert.equal(bars[6].tabIndex, 0);
  assert.match(bars[6].attrs["aria-label"], /07-05.*0.*连续快照/);
  assert.match(bars[5].attrs["aria-label"], /暂无记录/);
  bars[6].onkeydown({ key: "ArrowLeft", preventDefault() {} });
  assert.equal(bars[5].tabIndex, 0);
  assert.equal(bars[6].tabIndex, -1);
  assert.match(bars[3].title, /07-02.*-3/);
  assert.equal(ui.nodes().filter((n) => n.tag === "tbody")[0].children.length, 7);
  ui.change("指标", "粉丝数:total");
  assert.match(ui.bars()[6].title, /34/);
  assert.equal(ui.controls["对象"].options.length, 1);
});

test("defaults to available work data and excludes other filters, private labels and unpublished rows", () => {
  const value = (id, n, account = a) => ({ ...facts("2026-05-01", n, "播放量", "total", account), publicationId: id });
  const ui = drawing({
    publications: [pub("x"), pub("y", b), pub("z", a, "submitted"), pub("secret", c)],
    metrics: [value("x", 22), value("y", 66, b), value("z", 88), value("secret", 77, c)],
    accountMetrics: [facts("2026-05-01", 99, "粉丝数", "total", b)]
  }, { platform: "小红书" });
  assert.deepEqual(ui.controls["对象"].options.map((o) => o[0]), ["p:x"]);
  assert.match(ui.bars().at(-1).title, /22/);
  assert.doesNotMatch(JSON.stringify(ui.nodes()), /private-account|secret-identity|secret-batch/);
  const blank = drawing({ accountMetrics: [] }, { accountId: a.id });
  assert.equal(blank.bars().length, 0);
  assert.ok(blank.nodes().some((n) => n.textContent?.includes("同步账号")));
});

test("switching metrics and dates keeps a single set of controls and makes older signals discoverable", () => {
  const ui = drawing({
    accountMetrics: [facts("2026-01-30", 812), facts("2026-01-31", 832), facts("2026-04-11", 35, "互动量", "daily")],
    publications: [pub("a1")], metrics: [{ ...facts("2026-03-04", 188, "播放量"), publicationId: "a1" }]
  });
  assert.equal(ui.controls["截止"].value, "2026-01-31");
  assert.match(ui.bars().at(-1).title, /\+20/);
  ui.change("指标", "互动量:daily");
  assert.equal(ui.controls["截止"].value, "2026-04-11");
  assert.match(ui.bars().at(-1).title, /\+35/);
  ui.change("截止", "2026-03-01");
  assert.equal(ui.bars().length, 0);
  ui.change("对象", "p:a1");
  assert.equal(ui.controls["截止"].value, "2026-03-04");
  assert.equal(ui.nodes().filter((node) => node.tag === "input").length, 1);
  assert.match(ui.bars().at(-1).title, /188/);
});
