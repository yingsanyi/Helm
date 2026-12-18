const test = require("node:test");
const assert = require("node:assert/strict");
const { trendHeadlines, advanceTrends } = require("../src/helm-trend-flow.js");

test("missing, partial and duplicate summaries keep the lead and fall back to Chinese insights", () => {
  const lead = "本地导读";
  const snapshot = {
    preview: [{}],
    overview: { lead, insights: [{ text: "观察一" }, { text: "观察二" }, { text: "观察三" }] }
  };
  assert.deepEqual(trendHeadlines(undefined, "正在更新"), ["正在更新"]);
  assert.deepEqual(trendHeadlines({ preview: [{}] }, "打开日报"), ["打开日报"]);
  assert.deepEqual(trendHeadlines(snapshot, lead), [lead, "观察一", "观察二"]);
  snapshot.digest = { items: [null, { headline: 3 }, { headline: "Raw title" }, { headline: " 本地导读 " },
    { headline: "亮点" }, { headline: "亮点" }] };
  assert.deepEqual(trendHeadlines(snapshot, lead), [lead, "亮点", "观察一"]);
  snapshot.preview = [];
  assert.deepEqual(trendHeadlines(snapshot, lead), [lead]);
});

function source(id, texts) {
  const slides = texts.map((textContent, index) => ({
    textContent,
    className: index === 0 ? "trendHeadline is-current" : "trendHeadline",
    classList: { remove(name) { slides[index].className = slides[index].className.replace(name, ""); } }
  }));
  slides.forEach((slide, i) => {
    slide.nextElementSibling = slides[i + 1];
    slide.parentElement = { firstElementChild: slides[0] };
  });
  return {
    dataset: { id },
    querySelector: (selector) => slides.find((s) => s.className.includes(selector.slice(1))),
    setAttribute(name, value) { this[name] = value; }
  };
}

test("the two stories rotate independently without losing their accessible titles or wrapping to a blank", () => {
  const gh = source("github", ["项目导读", "离线搜索", "本地编译"]);
  const ai = source("ai", ["论文导读", "视频推理"]);
  const stories = { querySelector: (selector) => selector === ".github" ? gh : ai };
  const read = () => [gh, ai].map((s) => s.querySelector(".is-current").textContent);
  function pass(seconds) {
    for (let i = 0; i < seconds; i++) advanceTrends(stories);
    return read();
  }
  assert.deepEqual(pass(6), ["项目导读", "论文导读"]);
  assert.deepEqual(pass(1), ["离线搜索", "论文导读"]);
  assert.equal(gh["aria-label"], "打开完整日报 · GitHub Trending · 离线搜索");
  assert.deepEqual(pass(5), ["离线搜索", "视频推理"]);
  assert.equal(ai.title, "打开完整日报 · AI Trending · 视频推理");
  assert.deepEqual(pass(5), ["本地编译", "视频推理"]);
  assert.deepEqual(pass(5), ["本地编译", "论文导读"]);
  assert.deepEqual(pass(5), ["项目导读", "论文导读"]);
  const single = source("ai", ["正在更新"]);
  const waiting = { querySelector: () => single };
  for (let i = 0; i < 30; i++) advanceTrends(waiting);
  assert.equal(single.querySelector(".is-current").textContent, "正在更新");
  assert.equal(single.querySelector(".is-leaving"), undefined);
});
