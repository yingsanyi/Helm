const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { inspectVisible } = require("../src/helm-social-visible.js");

// Exercise the exact serialized guest function without Electron, accounts,
// browser permissions or a network. Only the DOM primitives it needs exist.
const site = "https://creator.xiaohongshu.com";
const empty = { blocked: false, identity: "", cards: [], tables: [] };
const blocked = { ...empty, blocked: true };
function element(tag, ...children) {
  const el = {
    tag, nodeType: 1, childNodes: [], children: [], parentElement: null, attrs: {}, style: {},
    matches(selector) {
      return selector.split(",").some(s => {
        if (s === tag) return true;
        const m = s.match(/^([a-z]*)\[([\w-]+)(?:(\*?=)([\w-]+)(?: i)?)?\]$/);
        if (!m || m[1] && m[1] !== this.tag || !(m[2] in this.attrs)) return false;
        return !m[3] || (m[3] === "=" ? this.attrs[m[2]] === m[4] : this.attrs[m[2]].includes(m[4]));
      });
    },
    contains(node) { return !!node && (node === this || this.contains(node.parentElement)); },
    closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s); },
    querySelectorAll(s) {
      return this.children.flatMap(c => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]);
    },
    getBoundingClientRect() {
      const left = this.x ?? 10, top = this.y ?? 20;
      return { left, top, width: 80, height: 16, right: left + 80, bottom: top + 16 };
    }
  };
  for (const child of children) {
    const node = typeof child === "string" ? { data: child, nodeType: 3, length: child.length } : child;
    node.parentElement = el;
    if (node.nodeType === 1) {
      if (el.children.length) el.children.at(-1).nextElementSibling = node;
      el.children.push(node);
    }
    el.childNodes.push(node);
  }
  return el;
}
const div = (...nodes) => element("div", ...nodes);
const span = (...nodes) => element("span", ...nodes);
const card = (label, value) => div(span(label), span(value));
const withAttrs = (el, attrs) => Object.assign(el, { attrs });
const table = (head, ...rows) => element("table",
  element("thead", element("tr", ...head.map(t => element("th", t)))),
  element("tbody", ...rows.map(row => element("tr", ...row.map(t => element("td", t))))));
function read(content, origin = site, pathname = "/creator/home") {
  const body = element("body", content);
  const window = {};
  window.top = window;
  let current;
  const document = {
    body, querySelectorAll: s => body.querySelectorAll(s),
    elementFromPoint() { return current.covered ? body : current; },
    createRange: () => ({
      selectNodeContents(node) { current = node.parentElement; },
      getClientRects() { return [current.getBoundingClientRect()]; }
    })
  };
  const page = {
    window, document, location: { origin, pathname }, innerWidth: 1024, innerHeight: 780,
    getComputedStyle: node => ({ visibility: "visible", display: "block", opacity: "1", ...node.style })
  };
  return JSON.parse(JSON.stringify(vm.runInNewContext("(" + inspectVisible.toString() + ")()", page)));
}

test("the helper runs without closures, returns only eligible visible numeric cards and exact public identity", () => {
  const result = read(div(span("小红书号：sample_8"), card("粉丝数", "1,954"), div(span("2.3"), span("万"), div(span("笔记阅读"))),
    div("今日获赞：１０"), div("22 收藏量"), div("个人简介，暂无简介"), card("收益", "917"), card("消息", "2")));
  assert.deepEqual(result, { ...empty, identity: "sample_8", cards: [
    { label: "粉丝数", value: "1,954" }, { label: "笔记阅读", value: "2.3万" },
    { label: "今日获赞", value: "10" }, { label: "收藏量", value: "22" }
  ] });
  assert.equal(read(div(span("抖音号："), span("hello_1")), "https://creator.douyin.com").identity, "hello_1");
  assert.equal(read(div(span("小红书号：hello_1")), "https://creator.douyin.com").identity, "");
  assert.equal(read(div("UID:9876"), "https://member.bilibili.com").identity, "9876");
  assert.deepEqual(read(div("小红书号：abc", "小红书号：def", card("阅读数", "981"))), blocked);
});

test("nearest complete period and split unit win once per label, with no duplicate wrapper candidate", () => {
  const nested = div(span("累计"), div(span("昨日"), div(card("播放量", "1.3"), span("万"))));
  assert.deepEqual(read(nested).cards, [{ label: "播放量", value: "1.3万", context: "昨日" }]);
  const dashboard = div(div(span("近7天"), card("分享量", "50")), div(span("今日"), card("分享量", "0")),
    div(span("2026-03-28"), card("净增粉丝", "−2")), card("评论量", "331"));
  assert.deepEqual(read(dashboard).cards, [
    { label: "分享量", value: "50", context: "近7天" }, { label: "分享量", value: "0", context: "今日" },
    { label: "净增粉丝", value: "−2", context: "2026-03-28" }, { label: "评论量", value: "331" }
  ]);
  const summary = div(span("近7天"), span("近30天"), card("点赞数", "45"));
  assert.deepEqual(read(summary).cards, [{ label: "点赞数", value: "45", context: "多日" }]);
});

test("short comparison badges cannot replace the displayed count, and per-work items stay separate", () => {
  const stats = div(span("近 7 天"), div(span("笔记阅读量 （万）"), span("3.8"), div(span("环比"), span("+2.4%"))));
  const unrelated = withAttrs(div(card("分享量", "441")), { class: "video-item" });
  assert.deepEqual(read(div(stats, unrelated)).cards, [
    { label: "笔记阅读量(万)", value: "3.8", context: "近 7 天" }
  ]);
});

test("clipped, obscured, hidden, ambiguous, private and form content stays out of the projection", () => {
  const invisible = withAttrs(card("收藏量", "71"), { "aria-hidden": "true" });
  const secret = { nodeType: 3, length: 12, get data() { throw new Error("no private reads"); } };
  assert.deepEqual(read(div(
    invisible, div(span("粉丝数"), Object.assign(span("20"), { covered: true })),
    div(span("获赞"), Object.assign(span("85"), { x: 1200 })),
    div(span("收藏量"), Object.assign(span("102"), { y: -1 })),
    Object.assign(card("点赞", "112"), { style: { opacity: "0" } }),
    Object.assign(card("获赞", "1"), { style: { visibility: "hidden" } }),
    element("form", div(secret)), element("a", card("粉丝", "101")),
    withAttrs(div(div(secret)), { class: "comment-list" }), card("余额", "105"),
    div(span("分享"), span("1"), span("2")), div(span("分享"), span("1 2")),
    div(span("粉丝数"), span("手机号"), span("13456789123")), div(span("播放量"), span("评论量"), span("20"))
  )), empty);
});

test("wrong host, sign-in paths, challenge elements and visible authentication overlays block a read", () => {
  for (const url of ["http://creator.xiaohongshu.com", "https://creator.xiaohongshu.com.evil", "https://passport.bilibili.com"]) {
    assert.deepEqual(read(card("播放量", "18"), url), blocked);
  }
  assert.deepEqual(read(card("播放量", "18"), site, "/passport/"), blocked);
  for (const control of [withAttrs(element("input"), { type: "password" }), withAttrs(div(), { class: "qr-code" }),
    withAttrs(div(), { role: "dialog" }), span("请先登录"), span("扫码登录")]) {
    assert.deepEqual(read(div(control, card("播放量", "18"))), blocked);
  }
  const hidden = Object.assign(withAttrs(div(), { class: "captcha" }), { style: { display: "none" } });
  assert.deepEqual(read(div(hidden, card("粉丝", "200"))).cards, [{ label: "粉丝", value: "200" }]);
});

test("visible account tables keep row dates with values, reject unrecognized or obscured dimensions", () => {
  const account = table(["统计日期", "阅读量", "收藏数"], ["2025-11-11", "3,000", "0"], ["昨天", "2", "1"]);
  const unknown = table(["日期", "地区", "播放量"], ["2025-11-11", "私有区域", "403"]);
  const obscured = table(["日期", Object.assign(span("作者"), { covered: true }), "阅读量"], ["2025-11-11", "个人", "123"]);
  const split = table(["日期", "阅读量", "点赞量"], ["2025-11-11", "32"]);
  assert.deepEqual(read(div(account, unknown, obscured, split)), {
    ...empty, tables: [{ headers: ["统计日期", "阅读量", "收藏数"], rows: [["2025-11-11", "3,000", "0"]] }]
  });
});

test("work tables keep only public metadata and structured numbers and never inspect linked text", () => {
  const posts = table(["BVID", "稿件标题", "可见范围", "播放量", "弹幕数"],
    ["BV1234567890", "测试标题", "公开", "400", "6"],
    ["BV1234567891", "私密标题", "仅自己", "114", "4"],
    ["BV1234567892", element("a", "测试链接"), "所有人可见", "333", "7"]);
  const noStatus = table(["稿件ID", "标题", "投币量"], ["BV1234567893", "没有公开状态", "2"]);
  assert.deepEqual(read(div(posts, noStatus), "https://member.bilibili.com").tables, [
    { headers: ["BVID", "稿件标题", "播放量", "弹幕数"], rows: [["BV1234567890", "测试标题", "400", "6"], ["BV1234567892", "", "333", "7"]] },
    { headers: ["稿件ID", "标题", "投币量"], rows: [["BV1234567893", "", "2"]] }
  ]);
});

test("output has independent caps for cards, tables and rows", () => {
  const cards = Array.from({ length: 50 }, (_, index) => card("总粉丝数", String(index)));
  const grids = Array.from({ length: 4 }, () => table(["日期", "粉丝数"],
    ...Array.from({ length: 40 }, () => ["2025-01-03", "58"])));
  const { tables, cards: actual } = read(div(...cards, ...grids));
  assert.equal(actual.length, 48);
  assert.equal(tables.length, 3);
  assert.ok(tables.every(t => t.rows.length === 30));
});
