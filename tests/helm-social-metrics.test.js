const test = require("node:test");
const assert = require("node:assert/strict");
const { zipSync, strToU8 } = require("fflate");
const {
  parseDay, parseMode, parseValue, columnName, readReport, parseReportRows, planFacts, applyFacts,
  csvTemplate, importBatches, planUndo, undoImport
} = require("../src/helm-social-import.js");
const { summarizeMetrics, metricName, renderMetrics } = require("../src/helm-social-metrics.js");

function fixture() {
  const brands = [{ id: "b", name: "课程", goal: "咨询量" }, { id: "c", name: "个人" }];
  const accounts = [
    { id: "a", brandId: "b", platform: "抖音", name: "科普", identity: "alpha" },
    { id: "h", brandId: "b", platform: "抖音", name: "课程号" },
    { id: "i", brandId: "c", platform: "B站", name: "科普" }
  ];
  const publication = (account, id, externalId, url) => ({
    id, accountId: account.id, brandId: account.brandId, platform: account.platform, status: "published",
    title: "同一标题", externalId, url
  });
  const publications = [
    publication(accounts[0], "r1", "1234567890123456789", "https://www.douyin.com/video/1234567890123456789"),
    publication(accounts[1], "r2", "", "https://www.douyin.com/video/222"),
    publication(accounts[2], "r3", "222", "https://www.bilibili.com/video/BV123"),
    { ...publication(accounts[0], "r4", "444", ""), status: "submitted" }
  ];
  return { brands, accounts, publications, metrics: [] };
}
const point = (value, overrides) => ({
  publicationId: "r1", brandId: "b", accountId: "a", metric: "播放量", day: "2026-03-01", mode: "total", value, ...overrides
});
function rowsFrom(state, text, publications = state.publications) {
  const [sheet] = readReport("test.csv", strToU8(text));
  return parseReportRows(state, publications, sheet, {
    columns: sheet.rows[0].map(columnName), day: "2026-03-01", mode: "total"
  });
}
let count = 0;
function commit(state, plan, selected = new Map(), source = "import") {
  return applyFacts(state, plan, selected, source, (kind) => kind + ++count, "2026-03-02T02:00:00Z");
}

test("matches account, platform, post ID and known links, without matching titles or unpublished drafts", () => {
  const state = fixture();
  const { rows, issues } = rowsFrom(state, [
    "平台,账号,标题,作品 ID,作品链接,日期,口径,播放量,有效咨询",
    '抖音,alpha,同一标题,1234567890123456789,https://douyin.com/video/1234567890123456789?utm=synthetic,2026/3/1,累计,"8,000",0',
    "抖音,课程号,同一标题,222,,,每日新增,800,—",
    "B 站,科普,同一标题,,https://bilibili.com/video/BV123/,2026-03-01,累计,1.2万,",
    "抖音,课程号,同一标题,1234567890123456789,,,,8,",
    "抖音,科普,同一标题,444,,,,2,",
    ",,同一标题,222,,,,1,",
    "抖音,科普,同一标题,,,,,20,",
    "抖音,科普,同一标题,1.235E+18,,,,5,",
    "抖音,科普,同一标题,1234567890123456789,https://douyin.com/video/222,,,9,",
    "抖音,科普,同一标题,,https://douyin.com.invalid/video/1234567890123456789,,,9,",
    "抖音,科普,同一标题,1234567890123456789,,,,3,-2"
  ].join("\n"));
  assert.deepEqual(rows.map((m) => [m.publicationId, m.mode, m.value]), [
    ["r1", "total", 8000], ["r1", "total", 0], ["r2", "daily", 800], ["r3", "total", 12000]
  ]);
  assert.deepEqual(issues.map((e) => e.row), [5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(state.metrics.length, 0);
  assert.equal(JSON.stringify(rows).includes("synthetic"), false);
  assert.throws(() => rowsFrom(state, "标题,阅读量\n同一标题,5"), /仅按标题/);
  assert.throws(() => rowsFrom(state, "作品ID,播放量,播放数\n222,5,6"), /匹配一列/);
  assert.equal(rowsFrom(state, "发布记录编号,播放量\nr3,3", state.publications.slice(0, 2)).rows.length, 0);
});

test("normalizes Excel dates, labelled metrics, counts, percentages, missing observations and zero", () => {
  assert.equal(parseDay("45292"), "2024-01-01");
  assert.equal(parseDay("2024年2月29日"), "2024-02-29");
  assert.throws(() => parseDay("2026-02-29"));
  assert.throws(() => parseMode("一周增长"));
  assert.equal(metricName("涨粉"), "新增关注");
  assert.equal(metricName("用户自定义"), "");
  assert.equal(parseValue("播放量", "１.２３万"), 12300);
  assert.equal(parseValue("收藏量", "—"), null);
  assert.equal(parseValue("有效咨询", "0"), 0);
  assert.equal(parseValue("完播率", "45.6%"), 45.6);
  for (const invalid of ["1.5", "-1", "1,2", "50%", "=1+2", "9007199254740992"]) {
    assert.throws(() => parseValue("评论量", invalid));
  }
  assert.throws(() => parseValue("完播率", "100.01%"));
});

test("imports beyond the 400-row display preview and refuses malformed or truncated input", () => {
  const text = "发布记录编号,播放量\n" + "r1,1\n".repeat(401);
  const result = rowsFrom(fixture(), text);
  assert.equal(result.rows.length, 401);
  assert.equal(planFacts(fixture(), result.rows).duplicates, 400);
  assert.throws(() => readReport("many.csv", strToU8("a,b\n".repeat(10002))), /拆分报表/);
  assert.throws(() => readReport("bad.csv", strToU8('a,b\nx,"y')), /未闭合/);
  assert.throws(() => readReport("long.csv", strToU8("x".repeat(8193))), /单元格/);
  assert.throws(() => readReport("other.exe", strToU8(text)), /CSV/);
  assert.throws(() => planFacts(fixture(), Array(10001).fill(point(1))), /10,000/);
});

function workbook(idCell) {
  return zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="urn:test"><sheets><sheet name="作品" r:id="r1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="r1" Target="worksheets/t.xml"/></Relationships>'),
    "xl/worksheets/t.xml": strToU8('<worksheet><sheetData><row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>作品ID</t></is></c><c r="B1" t="inlineStr"><is><t>点赞</t></is></c></row>' +
      '<row r="402">' + idCell + '<c r="B402"><v>30</v></c></row></sheetData></worksheet>')
  });
}
test("imports Excel text IDs exactly, preserving sheet row numbers, and rejects imprecise numeric IDs", () => {
  const book = workbook('<c r="A402" t="inlineStr"><is><t>1234567890123456789</t></is></c>');
  const state = fixture();
  const [sheet] = readReport("test.XLSX", book);
  const { rows } = parseReportRows(state, state.publications, sheet, {
    columns: sheet.rows[0].map(columnName), day: "2026-03-01", mode: "total"
  });
  assert.deepEqual(rows[0], point(30, { metric: "点赞量", row: 402 }));
  assert.throws(() => readReport("bad.xlsx", workbook('<c r="A402"><v>1234567890123456000</v></c>')), /精度/);
});

test("reimports deduplicate across sources, preserve old facts and require explicit conflict selection", () => {
  const state = fixture();
  const old = { ...point(100), id: "prior", batchId: "old", source: "official" };
  state.metrics.push(old);
  const plan = planFacts(state, [point(100), point(103), point(103), point(20, { metric: "评论量" })]);
  assert.deepEqual([plan.newCount, plan.duplicates, plan.conflicts.length], [1, 2, 1]);
  assert.equal(commit(state, plan), 1);
  assert.deepEqual(state.metrics[0], old);
  assert.equal(state.metrics[1].source, "import");
  const next = planFacts(state, [point(110), point(119)]);
  assert.equal(next.conflicts.length, 1);
  commit(state, next, new Map([[next.conflicts[0].key, 1]]), "manual");
  assert.equal(state.metrics.length, 2);
  assert.equal(state.metrics[0].id, "prior");
  assert.equal(state.metrics[0].value, 119);
  assert.equal(state.metrics[0].source, "manual");
  assert.notEqual(state.metrics[0].batchId, "old");
  assert.equal(planFacts(state, [point(119)]).entries.length, 0);
});

test("commit refuses stale account links before writing any item and rejects stale preview revisions", () => {
  const state = fixture();
  const plan = planFacts(state, [point(2), point(3, { publicationId: "r2", accountId: "h" })]);
  state.publications[1].status = "unknown";
  assert.throws(() => commit(state, plan), /变更/);
  assert.equal(state.metrics.length, 0);
  commit(state, planFacts(state, [point(3)]));
  const changes = planFacts(state, [point(5)]);
  const latest = structuredClone(state);
  latest.metrics[0].value = 4;
  assert.throws(() => commit(latest, changes, new Map([[changes.conflicts[0].key, 0]])), /变更/);
  assert.equal(latest.metrics[0].value, 4);
});

test("review aggregates the latest observation per metric, sums distinct daily values and filters accounts and windows", () => {
  const state = fixture();
  const day = "2026-03-02";
  state.metrics.push(point(20, { day }), point(10), point(0, { metric: "收藏量" }), point(100, { brandId: "c" }),
    point(100, { accountId: "i" }), point(200, { publicationId: "r4" }), point(2, { mode: "daily" }),
    point(2, { mode: "daily" }), point(4, { mode: "daily", day }),
    point(30, { metric: "完播率", mode: "daily" }), point(80, { metric: "完播率", mode: "daily", day }));
  const totals = summarizeMetrics(state, state.publications);
  assert.equal(totals.length, 3);
  assert.deepEqual(totals[0].values, { 播放量: 20, 收藏量: 0 });
  assert.deepEqual(totals[0].days, { 播放量: day, 收藏量: "2026-03-01" });
  assert.deepEqual(totals[1].values, {});
  const daily = (opts) => summarizeMetrics(state, state.publications, { mode: "daily", ...opts })[0].values;
  assert.deepEqual(daily(), { 播放量: 6, 完播率: 55 });
  assert.deepEqual(daily({ from: day, to: day }), { 播放量: 4, 完播率: 80 });
  assert.deepEqual(daily({ to: "2026-02-28" }), {});
  state.metrics.push(point(3, { mode: "daily", day }));
  assert.equal(daily().播放量, 2);
});

test("renders a local empty state and restricts comparisons to the current brand and selected account", () => {
  const state = fixture();
  const elements = [];
  function el(parent, tag, className, text) {
    const obj = { tag, className, text, style: {}, replaceChildren() {} };
    elements.push(obj);
    return obj;
  }
  const ctx = { state, brandId: "b", brand: state.brands[0], accounts: state.accounts, accountId: "a",
    publications: [], el, input: (p, label, value) => ({ value }), select: (p, label, value) => ({ value }),
    btn: (p, label) => el(p, "button", "", label) };
  renderMetrics(ctx, {});
  assert.ok(elements.some((el) => el.text === "前往发布中心"));
  ctx.publications = state.publications;
  ctx.state.metrics.push(point(987), point(123, { publicationId: "r2", accountId: "h" }));
  renderMetrics(ctx, {});
  assert.ok(elements.some((el) => el.text === "987"));
  assert.ok(!elements.some((el) => el.text === "123"));
  assert.ok(!elements.some((el) => el.text === "抖音 · 课程号"));
});

test("independent offline entries for a single metric produce a revision conflict rather than a double sum", () => {
  const { EMPTY, changesBetween, materialize } = require("../src/helm-social-model.js");
  const base = { ...EMPTY(), ...fixture() };
  base.works = base.brands.map((brand) => ({ id: "work-" + brand.id, brandId: brand.id }));
  for (const p of base.publications) p.workId = "work-" + p.brandId;
  const mac = structuredClone(base), win = structuredClone(base);
  commit(mac, planFacts(mac, [point(13), point(1, { mode: "daily" }), point(0, { metric: "收藏量" })]));
  commit(win, planFacts(win, [point(14)]));
  assert.equal(new Set(mac.metrics.map((m) => m.id)).size, 3);
  assert.equal(mac.metrics[0].id, win.metrics[0].id);
  const events = [
    { id: "base", changes: changesBetween(EMPTY(), base, new Map()) },
    { id: "mac", changes: changesBetween(base, mac, new Map()) },
    { id: "win", changes: changesBetween(base, win, new Map()) }
  ];
  const result = materialize(events);
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].versions.map((v) => v.value.value), [13, 14]);
});

test("the UTF-8 template contains only recognized column labels and no account or sample data", () => {
  const template = csvTemplate();
  assert.ok(template.startsWith("\uFEFF品牌,平台,账号,"));
  const [sheet] = readReport("报表.csv", strToU8(template));
  assert.equal(sheet.rows.length, 1);
  const columns = sheet.rows[0].map(columnName);
  assert.ok(columns.every(Boolean));
  assert.equal(new Set(columns).size, columns.length);
  assert.ok(columns.includes("externalId") && columns.includes("day") && columns.includes("有效咨询"));
});

function replaceFacts(state, rows, source = "import") {
  const plan = planFacts(state, rows);
  return commit(state, plan, new Map(plan.conflicts.map((item) => [item.key, 0])), source);
}

test("undo previews only reversible values in the current brand and restores prior official and manual readings", () => {
  const state = fixture();
  const save = (n) => point(n, { metric: "收藏量" });
  const leads = (n) => point(n, { metric: "有效咨询" });
  replaceFacts(state, [point(90)], "official");
  replaceFacts(state, [save(12)], "manual");
  const prior = structuredClone(state.metrics);
  replaceFacts(state, [point(100), save(23), leads(5), point(1, { mode: "daily" })]);
  const batch = state.metrics[0].batchId;
  replaceFacts(state, [leads(6)], "manual");
  const correction = state.metrics[2];
  const unrelated = point(999, { id: "third", brandId: "c", accountId: "i", publicationId: "r3", source: "import", batchId: batch, priorValues: [] });
  state.metrics.push(unrelated);
  const before = structuredClone(state);
  assert.equal(importBatches(state, "b")[0].size, 3);
  assert.deepEqual(planUndo(state, "b", batch).map((c) => c.action), ["restore", "restore", "remove"]);
  assert.deepEqual(state, before);
  undoImport(state, "b", batch);
  assert.deepEqual(state.metrics, [...prior, correction, unrelated]);
  assert.deepEqual(importBatches(state, "b"), []);
  assert.throws(() => undoImport(state, "b", batch), /已撤销/);
});

test("overlapping imports can be undone in either order without resurrecting a removed batch", () => {
  for (const newestFirst of [true, false]) {
    const state = fixture();
    replaceFacts(state, [point(0)], "official");
    const original = structuredClone(state.metrics);
    const a = (n) => [point(n), point(n, { metric: "报名量" })];
    replaceFacts(state, a(10));
    const first = state.metrics[0].batchId;
    replaceFacts(state, a(20));
    const second = state.metrics[0].batchId;
    assert.equal(importBatches(state, "b").length, 2);
    undoImport(state, "b", newestFirst ? second : first);
    assert.equal(state.metrics[0].value, newestFirst ? 10 : 20);
    assert.equal(importBatches(state, "b").length, 1);
    undoImport(state, "b", newestFirst ? first : second);
    assert.deepEqual(state.metrics, original);
    assert.deepEqual(importBatches(state, "b"), []);
  }
});

test("legacy imported rows without an undo baseline cannot be accidentally removed", () => {
  const state = fixture();
  const previous = { ...point(8), id: "old", batchId: "legacy", createdAt: "2026-03-01T00:00:00Z", source: "import" };
  state.metrics.push(previous);
  assert.deepEqual(importBatches(state, "b"), []);
  assert.throws(() => undoImport(state, "b", "legacy"));
  replaceFacts(state, [point(9)]);
  undoImport(state, "b", state.metrics[0].batchId);
  assert.deepEqual(state.metrics, [previous]);
});

test("the batch dialog previews before committing and asks for explicit confirmation", async () => {
  const state = fixture();
  replaceFacts(state, [point(100)]);
  const buttons = new Map(), seen = [];
  let confirmed = false, writes = 0;
  const ctx = {
    state, brandId: "b", brand: state.brands[0], accounts: state.accounts, accountId: "", publications: state.publications,
    input: (p, label, value) => ({ value }), select: (p, label, value) => ({ value }),
    btn: (p, label, click) => { buttons.set(label, click); return {}; },
    el(p, tag, cls, text) { seen.push(text); return { style: {}, replaceChildren() {} }; },
    dialog: () => ({ body: {}, footer: {}, close() {} }), confirm: async () => confirmed, notice() {},
    write: async (fn, expected) => { assert.equal(expected, state); writes++; fn(state); }
  };
  renderMetrics(ctx, {});
  assert.ok(buttons.has("下载 CSV 模板"));
  buttons.get("导入批次")();
  assert.ok(seen.some((s) => s?.includes("移除新增值 1 项")));
  await buttons.get("撤销此批次")();
  assert.equal(writes, 0);
  assert.equal(state.metrics.length, 1);
  confirmed = true;
  await buttons.get("撤销此批次")();
  assert.equal(writes, 1);
  assert.equal(state.metrics.length, 0);
});

test("a batch undo survives revision serialization and the same report can be imported again", () => {
  const { EMPTY, changesBetween, materialize, parseRevision, serialize } = require("../src/helm-social-model.js");
  const base = { ...EMPTY(), ...fixture() };
  base.works = base.brands.map((brand) => ({ id: "work-" + brand.id, brandId: brand.id }));
  for (const p of base.publications) p.workId = "work-" + p.brandId;
  const events = [];
  let result = materialize([]);
  function append(after) {
    const event = { schema: 1, id: "hs-" + events.length, at: "2026-03-02T02:00:00Z",
      changes: changesBetween(result.state, after, result.heads) };
    events.push(parseRevision(serialize(event), { name: event.id + ".md" }));
    result = materialize(events);
    assert.deepEqual(result.conflicts, []);
  }
  append(base);
  const first = structuredClone(base);
  replaceFacts(first, [point(100)]);
  append(first);
  const removed = structuredClone(result.state);
  undoImport(removed, "b", first.metrics[0].batchId);
  append(removed);
  assert.equal(events[2].changes[0].value, null);
  assert.deepEqual(result.state.metrics, []);
  const again = structuredClone(result.state);
  replaceFacts(again, [point(100)]);
  append(again);
  assert.equal(result.state.metrics.length, 1);
  assert.deepEqual(events[3].changes[0].parents, ["hs-2"]);
  assert.notEqual(first.metrics[0].batchId, result.state.metrics[0].batchId);
});

test("a newly imported work defaults to a populated metric and mode even when its account goal is absent", () => {
  const state = fixture(), controls = {}, labels = [];
  state.accounts[0].active = true;
  state.metrics.push(point(885, { metric: "阅读量", mode: "daily" }), point(42, { metric: "点赞量", mode: "daily" }));
  const ctx = {
    state, brandId: "b", brand: state.brands[0], accounts: state.accounts, accountId: "a", publications: state.publications,
    input: (p, label, value) => ({ value }), select: (p, label, value) => (controls[label] = { value }),
    btn: (p, label) => { labels.push(label); return {}; },
    el(p, tag, cls, text) { labels.push(text); return { style: {}, replaceChildren() {} }; }
  };
  renderMetrics(ctx, {});
  assert.ok(labels.includes("同步数据"));
  assert.equal(controls["对比指标"].value, "阅读量");
  assert.equal(controls["统计口径"].value, "daily");
  assert.ok(labels.includes("885"));
  assert.ok(labels.includes("42"));
});
