const test = require("node:test");
const assert = require("node:assert/strict");
const { zipSync, strToU8 } = require("fflate");
const { readReport, importBatches, planUndo, undoImport } = require("../src/helm-social-import.js");
const { EMPTY, changesBetween, materialize, serialize, parseRevision } = require("../src/helm-social-model.js");
const { ACCOUNT_METRICS, accountCsvTemplate, parseSyncSheets, planSync, applySync } = require("../src/helm-social-sync-data.js");

const day = "2026-10-06", at = day + "T09:10:00.000Z";
const id = (() => { let n = 0; return (key) => key + "-" + ++n; })();
function fixture(platform = "抖音") {
  const state = EMPTY();
  const account = { id: "a", brandId: "b", name: "科普号", identity: "alpha", platform, active: true };
  state.brands.push({ id: "b", name: "教育" }, { id: "c", name: "个人" });
  state.accounts.push(account, { ...account, name: "个人号", identity: "other", brandId: "c", id: "other" });
  const parse = (sheets, opts) => parseSyncSheets(state, account, sheets, opts);
  const csv = (content, opts) => parse(readReport("report.csv", strToU8(content)), opts);
  return { state, account, parse, csv };
}
function write(state, parsed, { conflicts = false, source = "import" } = {}) {
  const plan = planSync(state, parsed);
  const selected = new Map(conflicts ? plan.conflicts.map((entry) => [entry.key, 0]) : []);
  return applySync(state, plan, selected, source, id, at);
}
function existing(state, owner, externalId, status = "published") {
  const workId = "work-" + state.works.length;
  state.works.push({ id: workId, brandId: owner.brandId, title: "同名作品", body: "独立的原稿" });
  const pub = {
    id: "pub-" + workId, accountId: owner.id, accountIdentity: owner.identity, brandId: owner.brandId,
    title: "同名作品", platform: owner.platform, workId, externalId, status, url: "https://www.douyin.com/video/" + externalId
  };
  state.publications.push(pub);
  return pub;
}
function accountPoint(value, patch) {
  return { accountId: "a", brandId: "b", day, metric: "粉丝数", mode: "total", value, ...patch };
}

test("account template has no private values and supports totals, signed daily net fans and zero", () => {
  const { state, csv } = fixture();
  const template = accountCsvTemplate();
  assert.deepEqual(template.trim().split(","), ["平台", "账号", "统计日期", "统计口径", ...ACCOUNT_METRICS]);
  assert.equal(ACCOUNT_METRICS.includes("完播率"), false);
  const data = csv("抖音号,日期,粉丝总量（人）,净增粉丝数,新增粉丝数,互动数,点赞次数,评论,转发数,收藏次数\n" +
    "alpha,20261006,1.2万,-3,9,100,56,0,20,24\n", { mode: "daily" });
  assert.deepEqual(data.issues, []);
  assert.ok(data.rows.every((m) => m.accountMatched && !m.publicationId && m.day === day));
  assert.deepEqual(data.rows.map((m) => [m.metric, m.value, m.mode]), [
    ["粉丝数", 12000, "total"], ["净增粉丝", -3, "daily"], ["新增关注", 9, "daily"], ["互动量", 100, "daily"],
    ["点赞量", 56, "daily"], ["评论量", 0, "daily"], ["分享量", 20, "daily"], ["收藏量", 24, "daily"]
  ]);
  assert.equal(write(state, data), 8);
  assert.equal(state.metrics.length + state.publications.length, 0);
  assert.ok(state.accountMetrics.every((m) => !Object.hasOwn(m, "publicationId") && !Object.hasOwn(m, "sheet")));
  assert.equal(planSync(state, data).duplicates, 8);
  assert.equal(write(state, data), 0);
});

test("multi-sheet report behind a preamble combines work and account data into one reversible batch", () => {
  const { state, account, parse } = fixture();
  const known = existing(state, account, "1234567890123456789");
  const sheets = [
    { name: "账号总览", rows: [["粉丝数据"], ["账号：科普号"], ["数据日期", "账户名称", "总粉丝", "净增粉丝", "分享量"],
      [day, "科普号", "2,000", -5, 30]] },
    { name: "视频列表", rows: [["作者昵称", "视频ID", "播放数", "点赞量"], ["科普号", known.externalId, "1.8万", 240]] },
    { name: "播放明细", rows: [["平台", "账号ID", "作品链接", "完播率", "播放次数"], ["douyin", "alpha", known.url + "?x=ignore", "70.1%", 18000]] }
  ];
  const parsed = parse(sheets, { day });
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.publications, []);
  assert.equal(planSync(state, parsed).duplicates, 1);
  assert.equal(write(state, parsed), 6);
  assert.equal(state.metrics.length, 3);
  assert.equal(state.accountMetrics.length, 3);
  assert.ok(state.metrics.every((m) => m.publicationId === known.id));
  const [batch] = importBatches(state, "b");
  assert.equal(batch.size, 6);
  assert.equal(planUndo(state, "b", batch.id).length, 6);
  assert.equal(state.works[0].body, "独立的原稿");
  undoImport(state, "b", batch.id);
  assert.deepEqual(state.accountMetrics, []);
  assert.deepEqual(state.metrics, []);
  assert.equal(state.publications.length, 1);
});

test("wrong platform, brand, identity and ambiguous account names never authorize the selected brand", () => {
  const { state, csv } = fixture();
  const parsed = csv("品牌,平台,账号,账号ID,日期,粉丝数\n" + [
    "未知,抖音,科普号,alpha,2026-10-06,1",
    "教育,小红书,科普号,alpha,2026-10-06,2",
    "教育,抖音,个人号,alpha,2026-10-06,3",
    "教育,抖音,科普号,other,2026-10-06,4",
    "教育,抖音,,,2026-10-06,5"
  ].join("\n"));
  assert.deepEqual(parsed.issues.map((i) => i.row), [2, 3, 4, 5]);
  assert.equal(parsed.rows[0].accountMatched, false);
  assert.equal(csv("账号：个人号\n统计日期,粉丝数\n2026-10-06,10").rows.length, 0);
  state.accounts[1].name = "科普号";
  assert.equal(csv("账号,日期,粉丝数\n科普号,2026-10-06,5").issues.length, 1);
  assert.equal(csv("账号,账号ID,日期,粉丝数\n科普号,alpha,2026-10-06,5").rows[0].accountMatched, true);
});

test("statistics date is required for each row, not inferred from publication time or temporary filenames", () => {
  const { csv } = fixture();
  const line = "抖音号,视频ID,视频标题,发布时间,播放数\nalpha,123,课堂笔记,2025/6/1 11:25:00,4";
  const missing = csv(line);
  assert.match(missing.issues[0].message, /统计日期/);
  assert.deepEqual(missing.publications, []);
  assert.equal(csv(line, { day }).rows[0].day, day);
  const invalid = csv("日期,总粉丝数\n2026/2/30,11\n2025/12/12,-2\n2025/12/13,0");
  assert.equal(invalid.issues.length, 2);
  assert.equal(invalid.rows[0].value, 0);
});

test("historical work imports are previews until selected, sanitize links, and keep records when undoing metrics", () => {
  const { state, parse } = fixture("小红书");
  const report = [
    { name: "隐藏的文件名", rows: [["账号名称", "笔记标题", "笔记链接", "阅读量", "未识别字段"],
      ["科普号", "入门演示", "https://www.xiaohongshu.com/explore/abc123?tracking=private#fragment", 320, "raw-cell"]] },
    { name: "互动", rows: [["笔记ID", "收藏数"], ["abc123", 21]] }
  ];
  const parsed = parse(report, { day });
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.works.length, 1);
  assert.equal(parsed.publications.length, 1);
  assert.equal(state.works.length, 0);
  assert.equal(parsed.publications[0].publishedAt, "");
  assert.equal(parsed.publications[0].id, parse(report, { day }).publications[0].id);
  assert.equal(write(state, parsed), 2);
  assert.equal(state.works[0].id, state.publications[0].workId);
  assert.equal(state.publications[0].externalId, "abc123");
  assert.equal(state.publications[0].url, "https://www.xiaohongshu.com/explore/abc123");
  assert.equal(state.publications[0].imported, true);
  assert.equal(state.publications[0].createdAt, at);
  assert.equal(state.publications[0].status, "published");
  assert.doesNotMatch(JSON.stringify(state), /tracking=|fragment|raw-cell|隐藏的文件名/);
  const event = { id: "hs-hist", at, schema: 1, changes: changesBetween(EMPTY(), state, new Map()) };
  assert.deepEqual(materialize([parseRevision(serialize(event), { name: "hs-hist.md" })]).state, state);
  assert.equal(write(state, parse(report, { day })), 0);
  undoImport(state, "b", state.metrics[0].batchId);
  assert.equal(state.works.length, 1);
  assert.equal(state.publications.length, 1);
  assert.equal(state.metrics.length, 0);
});

test("unknown work, duplicate title, wrong owner, inconsistent URLs and unpublished works stay unlinked", () => {
  const { state, account, csv } = fixture();
  existing(state, account, "111");
  existing(state, state.accounts[1], "222");
  existing(state, account, "333", "submitted");
  const report = csv("作品ID,作品标题,链接,播放量\n" + [
    ",同名作品,,1",
    "222,同名作品,,2",
    "333,提交中,,3",
    "444,不同作品,https://www.douyin.com/video/555,4",
    "666,不同平台,https://www.bilibili.com/video/BVxxx,5",
    "777,,,6",
    "1.23E+18,不可恢复精度,,7",
    "888,同名作品,,8"
  ].join("\n"), { day });
  assert.equal(report.issues.length, 7);
  assert.equal(report.rows.length, 1);
  assert.equal(report.publications[0].externalId, "888");
  assert.equal(report.publications[0].url, "");
  assert.equal(report.rows[0].accountMatched, false);
});

test("conflicting rows default to skip; no historical shell is created without a committed point", () => {
  const { state, csv } = fixture("B站");
  const parsed = csv("BVID,稿件标题,播放量\nBV1234,演示,10\nBV1234,演示,20", { day });
  const plan = planSync(state, parsed);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(write(state, parsed), 0);
  assert.equal(state.works.length + state.publications.length, 0);
  assert.equal(applySync(state, plan, new Map([[plan.conflicts[0].key, 1]]), "import", id, at), 1);
  assert.equal(state.metrics[0].value, 20);
  assert.equal(state.publications.length, 1);
});

test("manual entries validate fixed modes, protect old values, restore signed net changes and detect stale updates", () => {
  const { state } = fixture();
  for (const patch of [
    { value: -1 }, { metric: "净增粉丝" }, { mode: "daily" }, { value: 0.5 }, { metric: "完播率" },
    { day: "tomorrow" }, { accountId: "unknown" }, { brandId: "c" }
  ]) assert.throws(() => planSync(state, { rows: [accountPoint(1, patch)] }));
  const point = (value) => accountPoint(value, { metric: "净增粉丝", mode: "daily" });
  write(state, { rows: [point(-3)] }, { source: "manual" });
  const original = structuredClone(state.accountMetrics);
  const correction = { rows: [point(5)] };
  assert.equal(write(state, correction), 0);
  assert.deepEqual(state.accountMetrics, original);
  const stale = planSync(state, correction);
  assert.equal(write(state, correction, { conflicts: true }), 1);
  assert.throws(() => applySync(state, stale, new Map([[stale.conflicts[0].key, 0]]), "import", id, at), /变化/);
  undoImport(state, "b", state.accountMetrics[0].batchId);
  assert.deepEqual(state.accountMetrics, original);
});

test("Excel sheet reader handles titled tabs, original row numbers, serial dates and text BVID", () => {
  const { state, parse } = fixture("B站");
  const sheet = (heads, values) => strToU8("<worksheet><sheetData>" + [heads, values].map((row, i) =>
    '<row r="' + (i + 3) + '">' + row.map((v, j) => '<c r="' + String.fromCharCode(65 + j) + (i + 3) + '" t="inlineStr"><is><t>' +
      v + "</t></is></c>").join("") + "</row>").join("") + "</sheetData></worksheet>");
  const bytes = zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="urn:test"><sheets><sheet name="账户" r:id="a"/><sheet name="稿件" r:id="b"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="a" Target="worksheets/a.xml"/><Relationship Id="b" Target="worksheets/b.xml"/></Relationships>'),
    "xl/worksheets/a.xml": sheet(["UP主昵称", "统计日期", "粉丝数"], ["科普号", "45292", "230"]),
    "xl/worksheets/b.xml": sheet(["账号", "BVID", "稿件标题", "统计日", "硬币数", "弹幕数"], ["科普号", "BV001", "测试", "45292", "4", "7"])
  });
  const result = parse(readReport("账户.xlsx", bytes));
  assert.deepEqual(result.issues, []);
  assert.equal(result.rows.length, 3);
  assert.ok(result.rows.every((m) => m.day === "2024-01-01" && m.row === 4 && m.accountMatched));
  assert.equal(write(state, result), 3);
  assert.equal(state.metrics.length, 2);
  assert.equal(state.accountMetrics.length, 1);
});

test("non-public works stay out of published history and the review pipeline", () => {
  const { csv } = fixture();
  const parsed = csv("账号,作品ID,作品标题,发布状态,可见范围,播放量\n" + [
    "科普号,1,草稿,审核中,公开,30",
    "科普号,2,自用,已发布,仅自己可见,60",
    "科普号,3,<script>title</script>,已发布,公开,70",
    "科普号,'1234567890123456789,教学,已发布,公开,90"
  ].join("\n"), { day });
  assert.equal(parsed.issues.length, 3);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.publications[0].externalId, "1234567890123456789");
  assert.equal(parsed.publications[0].title, "教学");
});

test("one batch undo restores account readings, keeps later manual fixes to works and never removes history", () => {
  const { state, parse } = fixture();
  write(state, { rows: [accountPoint(100)] }, { source: "manual" });
  const parsed = parse([
    { rows: [["日期", "粉丝数", "当日新增粉丝"], [day, 130, 30]] },
    { rows: [["作品标题", "作品ID", "播放量", "分享数"], ["新视频", "123", 1000, 30]] }
  ], { day });
  assert.equal(write(state, parsed, { conflicts: true }), 4);
  const [batch] = importBatches(state, "b");
  assert.equal(batch.size, 4);
  assert.equal(state.accountMetrics[1].mode, "daily");
  const manual = { ...state.metrics[0], value: 999 };
  write(state, { rows: [manual] }, { source: "manual", conflicts: true });
  assert.equal(planUndo(state, "b", batch.id).length, 3);
  undoImport(state, "b", batch.id);
  assert.deepEqual(state.accountMetrics.map((m) => [m.metric, m.value]), [["粉丝数", 100]]);
  assert.deepEqual(state.metrics.map((m) => [m.metric, m.value]), [["播放量", 999]]);
  assert.equal(state.publications.length, 1);
});

test("a stale account conflict leaves all staged historical posts and observations unwritten", () => {
  const { state, parse } = fixture();
  write(state, { rows: [accountPoint(100)] }, { source: "manual" });
  const parsed = parse([
    { rows: [["日期", "粉丝数"], [day, 130]] },
    { rows: [["作品标题", "作品ID", "播放量"], ["演示", "123", 900]] }
  ], { day });
  const plan = planSync(state, parsed);
  state.accountMetrics[0].value = 120;
  assert.throws(() => applySync(state, plan, new Map([[plan.conflicts[0].key, 0]]), "import", id, at), /变化/);
  assert.equal(state.accountMetrics[0].value, 120);
  assert.equal(state.works.length + state.publications.length + state.metrics.length, 0);
});

test("standalone gross follower headers never become a follower total or a net gain", () => {
  const { csv } = fixture();
  for (const header of ["新增粉丝", "新增粉丝数", "新增粉丝（人）", "粉丝新增量", "新增粉丝人数", "日增粉丝", "当日新增粉丝数", "今日涨粉量"]) {
    const parsed = csv(header + "\n13", { day, mode: "daily" });
    assert.deepEqual(parsed.issues, [], header);
    assert.deepEqual(parsed.rows.map((m) => [m.metric, m.mode, m.value]), [["新增关注", "daily", 13]], header);
  }
  const mixed = csv("粉丝总数,日增粉丝,净增粉丝,累计播放量（万次）,分享量(万),评论数\n820,20,-2,1.5,0.01,0", { day });
  assert.deepEqual(mixed.rows.map((m) => [m.metric, m.mode, m.value]), [
    ["粉丝数", "total", 820], ["新增关注", "daily", 20], ["净增粉丝", "daily", -2],
    ["播放量", "total", 15000], ["分享量", "total", 100], ["评论量", "total", 0]
  ]);
});

test("a shared nickname needs a platform and a platform-specific header cannot cross accounts", () => {
  const { state, csv } = fixture();
  state.accounts.push({ ...state.accounts[0], id: "x", identity: "red", platform: "小红书" });
  assert.equal(csv("账号,日期,粉丝数\n科普号,2026-10-06,128").rows.length, 0);
  assert.equal(csv("平台,账号,日期,粉丝数\n抖音,科普号,2026-10-06,128").rows[0].accountMatched, true);
  assert.equal(csv("小红书号,日期,粉丝数\nalpha,2026-10-06,128").rows.length, 0);
  assert.equal(csv("抖音号,日期,粉丝数\nalpha,2026-10-06,128").rows[0].value, 128);
});
