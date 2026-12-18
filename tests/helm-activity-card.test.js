const test = require("node:test");
const assert = require("node:assert/strict");
const { activityCard } = require("../src/helm-activity-card.js");
const { activityMap, activityDetail } = require("../src/helm-desk-activity.js");

const at = (day, hour) => new Date(2027, 0, 2 + day, hour).getTime();

function snapshot(range, hour = 17) {
  const work = { path: "Work", name: "Work", children: [] };
  const files = ["a", "b", "c", "hidden"].map((basename, i) => ({
    extension: "md", path: (i ? work.path + "/" : "") + basename + ".md",
    basename, stat: { mtime: at(i === 2 ? -2 : 0, 1) }
  }));
  const app = {
    vault: {
      getRoot: () => ({ children: [work] }),
      getAbstractFileByPath: (path) => path === work.path ? work : null
    },
    metadataCache: {
      getFileCache: (file) => file === files[3] ? { frontmatter: { helm_private: true } } : {}
    }
  };
  const view = { app, plugin: { app, settings: {} }, vaultFiles: () => files };
  const events = [at(-1, 18), at(0, 2), at(0, 5)].map((when) => ({ path: files[0].path, at: when }));
  return activityMap(view, { events }, range, at(0, hour));
}

test("the period total deduplicates notes while a point opens just that column across all folders", () => {
  const activity = snapshot("week");
  const [status, body, footer] = activityCard({ activity }, "M");
  assert.match(status, /data-id="week" aria-pressed="true"/);
  assert.match(body, /<b>3<\/b>篇活跃笔记/);
  assert.match(body, /峰值 2 篇/);
  assert.match(footer, /活跃 3 天/);
  assert.doesNotMatch(body, /Work|\.md|hidden\.md/);
  assert.equal((body.match(/class="tracePoint/g) || []).length, 7);
  const buttons = [...body.matchAll(/data-action="inkDetail" data-id="([^"]+)"/g)];
  const id = buttons[6][1].replaceAll("&quot;", '"');
  assert.deepEqual(JSON.parse(id), [null, "2027-01-02"]);
  const detail = activityDetail(activity, id);
  assert.match(detail, /全部书架 · 1月2日 周六 · 2 篇/);
  assert.match(detail, /a\.md/);
  assert.match(detail, /Work\/b\.md/);
  assert.doesNotMatch(detail, /hidden\.md|Work\/c\.md/);
});

test("today stops at the current interval and never paints a future decline", () => {
  const activity = snapshot("today", 9);
  const [status, body, footer] = activityCard({ activity }, "S");
  assert.match(status, /data-id="today" aria-pressed="true"/);
  assert.equal((body.match(/class="traceFuture"/g) || []).length, 3);
  assert.equal((body.match(/class="tracePoint/g) || []).length, 3);
  assert.match(body, /class="tracePoint traceNow"[^>]+08:00–12:00 · 0 篇/);
  assert.match(body, /120 100 V100 H0 Z/);
  assert.match(footer, /活跃 2 个时段/);
  const [, first] = activityCard({ activity: snapshot("today", 2) }, "L");
  assert.doesNotMatch(first, /class="traceLine"|linearGradient|NaN|Infinity/);
  assert.equal((first.match(/class="tracePoint/g) || []).length, 1);
});

test("empty cards are flat, even while waiting for the first record", () => {
  const data = snapshot("week");
  data.rows = [];
  data.notes.clear();
  for (const size of ["S", "M", "L"]) {
    const [, body] = activityCard({ activity: data }, size);
    assert.match(body, /近 7 天暂无活动/);
    assert.equal((body.match(/--point-y:100%/g) || []).length, 7);
    assert.doesNotMatch(body, /linearGradient|tracePeak|NaN|Infinity/);
  }
  assert.match(activityCard({}, "S")[1], /读取/);
});

test("SVG control handles never exceed their endpoints, even at plateaus and abrupt peaks", () => {
  const activity = snapshot("week");
  const values = [0, 2, 17, 17, 1, 4, 3];
  activity.rows = [{ cells: values.map((size) => ({ size })) }];
  activity.axis[0].short = "<b>";
  activity.axis[0].label = '"><script>';
  const [, body] = activityCard({ activity }, "L");
  assert.doesNotMatch(body, /<script>/);
  assert.match(body, /&lt;b&gt;/);
  const line = body.match(/class="traceLine" d="([^"]+)"/)[1];
  const [start, ...segments] = line.slice(1).split(" C").map((s) => s.split(" ").map(Number));
  assert.equal(segments.length, 6);
  let [x, y] = start;
  for (const [x1, y1, x2, y2, x3, y3] of segments) {
    assert(x < x1 && x1 < x2 && x2 < x3);
    assert(y3 >= 0 && y3 <= 100);
    for (const value of [y1, y2]) assert(value >= Math.min(y, y3) && value <= Math.max(y, y3));
    x = x3;
    y = y3;
  }
  assert.equal(x, 300);
});
