const test = require("node:test");
const assert = require("node:assert/strict");
const { EMPTY, materialize, changesBetween } = require("../src/helm-social-model.js");
const {
  saveWork, planPublication, changeRelease, shareWork, revokeShare, publicUrl, validateRelease, revoked, pending
} = require("../src/helm-social-workflow.js");
const { permittedAfterReview, permittedRefs } = require("../src/helm-social-sources.js");

function base() {
  const state = EMPTY();
  state.brands.push({ id: "one", name: "科普", goal: "新增关注" }, { id: "two", name: "课堂", goal: "咨询" });
  for (const [id, brandId] of [["first", "one"], ["second", "one"], ["third", "two"]]) {
    state.accounts.push({ id, brandId, name: id, platform: "小红书", identity: id, active: true });
  }
  const work = saveWork(state, { id: "demo", title: "一段演示", brandId: "one", body: "脚本",
    originPaths: ["卡片/本月.md"], sourcePaths: ["教材/案例.md"], shareIds: [], assetPaths: ["视频/演示.mp4"] });
  return { state, work, accounts: state.accounts };
}
const fields = { title: "一次改写", body: "正文", scheduledAt: "2026-04-03T13:00", tags: "演示" };
const completed = { url: "https://www.xiaohongshu.com/explore/abc?share=private", publishedAt: "2024-01-01T00:00:00Z" };

test("one work, two accounts, independent publication snapshots, confirmation and history", () => {
  const { state, work, accounts } = base();
  const a = planPublication(state, work, accounts[0], fields);
  const b = planPublication(state, work, accounts[1], fields);
  assert.equal(a.status, "scheduled");
  assert.throws(() => changeRelease(state, a.id, "published", completed));
  assert.throws(() => changeRelease(state, a.id, "handoff", { verified: true }));
  changeRelease(state, a.id, "confirm");
  assert.throws(() => changeRelease(state, a.id, "handoff", { verified: false }));
  changeRelease(state, a.id, "handoff", { verified: true });
  assert.equal(a.status, "unknown");
  assert.throws(() => changeRelease(state, a.id, "handoff", { verified: true }));
  assert.throws(() => changeRelease(state, a.id, "cancel"));
  changeRelease(state, a.id, "submitted");
  assert.equal(a.status, "submitted");
  changeRelease(state, a.id, "published", completed);
  assert.equal(a.url, "https://www.xiaohongshu.com/explore/abc");
  assert.equal(a.attempts.length, 3);
  const saved = structuredClone(a);
  planPublication(state, work, accounts[1], { ...fields, title: "另一份文案", scheduledAt: "2026-06-01T16:00" }, b);
  assert.deepEqual(a, saved);
  assert.equal(b.title, "另一份文案");
  assert.deepEqual(a.originPaths, work.originPaths);
  assert.throws(() => changeRelease(state, a.id, "cancel"));
  assert.throws(() => planPublication(state, work, accounts[0], fields, a));
  changeRelease(state, b.id, "confirm");
  changeRelease(state, b.id, "handoff", { verified: true });
  assert.throws(() => changeRelease(state, b.id, "published", completed), /已登记/);
  changeRelease(state, b.id, "notSent");
  assert.equal(b.status, "review");
  assert.equal(b.confirmedAt, "");
  changeRelease(state, b.id, "cancel");
  assert.equal(pending(b), false);
  const reloaded = materialize([{ id: "rev", changes: changesBetween(EMPTY(), state, new Map()) }]);
  assert.deepEqual(reloaded.state.publications[0], saved);
});

test("drafting requires accepted topics and changed versions invalidate pending confirmation", () => {
  const { state, work, accounts } = base();
  const draft = { id: "candidate", title: "未采纳", topicId: "topic", brandId: "one" };
  state.topics.push({ id: "topic", brandId: "one", status: "candidate" });
  assert.throws(() => saveWork(state, draft), /先采纳/);
  state.topics[0].status = "accepted";
  saveWork(state, draft);
  assert.throws(() => planPublication(state, work, accounts[2], fields));
  const row = planPublication(state, work, accounts[0], fields);
  changeRelease(state, row.id, "confirm");
  const revised = saveWork(state, { ...work, body: "第二版" });
  assert.equal(row.status, "review");
  assert.throws(() => validateRelease(state, row), /新版本/);
  planPublication(state, revised, accounts[0], fields, row);
  changeRelease(state, row.id, "confirm");
  accounts[0].identity = "changed";
  assert.throws(() => changeRelease(state, row.id, "handoff", { verified: true }), /标识/);
  accounts[0].identity = "first";
  accounts[0].active = false;
  assert.throws(() => changeRelease(state, row.id, "handoff", { verified: true }), /停用/);
});

test("a share grants only the chosen snapshot and revocation requires review, including offline edits", () => {
  const { state, work, accounts } = base();
  assert.throws(() => shareWork(state, "one", work.id, "one", { body: true }));
  shareWork(state, "one", work.id, "two", { body: true });
  const share = state.shares[0];
  assert.deepEqual(share.assetPaths, []);
  assert.deepEqual(share.sourcePaths, []);
  saveWork(state, { ...work, body: "用户修改" });
  assert.equal(share.body, "脚本");
  const copy = saveWork(state, { id: "rewrite", brandId: "two", title: "改写", body: "独立文案", sourcePaths: [], shareIds: [share.id] });
  assert.throws(() => shareWork(state, "two", copy.id, "one", { body: true }));
  const row = planPublication(state, copy, accounts[2], fields);
  changeRelease(state, row.id, "confirm");
  const offline = structuredClone(row);
  revokeShare(state, "one", share.id);
  assert.equal(row.status, "review");
  assert.equal(row.confirmedAt, "");
  assert.equal(copy.body, "独立文案");
  assert.equal(revoked(state, copy), true);
  assert.equal(permittedRefs({ state }, copy), false);
  assert.equal(permittedAfterReview({ state }, copy), true);
  assert.equal(permittedAfterReview({ state, plugin: {}, rootPath: "运营" }, { ...copy, sourcePaths: ["私密.md"] }), false);
  state.publications[0] = offline;
  assert.throws(() => changeRelease(state, row.id, "handoff", { verified: true }), /重新复核/);
  assert.throws(() => changeRelease(state, row.id, "confirm"), /复核/);
  changeRelease(state, row.id, "confirm", { reviewed: true });
  changeRelease(state, row.id, "handoff", { verified: true });
  assert.equal(offline.status, "unknown");
});

test("link registration rejects unsupported protocols and wrong account domains, strips private query data", () => {
  for (const link of ["javascript:void(0)", "https://bilibili.com.invalid/video/a", "http://www.bilibili.com/video/a",
    "https://user:pass@www.bilibili.com/video/a", "https://www.xiaohongshu.com/explore/a", "https://www.bilibili.com/"]) {
    assert.equal(publicUrl(link, "B站"), "");
  }
  assert.equal(publicUrl("https://b23.tv/ABC?x=secret#location", "B站"), "https://b23.tv/ABC");
  assert.equal(publicUrl("https://v.douyin.com/ABC/", "抖音"), "https://v.douyin.com/ABC/");
});

test("an attachment replaced at the same path cannot reuse the approved handoff", () => {
  const { state, work, accounts } = base();
  const row = planPublication(state, work, accounts[0], fields);
  changeRelease(state, row.id, "confirm", { mediaStamp: "old" });
  assert.throws(() => changeRelease(state, row.id, "handoff", { verified: true, mediaStamp: "new" }), /素材已变化/);
  assert.equal(row.attempts.length, 0);
  changeRelease(state, row.id, "confirm", { mediaStamp: "new" });
  changeRelease(state, row.id, "handoff", { verified: true, mediaStamp: "new" });
  assert.equal(row.status, "unknown");
});
