const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchTechnology, isTechUrl } = require("../src/helm-low-tech");

const NOW = Date.parse("2026-04-03T10:00:00Z");
const ARXIV = "https://rss.arxiv.org/atom/cs.RO+eess.SY+eess.SP+cs.NI";
const PX4 = "https://github.com/PX4/PX4-Autopilot/releases.atom";
const ABS = "https://arxiv.org/abs/2604.";
const TAG = "https://github.com/PX4/PX4-Autopilot/releases/tag/";
const response = (body) => ({ status: 200, text: "<feed>" + body + "</feed>" });
const fetchSample = (papers, releases = "") => fetchTechnology(({ url }) => response(url === ARXIV ? papers : releases), NOW);
function paper(id, title = "Drone delivery", summary = "We propose a route planner.", options = {}) {
  return '<entry><link href="' + ABS + id + '"/><title>' + title + "</title>" +
    "<published>" + (options.date || "2026-04-02T00:00:00-04:00") + "</published>" +
    "<updated>2026-04-03T01:12:13.555+00:00</updated>" +
    "<arxiv:announce_type>" + (options.type || "new") + "</arxiv:announce_type>" +
    "<summary>arXiv:2604." + id + "v1 Announce Type: new \nAbstract: " + summary + "</summary></entry>";
}
function release(tag = "v1.2.3", date = "2026-03-01T00:00:00Z") {
  return '<entry><link rel="alternate" type="text/html" href="' + TAG + tag + '"/>' +
    "<updated>" + date + "</updated><title>" + tag + " - Stable Release</title>" +
    '<content type="html">&lt;h2&gt;What&#39;s Changed&lt;/h2&gt;' +
    '&lt;p&gt;Improved &lt;a href=&quot;https://invalid.example&quot;&gt;landing&lt;/a&gt; control.&lt;/p&gt;</content></entry>';
}

test("two anonymous fixed Atom requests use the announcement date and actual release notes", async () => {
  const requests = [];
  const result = await fetchTechnology(async (request) => {
    requests.push(request);
    return response(request.url === ARXIV
      ? paper("00123", "eVTOL &#x202e;navigation &amp; safety", "We present <b>vision</b> control. Delay &lt; 3 ms. &lt;script&gt;bad&lt;/script&gt;")
      : release());
  }, NOW);
  assert.deepEqual(requests, [ARXIV, PX4].map((url) => ({
    url, method: "GET", headers: { Accept: "application/atom+xml" }, throw: false
  })));
  assert.deepEqual(result, { items: [
    { title: "eVTOL navigation & safety", date: "2026-04-02", source: "arXiv",
      kind: "预印本", summary: "We present vision control. Delay less than 3 ms.", url: ABS + "00123" },
    { title: "PX4 飞控 v1.2.3 稳定版", date: "2026-03-01", source: "PX4-Autopilot",
      kind: "版本发布", summary: "Improved landing control.", url: TAG + "v1.2.3" }
  ], warnings: [] });
});

test("only new civilian aviation papers and the newest stable release survive", async () => {
  const papers = [
    paper("00001", "UAV-assisted communications"), paper("00001", "Duplicate UAV"),
    paper("00002", "Low-altitude network sensing"), paper("00003", "Urban air mobility"),
    paper("00004", "Autonomous landing", "Our quadrotor uses a camera.", { type: "cross" }),
    paper("00005", "Humanoid aerial skills"), paper("00006", "Military UAV control"),
    paper("00007", "UAV fleet tests", "An analysis of weapons and combat."),
    paper("00008", "Low altitude plant growth"), paper("00009", "Flight by drones", "Revision", { type: "replace" }),
    "<!--" + paper("00010") + "-->", "<script>" + paper("00011") + "</script>",
    paper("00012").replace("href=", "data-href=")
  ].join("");
  const { items, warnings } = await fetchSample(papers, [
    release("v1.1.9", "2026-01-02T00:00:00Z"), release(), release("v2.0.0-rc1", "2026-04-01T00:00:00Z"),
    release("v2.0.0", "2026-04-01T00:00:00Z").replace("Stable Release", "Beta")
  ].join(""));
  assert.deepEqual(warnings, []);
  assert.deepEqual(items.map((item) => item.url), [ABS + "00001", ABS + "00002", ABS + "00003", ABS + "00004", TAG + "v1.2.3"]);
});

test("stale, invalid or future dates are discarded without using the fetch date as a substitute", async () => {
  const bad = ["invalid", "2026-02-29T12:00:00Z", "2026-04-03T10:00:01Z", "2026-04-01T24:00:00Z", "2026-04-01", "2021-01-01T00:00:00Z"];
  const papers = bad.map((date, i) => paper("0000" + i, "Drone rescue", "Experiment.", { date })).join("");
  const result = await fetchSample(papers, release("v3.0.0", "2026-04-04T00:00:00Z"));
  assert.deepEqual(result.items, []);
  assert.equal(result.warnings.length, 2);
});

test("the first eight rows keep room for a release, sort newest first and bound the technical excerpt", async () => {
  const papers = Array.from({ length: 12 }, (_, i) => paper(String(10000 + i), "UAV " + i,
    "General motivation. ".repeat(40) + "We introduce a landing sensor. " + "Discussion. ".repeat(100),
    { date: i === 1 ? "2026-04-03T00:00:00Z" : "2026-04-01T00:00:00Z" })).join("");
  const { items } = await fetchSample(papers, release("v1.2.3", "2026-04-02T00:00:00Z"));
  assert.equal(items.length, 8);
  assert.deepEqual(items.slice(0, 3).map((item) => item.date), ["2026-04-03", "2026-04-02", "2026-04-01"]);
  assert.match(items[0].summary, /^We introduce/);
  assert(items.every((item) => item.summary.length <= 520 && isTechUrl(item.url)));
});

test("links must be canonical article URLs or numeric stable tags", () => {
  for (const value of [null, [ABS + "12345"], "http://arxiv.org/abs/2604.12345", "https://arxiv.org@other.example/abs/2604.12345",
    ABS + "12345\n", ABS + "12345?r=1", ABS + "12345#hash", "https://arxiv.org/abs/2613.12345",
    TAG + "v1.2.3-rc1", TAG + "v1.2.3/../bad", TAG + "v1.2.3%2Fextra", "https://github.com/other/repo/releases/tag/v1.2.3"]) {
    assert.equal(isTechUrl(value), false);
  }
});

test("failed requests are isolated and never expose response bodies or connection diagnostics", async () => {
  for (const bad of [
    { status: 429, text: "private" }, { status: 200, text: "<html>private</html>" },
    response("x".repeat(3 * 1024 * 1024)), null
  ]) {
    const result = await fetchTechnology(({ url }) => {
      if (url === PX4) return response(release());
      if (!bad) throw Error("private");
      return bad;
    }, NOW);
    assert.deepEqual(result.items.map((item) => item.url), [TAG + "v1.2.3"]);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /^arXiv /);
    assert.doesNotMatch(result.warnings[0], /private/);
  }
});

test("both request timeouts are bounded and cleaned up", async () => {
  const originalSet = global.setTimeout, originalClear = global.clearTimeout;
  const delays = [], cleared = [];
  try {
    global.setTimeout = (fn, ms) => { queueMicrotask(fn); return delays.push(ms); };
    global.clearTimeout = (id) => cleared.push(id);
    const { items, warnings } = await fetchTechnology(() => new Promise(() => {}), NOW);
    assert.deepEqual(delays, [10000, 10000]);
    assert.deepEqual(cleared, [1, 2]);
    assert.deepEqual(items, []);
    assert.equal(warnings.filter((message) => message.includes("请求超时")).length, 2);
  } finally {
    global.setTimeout = originalSet;
    global.clearTimeout = originalClear;
  }
});
