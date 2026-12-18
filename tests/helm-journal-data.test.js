const test = require("node:test");
const assert = require("node:assert/strict");

const {
  BLUR_LOCK_MODES,
  DEFAULT_BLUR_LOCK_MODE,
  normalizeBlurLockMode,
  getBlurLockMode,
  DIARY_MOODS,
  DIARY_WEATHERS,
  DIARY_STICKER_GROUPS,
  findDiaryMood,
  findDiaryWeather,
  parseDiaryFrontmatter,
  updateDiaryFrontmatter,
  inferDateKeyFromName,
  extractDiaryEntryMeta,
  buildCalendarMonth,
  groupEntriesByMonth,
  computeGrowthStats,
  buildNewDiaryTemplate
} = require("../src/helm-journal-data.js");

test("parseDiaryFrontmatter and updateDiaryFrontmatter preserve unknown fields and body", () => {
  const raw = [
    "---",
    "date: 2026-12-17",
    "mood: 平静",
    "custom_key: keep-me",
    "tags:",
    "  - 成长",
    "  - 思考",
    "---",
    "# 大睡觉理论",
    "今天终于想明白作息节奏。"
  ].join("\n");

  const parsed = parseDiaryFrontmatter(raw);
  assert.equal(parsed.hasFrontmatter, true);
  assert.equal(parsed.meta.date, "2026-12-17");
  assert.equal(parsed.meta.mood, "平静");
  assert.deepEqual(parsed.meta.tags, ["成长", "思考"]);

  const updated = updateDiaryFrontmatter(raw, { mood: "充实", weather: "晴" });
  assert.match(updated, /mood: 充实/);
  assert.match(updated, /weather: 晴/);
  assert.match(updated, /custom_key: keep-me/);
  assert.match(updated, /# 大睡觉理论\n今天终于想明白作息节奏。/);

  // Adding frontmatter to plain note without frontmatter
  const added = updateDiaryFrontmatter("纯正文日记", { date: "2026-12-17", mood: "喜悦" });
  assert.equal(added, "---\ndate: 2026-12-17\nmood: 喜悦\n---\n纯正文日记");
  const spaced = "---\r\nmood: 平静\r\n---\r\n\r\n# 手写的标题\r\n正文";
  assert.equal(updateDiaryFrontmatter(spaced, { mood: "充实" }), spaced.replace("平静", "充实"));
});

test("extractDiaryEntryMeta infers date from frontmatter, filename, or stat and builds clean excerpt", () => {
  assert.equal(inferDateKeyFromName("2026-12-17-夜思"), "2026-12-17");
  assert.equal(inferDateKeyFromName("20261205_随笔"), "2026-12-05");

  const file = {
    path: "Daily/dairy/大睡觉理论.md",
    basename: "大睡觉理论",
    stat: { ctime: new Date(2026, 11, 17, 13, 18).getTime(), mtime: new Date(2026, 11, 17, 13, 18).getTime() }
  };
  const content = "---\nmood: 思考\nweather: 晚风\n---\n# 大睡觉理论\n\n> 睡饱才能写出好代码 #睡眠 #自省";
  const meta = extractDiaryEntryMeta(file, content);

  assert.equal(meta.dateKey, "2026-12-17");
  assert.equal(meta.title, "大睡觉理论");
  assert.equal(meta.mood, "思考");
  assert.equal(meta.weather, "晚风");
  assert.deepEqual(meta.tags, ["睡眠", "自省"]);
  assert.equal(meta.excerpt, "睡饱才能写出好代码 #睡眠 #自省");
  assert.ok(meta.charCount > 10);
});

test("buildCalendarMonth produces 42 Monday-first cells with density and today flags", () => {
  const byDate = new Map([
    ["2026-12-17", [{ charCount: 420, mood: "充实" }]],
    ["2026-12-15", [{ charCount: 80, mood: "平静" }, { charCount: 90, mood: "喜悦" }]]
  ]);
  const cal = buildCalendarMonth(2026, 12, byDate, "2026-12-17");
  assert.equal(cal.label, "2026年 12月");
  assert.equal(cal.cells.length, 42);

  const cell17 = cal.cells.find((c) => c.dateKey === "2026-12-17");
  assert.equal(cell17.isToday, true);
  assert.equal(cell17.isCurrentMonth, true);
  assert.equal(cell17.count, 1);
  assert.equal(cell17.density, 2);
  assert.equal(cell17.moodSymbol, "✨");

  const cell15 = cal.cells.find((c) => c.dateKey === "2026-12-15");
  assert.equal(cell15.count, 2);
  assert.equal(cell15.density, 3);
  assert.equal(cell15.moodSymbol, "🌿");
});

test("groupEntriesByMonth and computeGrowthStats calculate streak, totals, and On This Day", () => {
  const entries = [
    { dateKey: "2026-12-17", charCount: 300, title: "今天", mtime: 3 },
    { dateKey: "2026-12-16", charCount: 250, title: "昨天", mtime: 2 },
    { dateKey: "2026-12-15", charCount: 200, title: "前天", mtime: 1 },
    { dateKey: "2025-12-17", charCount: 500, title: "去年今天", mtime: 0 }
  ];

  const groups = groupEntriesByMonth(entries);
  assert.deepEqual(groups.map((g) => g.monthKey), ["2026-12", "2025-12"]);
  assert.equal(groups[0].entries.length, 3);

  const stats = computeGrowthStats(entries, "2026-12-17");
  assert.equal(stats.totalEntries, 4);
  assert.equal(stats.totalChars, 1250);
  assert.equal(stats.activeDays, 4);
  assert.equal(stats.currentStreak, 3);
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.thisMonthCount, 3);
  assert.equal(stats.onThisDay.length, 1);
  assert.equal(stats.onThisDay[0].title, "去年今天");
});

test("new diaries begin with the date heading and one empty writing line after it", () => {
  const tpl = buildNewDiaryTemplate("2026-12-17");
  assert.match(tpl, /^---\ndate: 2026-12-17\nmood: 平静\nweather: 晴\n---\n# /);
  const { body } = parseDiaryFrontmatter(tpl);
  assert.equal(body, "# 2026年12月17日 · 星期四\n");
  assert.equal(parseDiaryFrontmatter(updateDiaryFrontmatter(tpl, { mood: "思考" })).body, body);
  assert.equal(parseDiaryFrontmatter(buildNewDiaryTemplate("2026-12-17", { title: "今天" })).body, "# 今天\n");
});

test("blur lock policies normalize safely and expose selectable delays", () => {
  assert.equal(DEFAULT_BLUR_LOCK_MODE, "delay_3m");
  assert.equal(BLUR_LOCK_MODES.length, 5);
  assert.equal(normalizeBlurLockMode("immediate"), "immediate");
  assert.equal(normalizeBlurLockMode("delay_30s"), "delay_30s");
  assert.equal(normalizeBlurLockMode("delay_10m"), "delay_10m");
  assert.equal(normalizeBlurLockMode("never"), "never");
  assert.equal(normalizeBlurLockMode("unknown"), "delay_3m");
  assert.equal(normalizeBlurLockMode(""), "delay_3m");

  assert.equal(getBlurLockMode("immediate").delayMs, 0);
  assert.equal(getBlurLockMode("delay_30s").delayMs, 30000);
  assert.equal(getBlurLockMode("delay_3m").delayMs, 180000);
  assert.equal(getBlurLockMode("delay_10m").delayMs, 600000);
  assert.equal(getBlurLockMode("never").delayMs, -1);
});

test("moods, weathers, and sticker groups resolve emoji symbols including legacy aliases", () => {
  assert.ok(DIARY_MOODS.length >= 8);
  assert.ok(DIARY_WEATHERS.every((w) => w.symbol && w.label));
  assert.ok(DIARY_STICKER_GROUPS.length >= 4);
  assert.ok(DIARY_STICKER_GROUPS.some((g) => g.isStamp && g.items.length >= 6));

  assert.equal(findDiaryMood("充实").symbol, "✨");
  assert.equal(findDiaryMood("喜悦").id, "开心");
  assert.equal(findDiaryMood("喜悦").symbol, "😄");
  assert.equal(findDiaryMood("思考").id, "灵感");
  assert.equal(findDiaryMood("思考").symbol, "💡");
  assert.equal(findDiaryMood("疲惫").id, "犯困");
  assert.equal(findDiaryMood("疲惫").symbol, "😴");
  assert.equal(findDiaryMood(""), null);

  assert.equal(findDiaryWeather("晴").symbol, "☀️");
  assert.equal(findDiaryWeather("晚风").symbol, "🌙");
  assert.equal(findDiaryWeather("台风"), null);
});
