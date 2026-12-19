const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchPolicies, isPolicyUrl } = require("../src/helm-low-policy.js");

const now = Date.parse("2026-12-12T16:45:00Z"); // 13th in Beijing
const directory = "https://zfxxgk.ndrc.gov.cn/web/dirlist.jsp?UnitId=131";
const caac = "https://www.caac.gov.cn";
const documentLink = (id, section = "gfxwj") => "/xxgk/fdzdgknr/" + section + "/art/2026/art_" + id + ".html";
const consultationLink = "/hdjl/yjzj/art/2026/art_" + "a".repeat(32) + ".html";
const row = (href, title, date, number = "") =>
  '<tr><td>1</td><td><a href="' + href + '" target="_blank">' + title +
  '</a></td><td nowrap>' + date + "</td><td>" + number + "</td></tr>";
const response = (text) => ({ status: 200, text });
const cms = (html) => response(JSON.stringify({ success: true, data: { html } }));
const other = row(documentLink(22222222), "航空油料审定程序", "2026年12月01日");
const draft = '<li><span class="date">2026-12-13</span><span class="phone-date">12-13</span>' +
  '<span class="progress-time">' + Date.parse("2027-01-01T17:00:00Z") + '</span>' +
  '<p><a class="t" href="' + consultationLink + '"><span class="progress">进行中</span>' +
  '关于征求《低空飞行试行办法（征求意见稿）》意见的函</a></p></li>';

function feed(url) {
  if (url === directory) return "ndrc";
  const { searchParams } = new URL(url);
  if (searchParams.get("tagId") === "二级栏目_list1") return "consultation";
  return JSON.parse(JSON.parse(searchParams.get("paramJson")).search).title;
}

test("fixed anonymous policy queries separate issue dates, consultation deadlines, interpretations and standards", async () => {
  const requests = [];
  const sources = {
    ndrc: response(row("iteminfo.jsp?id=10101", "关于印发《低空统计办法》的通知(发改办低空〔2026〕321号)", "2026-12-12")),
    consultation: cms(draft),
    无人: cms(row(documentLink(11111111, "bzgf/xybz"), "民用无人驾驶航空器数据要求", "2026年12月08日", "MH/T 4000-2026") +
      row(documentLink(22222222, "zcjd"), "解读丨《无人机管理办法》", "2026年12月11日")),
    低空: cms(row(documentLink(33333333), "低空通信技术管理办法", "2026年12月09日", "民航规〔2026〕1号"))
  };
  const { items, warnings } = await fetchPolicies(async (options) => {
    requests.push(options);
    return sources[feed(options.url)];
  }, now);
  assert.deepEqual(warnings, []);
  assert.equal(requests.length, 4);
  assert.deepEqual(new Set(requests.map(({ url }) => feed(url))), new Set(Object.keys(sources)));
  for (const options of requests) {
    const { url } = options;
    if (url !== directory) assert.equal(url.split("?")[0], caac + "/api-gateway/jpaas-publish-server/front/page/build/unit");
    assert.deepEqual(options, { url, method: "GET", headers: { Accept: url === directory ? "text/html" : "application/json" }, throw: false });
  }
  assert.deepEqual(items.map((item) => [item.date, item.kind]), [
    ["2026-12-13", "征求意见"], ["2026-12-12", "政策发布"], ["2026-12-11", "政策解读"],
    ["2026-12-09", "政策发布"], ["2026-12-08", "行业标准"]
  ]);
  assert.equal(items[0].url, caac + consultationLink);
  assert.doesNotMatch(items[0].title, /进行中/);
  assert.match(items[0].summary, /2027-01-02/);
  assert.equal(items[1].url, "https://zfxxgk.ndrc.gov.cn/web/iteminfo.jsp?id=10101");
  assert.equal(items[1].source, "国家发展改革委");
  assert.match(items[1].summary, /发改办低空〔2026〕321号/);
  assert.match(items.at(-1).summary, /MH\/T 4000-2026/);
  assert(items.every((item) => isPolicyUrl(item.url) && item.summary));
});

test("ignore stale, future, malformed, unrelated and news entries and never follow embedded links", async () => {
  const fake = row(documentLink(33333333), "低空经济发展意见", "2026-12-01");
  const html = [
    "<!--" + fake + "-->", "<script>" + fake + "</script>", "<template>" + fake + "</template>",
    row(documentLink(11111111), "机场无人驾驶设备应用通知", "2026-12-08"),
    row(documentLink(11111112), "低空经济行业会议通知", "2026-12-08"),
    row(documentLink(11111113), "开展低空经济课题征集的公告", "2026-12-08"),
    row(documentLink(11111114), "低空经济进入发展快车道", "2026-12-08"),
    row(documentLink(11111115), "无人机监管通知", "2026-02-30"),
    row(documentLink(11111116), "无人机监管要求", "2026-12-14"),
    row(documentLink(11111117), "低空服务管理意见", "2021-01-01"),
    row(documentLink(11111118), "无人机管理办法", ""),
    row("https://evil.example/", "无人机管理办法", "2026-12-08"),
    row(documentLink(11111119), "无<b>人</b>机&#x202e;监管规定<script>alert(1)</script>", "2026-12-07")
  ].join("");
  let calls = 0;
  const { items } = await fetchPolicies(async ({ url }) => {
    calls++;
    return feed(url) === "无人" ? cms(html) : response("");
  }, now);
  assert.equal(calls, 4);
  assert.deepEqual(items.map((item) => item.title), ["无人机监管规定"]);
});

test("allow only canonical official article URLs including when reading snapshots", () => {
  const valid = caac + documentLink(12345678);
  assert(isPolicyUrl(valid));
  for (const url of [null, [], 5, directory, valid + "#x", valid + "?x", valid + "\n", valid.replace("https:", "http:"),
    valid.replace(".gov.cn", ".gov.cn.evil.test"), valid.replace(".gov.cn", ".gov.cn@evil.test"),
    valid.replace(".gov.cn", ".gov.cn:443"), valid.replace("gfxwj", "gfxwj/../gfxwj"),
    valid.replace("gfxwj", "news"), "https://zfxxgk.ndrc.gov.cn/web/iteminfo.jsp?id=1&next=foo"]) {
    assert.equal(isPolicyUrl(url), false, String(url));
  }
});

test("deduplicate across publishers and sort before selecting the latest eight", async () => {
  const docs = Array.from({ length: 10 }, (_, i) => row(documentLink(10000001 + i),
    "第" + i + "批无人机试点通知", "2026-12-" + String(i + 1).padStart(2, "0"), "发改低空〔2026〕" + i + "号"));
  const { items } = await fetchPolicies(async ({ url }) => {
    if (url === directory) return response(row("iteminfo.jsp?id=311", "关于低空试点的通知(发改低空〔2026〕9号)", "2026-12-09"));
    if (feed(url) === "consultation") return cms(draft);
    return cms(docs.join(""));
  }, now);
  assert.equal(items.length, 8);
  assert.deepEqual(items.map((item) => item.date.slice(-2)), ["13", "10", "09", "08", "07", "06", "05", "04"]);
});

test("isolate errors and omit diagnostics, fake records and unsuccessful CMS payloads", async () => {
  const { items, warnings } = await fetchPolicies(async ({ url }) => {
    if (url === directory) throw new Error("private path");
    if (feed(url) === "无人") return { status: 503 };
    if (feed(url) === "低空") return response("x".repeat(600000));
    return cms(draft);
  }, now);
  assert.equal(items.length, 1);
  assert.equal(warnings.length, 3);
  assert.doesNotMatch(warnings.join(""), /private path/);
  assert.match(warnings.join(""), /503/);
  assert.match(warnings.join(""), /过大/);
  const failed = await fetchPolicies(async ({ url }) => {
    if (url === directory) return response("<p>unavailable</p>");
    if (feed(url) === "consultation") return response(JSON.stringify({ success: false, data: { html: draft } }));
    return feed(url) === "无人" ? response("{") : cms(other);
  }, now);
  assert.deepEqual(failed.items, []);
  assert.equal(failed.warnings.length, 3);
});

test("each query has a bounded wait and clears its timer", async () => {
  const originalSet = global.setTimeout, originalClear = global.clearTimeout;
  const delays = [], cleared = [];
  try {
    global.setTimeout = (fn, ms) => { queueMicrotask(fn); return delays.push(ms); };
    global.clearTimeout = (id) => cleared.push(id);
    const { items, warnings } = await fetchPolicies(() => new Promise(() => {}), now);
    assert.deepEqual(items, []);
    assert.equal(warnings.length, 4);
    assert(warnings.every((warning) => warning.includes("请求超时")));
    assert.deepEqual(delays, [10000, 10000, 10000, 10000]);
    assert.deepEqual(cleared, [1, 2, 3, 4]);
  } finally {
    global.setTimeout = originalSet;
    global.clearTimeout = originalClear;
  }
});
