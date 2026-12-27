const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { saveWork, planPublication, changeRelease } = require("../src/helm-social-workflow.js");
const { periodFor, runReview, adopt } = require("../src/helm-social-ai.js");
const { planFacts, applyFacts } = require("../src/helm-social-import.js");
const { parseRevision, serialize } = require("../src/helm-social-model.js");

function loadCenter() {
  const load = Module._load;
  try {
    Module._load = function (request) {
      return request === "obsidian" ? { Notice: class {}, setIcon() {} } : load.apply(this, arguments);
    };
    return {
      ...require("../src/helm-social.js"), ...require("../src/helm-social-view.js"),
      ...require("../src/helm-social-publish.js")
    };
  } finally {
    Module._load = load;
  }
}

const { makeContext, SocialCenter, PAGES, mediaAvailable } = loadCenter();

function library() {
  const folders = new Map();
  const vault = {
    getAbstractFileByPath(path) { return folders.get(path); },
    async createFolder(path) { folders.set(path, { path, children: [] }); },
    async create(path, text) {
      assert.ok(!folders.has(path));
      const parent = folders.get(path.slice(0, path.lastIndexOf("/")));
      const file = { path, name: path.split("/").pop(), text, extension: "md", stat: { mtime: 1, size: text.length } };
      parent.children.push(file);
      folders.set(path, file);
      return file;
    },
    async read(file) { return file.text; },
    getFiles() { return [...folders.values()].filter(f => !f.children); }
  };
  return vault;
}

function machine(vault) {
  const local = new Map();
  const plugin = {
    settings: {},
    app: { vault, loadLocalStorage: key => local.get(key), saveLocalStorage: (key, value) => local.set(key, value) },
    persistSettings: async () => {}, getPrivacyExcludedFolders: () => []
  };
  const center = new SocialCenter(plugin);
  plugin.social = center;
  return center;
}

test("from one adopted topic through two devices to a local review and its next topic", async () => {
  assert.equal(PAGES.length, 7);
  const vault = library();
  const a = machine(vault), b = machine(vault);
  await a.checkDue();
  assert.equal(vault.getFiles().length, 0);
  assert.equal(a.summary(), null);
  await a.bind("社媒");
  const ctx = makeContext(a, { brandId: "brand", go() {} });
  await ctx.write(s => {
    s.brands.push({ id: "brand", name: "教室", goal: "新增关注" });
    for (const id of ["one", "two"]) {
      s.accounts.push({ id, name: id, platform: "小红书", brandId: "brand", goal: id === "one" ? "有效咨询" : "", active: true });
    }
    s.topics.push({ id: "lesson", title: "演示", brandId: "brand", status: "accepted" });
    const work = saveWork(s, { id: "video", brandId: "brand", topicId: "lesson", title: "课堂演示", body: "编辑内容", assetPaths: [] });
    for (const account of s.accounts) {
      planPublication(s, work, account, { title: "课堂演示", body: "为 " + account.name + " 改写", scheduledAt: ctx.today() + "T14:00" });
    }
  });
  assert.equal(a.summary().today, 2);
  await b.bind("社媒");
  const remote = makeContext(b, { brandId: "brand", accountId: "one" });
  assert.equal(remote.publications.length, 1);
  const first = remote.publications[0].id;
  await remote.write(s => {
    changeRelease(s, first, "confirm");
    changeRelease(s, first, "handoff", { verified: true });
    changeRelease(s, first, "published", { publishedAt: "2024-02-13T08:00:00Z", url: "https://www.xiaohongshu.com/explore/example" });
  });
  assert.equal(await ctx.isFresh(), false);
  assert.equal(a.plans(ctx.today()).length, 1);
  assert.equal(a.summary().review, 1);
  const period = periodFor("2024-02-15", "weekly", false);
  const facts = [{ accountId: "one", brandId: "brand", publicationId: first, metric: "有效咨询", day: "2024-02-14", mode: "total", value: 23 }];
  const plan = planFacts(ctx.state, facts);
  await ctx.write(s => applyFacts(s, plan, new Map(), "manual", ctx.id, "2024-02-15T08:00:00Z"));
  assert.equal(a.summary().review, 0);
  const report = await runReview(ctx, ctx.brand, period, { local: true });
  assert.equal(report.method, "local");
  assert.match(report.body, /有效咨询.*23/);
  assert.equal(report.ideas.length, 1);
  await adopt(ctx, report, 0);
  await b.refresh();
  assert.equal(remote.state.topics.filter(t => t.reportId === report.id).length, 1);
  assert.equal(remote.state.works.length, 1);
  assert.equal(remote.state.publications.find(p => p.accountId === "two").status, "scheduled");
  const platform = makeContext(a, { brandId: "brand", platform: "抖音" });
  assert.equal(platform.accounts.length, 0);
  assert.equal(platform.publications.length, 0);
  assert.ok(vault.getFiles().every(f => f.text.includes("helm_ai: false") && !/apiKey|access_token|user-data-dir/.test(f.text)));
  a.destroy();
  b.destroy();
});

test("shared attachments require a current grant to that brand and scope", async () => {
  const vault = library();
  await vault.createFolder("视频");
  await vault.create("视频/共享.mp4", "video");
  const state = {
    works: [{ id: "w", brandId: "one", assetPaths: ["视频/共享.mp4"] }],
    shares: [{ id: "s", workId: "w", brandId: "one", targetBrandId: "two", revoked: false, assetPaths: ["视频/共享.mp4"] }]
  };
  const ctx = { app: { vault }, plugin: { getPrivacyExcludedFolders: () => [] }, rootPath: "社媒", brandId: "two", state };
  assert.equal(mediaAvailable(ctx, "视频/共享.mp4"), false);
  assert.equal(mediaAvailable(ctx, "视频/共享.mp4", ["s"]), true);
  state.shares[0].revoked = true;
  assert.equal(mediaAvailable(ctx, "视频/共享.mp4", ["s"]), false);
  assert.equal(mediaAvailable({ ...ctx, brandId: "one" }, "视频/共享.mp4"), true);
});

test("revision previews cannot activate embedded content or internal links", () => {
  const value = { id: "t", brandId: "b", title: "[[目录/新稿]]", body: "预览\n~~~\n![[其他资料]]\n<img src='example'>" };
  const event = { id: "hs-example", schema: 1, at: "2026-01-01", changes: [{ key: "topics", id: "t", parents: [], value }] };
  const text = serialize(event);
  assert.doesNotMatch(text.split("\n")[5], /\[\[/);
  assert.match(text, /~~~~text\n预览/);
  assert.deepEqual(parseRevision(text, { name: "hs-example.md" }), event);
});

test("account reminders use the user's local date, once per device and never as login proof", () => {
  const center = machine(library());
  const seen = [];
  center.state.accounts.push({ id: "account", brandId: "brand", active: true });
  const ctx = { plugin: center.plugin, app: center.plugin.app, today: () => "2026-05-01", notice: msg => seen.push(msg) };
  ctx.app.saveLocalStorage("helm-social-check-v1:" + JSON.stringify(["brand", "account"]),
    { status: "checked", at: "2026-04-25T00:00:00Z", remindAt: "2026-05-02" });
  center.remind(ctx);
  assert.deepEqual(seen, []);
  ctx.today = () => "2026-05-02";
  center.remind(ctx);
  center.remind(ctx);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /1 个账号已到核对日期/);
  assert.doesNotMatch(seen[0], /已过期/);
  center.destroy();
});
