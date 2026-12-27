const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePageMetrics } = require("../src/helm-social-page-data.js");
const { planSync } = require("../src/helm-social-sync-data.js");
const { EMPTY } = require("../src/helm-social-model.js");

function read(platform, ...pairs) {
  return parsePageMetrics(platform, pairs.map(([label, value, context]) => ({ label, value, context })));
}

test("visible account cards separate current fans, new followers, net change and lifetime likes", () => {
  const result = read("抖音",
    ["总粉丝数", "３，５１２人"], ["昨日新增粉丝", "+43"], ["净增粉丝数", "−5", "昨天"],
    ["累计获赞量", "15,345"], ["互动次数", 0, "今日数据"], ["作品播放量", "２.０２万", "昨天"]);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.items.map(i => [i.metric, i.value, i.mode, i.hint, i.needsReview]), [
    ["粉丝数", 3512, "total", "累计", true], ["新增关注", 43, "daily", "昨日", false],
    ["净增粉丝", -5, "daily", "昨日", false], ["点赞量", 15345, "total", "累计", true],
    ["互动量", 0, "daily", "今日", false], ["播放量", 20200, "daily", "昨日", true]
  ]);
  assert.equal(result.items.at(-1).approximate, true);
});

test("Xiaohongshu converts labeled units once, flags rounded counts and drops compound totals", () => {
  const { items } = read("小红书", ["笔记阅读量（万次）", "3.52 万"], ["笔记曝光量(万)", "4.3"],
    ["观看量", "908", "昨日"], ["获赞与收藏", "4300"], ["点赞收藏数", "24"],
    ["视频播放量", "1.2亿次"], ["分享量", "35"], ["收藏量", "12", "2024年2月29日"]);
  assert.deepEqual(items.map(i => [i.metric, i.value, i.approximate]), [
    ["阅读量", 35200, true], ["曝光量", 43000, true], ["阅读量", 908, false],
    ["播放量", 120000000, true], ["分享量", 35, false], ["收藏量", 12, false]
  ]);
  assert.equal(items.find(i => i.metric === "分享量").needsReview, true);
  assert.equal(items.find(i => i.metric === "收藏量").hint, "2024-02-29");
});

test("Bilibili card values are separate from other platforms and fit normalized account observations", () => {
  const pairs = [["稿件播放量", "12000"], ["投币枚数", "117枚"], ["弹幕条数", "85条"],
    ["点赞数", "96"], ["评论量", "7"], ["转发量", "45"], ["粉丝数", "431"]];
  const { items } = read("B站", ...pairs.map(r => [...r, "截至2026-7-8"]));
  assert.equal(items.length, 7);
  assert.ok(items.every(i => i.hint === "2026-07-08" && i.mode === "total"));
  assert.ok(!read("小红书", ...pairs).items.some(i => ["投币量", "弹幕量"].includes(i.metric)));
  const state = EMPTY();
  state.brands.push({ id: "b", name: "演示" });
  state.accounts.push({ active: true, platform: "B站", brandId: "b", id: "a" });
  const rows = items.map(({ metric, value, mode, hint }) => ({ metric, value, mode, day: hint, brandId: "b", accountId: "a" }));
  assert.equal(planSync(state, { rows }).newCount, 7);
});

test("date conflicts, rolling summaries, rates, averages and comparisons cannot become daily or lifetime observations", () => {
  const { items, issues } = read("抖音", ["近7天播放量", "1280"], ["点赞量", "12", "近 30 天"],
    ["昨天新增粉丝", "+32", "今日"], ["粉丝数", "450", "2025-02-29"],
    ["日均播放量", "330"], ["评论数", "48", "2026-01-01 至 2026-01-31"],
    ["互动率", "0.6%"], ["分享数", "1", "环比"], ["较昨日", "+3000"],
    ["累计净增粉丝", "98"], ["昨日点赞总数", "26"], ["昨日新增粉丝", "5", "累计"]);
  assert.deepEqual(items.map(i => [i.metric, i.mode, i.value, i.hint]), [["点赞量", "total", 26, "昨日"]]);
  assert.ok(issues.some(s => s.includes("多日")));
});

test("repeated dashboard widgets deduplicate, and conflicting counts never silently win by page order", () => {
  const pairs = [["粉丝数", "1050"], ["总粉丝", "1080"], ["粉丝数", "1050"],
    ["点赞量", "12000", "昨日"], ["获赞数", "1.2万", "昨天"], ["点赞量", "190", "今日"]];
  for (const ordered of [pairs, [...pairs].reverse()]) {
    const { items, issues } = read("小红书", ...ordered);
    assert.ok(issues.some(s => s.includes("冲突")));
    assert.equal(items.length, 2);
    assert.deepEqual(items.map(i => i.value).sort((a, b) => a - b), [190, 12000]);
    assert.ok(items.every(i => i.metric === "点赞量" && !i.approximate));
  }
});

test("rejects absent, unsafe and ambiguous numbers, unsupported labels and untrusted metadata", () => {
  const raw = ["1.2", "1,00", "1 2", "-20", "+20", "20%", "20万+", ">200", "9007199254740992",
    "15\\n209", "1e6", "暂无数据", "—", "私信内容", "123.4.5", null, false, 1.33, {}, Infinity];
  const { items, issues } = read("抖音", ...raw.map(v => ["点赞量", v]),
    ["点赞量", "5", "私信内容"], ["私信内容", "765"], ["点赞人数", "184"], ["主页访问量", "426"],
    ["播放量(人)", "24"], ["点赞量", "20人"], ["粉丝数", "2次"],
    ["抖音号", "12345"], ["验证码", "12345"], ["投币量", "50"], ["关注", "868"],
    ["曝光量(万次)", "123亿"], ["粉丝数", "0"]);
  assert.deepEqual(items.map(i => [i.metric, i.value]), [["粉丝数", 0]]);
  assert.doesNotMatch(JSON.stringify({ items, issues }), /私信|12345|验证码/);
  assert.equal(read("其他", ["点赞数", "10"]).items.length, 0);
  assert.equal(parsePageMetrics("抖音", Array(257).fill({ label: "点赞", value: 3 })).items.length, 0);
  assert.equal(parsePageMetrics("抖音", null).items.length, 0);
});

test("visible dashboard headings preserve dates and do not conflate account balances with content metrics", () => {
  const { items } = read("B站", ["硬币", "163"], ["投币", "452", "统计日期：2026/02/01"],
    ["粉丝数", "912", "数据总览 昨天"], ["总获赞", "381", "截止2026年2月2日"], ["播放量", "585", "核心数据近7天"]);
  assert.deepEqual(items.map(i => [i.metric, i.hint, i.mode, i.needsReview]), [
    ["投币量", "2026-02-01", "daily", true], ["粉丝数", "昨日", "total", false], ["点赞量", "2026-02-02", "total", false]
  ]);
});
