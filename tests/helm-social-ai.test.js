const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
if (!globalThis.crypto) globalThis.crypto = require("node:crypto").webcrypto;
const { periodFor, runDue, runReview, generateDraft, adopt, storeSettings, renderAI,
  saveMemo, setIgnored } = require("../src/helm-social-ai.js");
const { candidateNotes, cleanSourceText, isAllowedSource, permittedRefs, permittedAfterReview } = require("../src/helm-social-sources.js");

function example(t, reply) {
  const local = new Map();
  const calls = [];
  const profile = { id: "profile", model: "model", apiKey: "fixture-only", baseUrl: "https://test.invalid" };
  const ai = { enabled: true, profiles: [profile], activeId: profile.id };
  const board = {
    activeProfile() { return profile; },
    createProvider() {
      return { async complete(history, options) {
        const body = JSON.parse(history[0].content);
        calls.push({ history, options, body });
        if (reply) return reply(body);
        if (body.published) return { text: JSON.stringify({ ideas: [
          { title: "补充实例", reason: "从基础案例切入", ids: [body.published[0]?.id || "N1"] },
          { title: "虚假来源", reason: "随意生成", ids: ["P88"] }
        ] }) };
        return { text: "演示脚本\n先展示项目再讲解思路。" };
      } };
    }
  };
  const before = Module._load;
  Module._load = function (request) {
    if (request === "../vendor/helm-board-core.js") return board;
    return before.apply(this, arguments);
  };
  t.after(() => {
    Module._load = before;
  });
  let serial = 0;
  const files = new Map();
  function file(path, text, frontmatter = {}) {
    const doc = { path, extension: "md", stat: { mtime: 1 }, text, index: frontmatter ? { frontmatter } : null };
    files.set(path, doc);
    return doc;
  }
  const vault = {
    getAbstractFileByPath(path) { return files.get(path); },
    getMarkdownFiles() { return [...files.values()].filter((f) => f.extension === "md"); },
    async read(doc) { return doc.text; }
  };
  const app = { vault, metadataCache: { getFileCache: (f) => f.index },
    saveLocalStorage: (key, value) => local.set(key, value), loadLocalStorage: (key) => local.get(key) };
  const plugin = { app, childPlugins: { "helm-board": { settings: { ai, conversations: ["old-chat"] } } },
    getPrivacyExcludedFolders: () => ["Private"] };
  const brand = { id: "b", name: "教育机构", goal: "有效咨询", audience: "零基础", tone: "亲切",
    ai: { cadence: "weekly", folders: [{ path: "Sources", mode: "auto" }, { path: "Sources/Manual", mode: "manual" }] } };
  const account = { id: "a", brandId: "b", platform: "小红书", name: "科普号", identity: "phone-private", active: true, goal: "涨粉" };
  const work = { id: "w", brandId: "b", title: "课程", body: "draft-private", sourcePaths: [], assetPaths: ["media-private.mp4"] };
  const pub = { id: "p", brandId: "b", workId: "w", accountId: "a", platform: "小红书", status: "published", publishedAt: "2026-02-25T08:30:00Z",
    title: "已发版本", body: "演示案例", url: "link-private", externalId: "platform-private" };
  const state = { brands: [brand, { id: "other", name: "个人" }], works: [work], topics: [], accounts: [account], shares: [],
    publications: [pub], reports: [], metrics: [] };
  const ctx = { plugin, app, state, brandId: "b", rootPath: "运营", notice() {}, go() {}, id: (prefix) => prefix + (++serial),
    get brand() { return this.state.brands.find((b) => b.id === this.brandId); },
    today: () => "2026-03-02", isFresh: async () => true, confirm: async () => true, async write(f) {
      const clone = structuredClone(this.state);
      f(clone);
      this.state = clone;
    } };
  return { ctx, state, brand, account, work, pub, profile, calls, file, ai, local };
}

const week = periodFor("2026-03-02", "weekly");
test("completed review cycles handle year and leap-month boundaries", () => {
  assert.equal(week.from, "2026-02-23");
  assert.equal(week.to, "2026-03-01");
  assert.equal(periodFor("2024-03-28", "monthly").to, "2024-02-29");
  assert.equal(periodFor("2025-01-01", "daily").from, "2024-12-31");
  assert.equal(periodFor("2026-01-04", "weekly", false).from, "2025-12-29");
});

test("automatic selection obeys folder boundaries, subfolder rules, brand ownership, indexing and privacy", (t) => {
  const { ctx, state, brand, file } = example(t);
  file("Sources/A.md", "permitted");
  file("Sources/Manual/B.md", "manual");
  file("Sources/Denied.md", "secret", { helm_ai: false });
  file("Sources/Unindexed.md", "secret", null);
  file("Sources/Hidden.md", "secret", { helm_private: true });
  file("Sources/Other.md", "secret");
  file("Sources/.cache/note.md", "secret");
  file("SourcesPlus/A.md", "not included");
  file("Private/a.md", "secret");
  file("运营/records/p.md", "secret");
  state.works.push({ id: "other", brandId: "other", sourcePaths: ["Sources/Other.md"] });
  assert.deepEqual(candidateNotes(ctx, brand, "auto").map((f) => f.path), ["Sources/A.md"]);
  assert.deepEqual(candidateNotes(ctx, brand, "manual").map((f) => f.path), ["Sources/Manual/B.md"]);
  for (const path of ["Private/a.md", "运营/records/p.md", "Sources/../A.md"]) {
    assert.equal(isAllowedSource(ctx.plugin, path, ctx.rootPath), false);
  }
});

test("automatic planning only sends public snapshots, approved excerpts, and normalized metrics to a fresh conversation", async (t) => {
  const { ctx, state, file, calls } = example(t);
  file("Sources/A.md", "---\nname: secret-yaml\n---\n公开内容 [[secret-link]] ![[secret-embed]]\n~~~helm-encrypted\nsecret-data\n~~~\n/secret-path/file\nZ:\\secret-drive\n[secret-title](secret-link.md)");
  file("Sources/Manual/B.md", "secret-manual");
  file("Sources/Invisible.md", "secret-invisible", { helm_private: true });
  state.publications.push({ ...state.publications[0], id: "private", status: "review", title: "secret-review" });
  state.metrics.push({ id: "m1", brandId: "b", accountId: "a", publicationId: "p", metric: "新增关注", day: week.from, mode: "total", value: 18 });
  const report = await runReview(ctx, ctx.brand, week);
  assert.equal(report.method, "model");
  assert.equal(report.ideas.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].history.length, 1);
  assert.equal(calls[0].options.cache, false);
  assert.equal(calls[0].body.published[0].total["新增关注"], 18);
  assert.match(JSON.stringify(calls), /演示案例/);
  assert.match(JSON.stringify(calls), /公开内容/);
  assert.doesNotMatch(JSON.stringify(calls), /secret-|private|Sources|fixture-only|old-chat|platform-private|\.md/);
  assert.equal(ctx.state.topics.length, 0);
  await adopt(ctx, report, 0);
  assert.equal(ctx.state.topics[0].status, "accepted");
  await assert.rejects(adopt(ctx, report, 0), /采纳/);
});

test("confirmed drafts include only explicit notes, never expanded folders or attachments", async (t) => {
  const { ctx, state, file, work, account, calls } = example(t);
  file("Sources/A.md", "unpicked");
  file("Sources/Manual/B.md", "手选素材");
  work.sourcePaths.push("Sources/Manual/B.md");
  ctx.confirm = async () => false;
  assert.equal(await generateDraft(ctx, work, account), "");
  ctx.confirm = async () => true;
  work.topicId = "topic";
  state.topics.push({ id: "topic", brandId: "b", status: "candidate" });
  await assert.rejects(generateDraft(ctx, work, account), /采纳/);
  state.topics[0].status = "accepted";
  assert.match(await generateDraft(ctx, work, account), /演示脚本/);
  assert.equal(calls.length, 1);
  assert.match(JSON.stringify(calls), /手选素材/);
  assert.match(JSON.stringify(calls), /draft-private/);
  assert.doesNotMatch(JSON.stringify(calls), /phone-private|media-private|Sources|old-chat|unpicked/);
});

test("revoke and metadata changes block stored suggestions and in-flight selection", async (t) => {
  const { ctx, state, work, account, file, calls } = example(t);
  state.works.push({ id: "shared", brandId: "other", sourcePaths: [], title: "原始", body: "secret-owner" });
  state.shares.push({ id: "s", targetBrandId: "b", brandId: "other", revoked: false, workId: "shared", body: "shared" });
  work.shareIds = ["s"];
  const report = await runReview(ctx, ctx.brand, week);
  assert.deepEqual(report.shareIds, ["s"]);
  assert.doesNotMatch(JSON.stringify(calls), /secret-owner/);
  ctx.state.shares[0].revoked = true;
  assert.equal(permittedRefs(ctx, report), false);
  await assert.rejects(adopt(ctx, report, 0), /变化/);
  await assert.rejects(generateDraft(ctx, work, account));
  await runReview(ctx, ctx.brand, week);
  assert.equal(calls.length, 1);
  const source = file("Sources/f.md", "public");
  ctx.isFresh = async () => {
    source.index = null;
    return true;
  };
  await assert.rejects(generateDraft(ctx, { ...work, id: "new", shareIds: [], sourcePaths: [source.path] }, account), /变化/);
  assert.equal(calls.length, 1);
});

test("empty data, genuine zeros and incompatible metric modes stay distinct in local reports", async (t) => {
  const { ctx, state, calls, ai } = example(t);
  ai.enabled = false;
  const row = { brandId: "b", accountId: "a", publicationId: "p", day: week.to, mode: "total" };
  state.metrics.push({ ...row, id: "m1", metric: "新增关注", value: 33 },
    { ...row, id: "m2", metric: "新增关注", value: 0, mode: "daily" });
  const report = await runReview(ctx, ctx.brand, week);
  assert.match(report.body, /期间合计）0/);
  assert.doesNotMatch(report.body, /33/);
  ctx.state.metrics = [];
  const missing = await runReview(ctx, ctx.brand, week);
  assert.match(missing.body, /缺少可比/);
  assert.equal(missing.ideas.length, 0);
  assert.equal(calls.length, 0);
});

test("automatic planning requires an explicit local grant, matching device and unchanged provider", async (t) => {
  const { ctx, brand, calls, local, profile } = example(t);
  await runDue(ctx);
  assert.equal(calls.length, 0);
  const master = "device-primary";
  local.set("helm-social-device", master);
  const next = { ...brand.ai, enabled: true, master };
  await storeSettings(ctx, brand, next);
  ctx.brandId = "";
  profile.baseUrl = "https://new.invalid";
  await runDue(ctx);
  assert.equal(calls.length, 0);
  profile.baseUrl = "https://test.invalid";
  local.set("helm-social-device", "second-device");
  await runDue(ctx);
  assert.equal(calls.length, 0);
  local.set("helm-social-device", master);
  await Promise.all([runDue(ctx), runDue(ctx)]);
  await runDue(ctx);
  assert.equal(calls.length, 1);
  assert.equal(ctx.state.reports.length, 1);
  assert.doesNotMatch(JSON.stringify([...local, ctx.state]), /fixture-only|test.invalid/);
});

test("model failure keeps local statistics and private upstream errors never escape", async (t) => {
  const { ctx, work, calls } = example(t, () => { throw new Error("response-private"); });
  assert.equal((await runReview(ctx, ctx.brand, week)).method, "failed");
  await assert.rejects(generateDraft(ctx, work), (err) => !err.message.includes("response-private"));
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(ctx.state), /response-private/);
});

test("source text without reliable boundaries fails closed", () => {
  assert.equal(cleanSourceText("---\nsecret\nbody"), "");
  assert.equal(cleanSourceText("---\nhelm_private: true\n---\nsecret"), "");
  assert.equal(cleanSourceText("---\nhelm_ai: false\n---\nsecret"), "");
  assert.equal(cleanSourceText(">\x60\x60\x60helm-encrypted\nsecret"), "");
  assert.equal(cleanSourceText("safe\n%%private%%\n[[secret]]").trim(), "safe");
});

test("synced scheduling settings alone never grant permission on this device", async (t) => {
  const { ctx, brand, local, calls, file } = example(t);
  const master = "device-primary";
  local.set("helm-social-device", master);
  brand.ai = { ...brand.ai, enabled: true, master };
  file("Sources/A.md", "approved");
  await runDue(ctx);
  assert.equal(calls.length, 0);
  ctx.confirm = async () => false;
  assert.equal(await storeSettings(ctx, brand, brand.ai), false);
  await runDue(ctx);
  assert.equal(calls.length, 0);
  ctx.confirm = async () => true;
  await storeSettings(ctx, brand, brand.ai);
  ctx.brand.ai.folders.push({ path: "Extra", mode: "auto" });
  await runDue(ctx);
  assert.equal(calls.length, 0);
  ctx.brand.ai.folders.pop();
  ctx.plugin.getPrivacyExcludedFolders = () => [];
  await runDue(ctx);
  assert.equal(calls.length, 0);
  ctx.plugin.getPrivacyExcludedFolders = () => ["Private"];
  ctx.isFresh = async () => {
    local.delete("helm-social-consent-b");
    return true;
  };
  await runDue(ctx);
  assert.equal(calls.length, 0);
  assert.equal(ctx.state.reports.length, 0);
});

test("manual material is used only for a confirmed review, and skipped next time", async (t) => {
  const { ctx, file, calls } = example(t);
  const source = file("Sources/Manual/sample.md", "临时笔记");
  ctx.confirm = async () => false;
  await runReview(ctx, ctx.brand, week, { manualPaths: [source.path] });
  assert.equal(calls.length, 0);
  ctx.confirm = async () => true;
  await runReview(ctx, ctx.brand, week, { manualPaths: [source.path] });
  await runReview(ctx, ctx.brand, week);
  assert.deepEqual(calls.map((c) => c.body.notes.map((n) => n.text)), [["临时笔记"], []]);
});

test("a changed state or newly excluded source during a request discards the result", async (t) => {
  const { ctx, work, calls } = example(t, () => {
    ctx.state = structuredClone(ctx.state);
    return { text: "不得覆盖手改稿" };
  });
  await assert.rejects(generateDraft(ctx, work), /变化/);
  await assert.rejects(runReview(ctx, ctx.brand, week), /变化/);
  assert.equal(calls.length, 2);
  assert.equal(ctx.state.reports.length, 0);
  assert.equal(ctx.state.works[0].body, "draft-private");
});

test("the review panel displays suggested topics separately from approved work", async (t) => {
  const { ctx, calls } = example(t);
  const labels = [];
  const buttons = [];
  ctx.el = (parent, tag, cls, text) => {
    if (text) labels.push(text);
    return {};
  };
  ctx.btn = (parent, text, run) => {
    buttons.push({ text, run });
    return {};
  };
  renderAI(ctx, {});
  assert.equal(calls.length, 0);
  assert.ok(labels.some((v) => v.includes("自动复盘已关闭")));
  await runReview(ctx, ctx.brand, week);
  renderAI(ctx, {});
  assert.equal(ctx.state.topics.length, 0);
  assert.ok(labels.includes("补充实例"));
  await buttons.find((btn) => btn.text === "采纳为选题").run();
  assert.equal(ctx.state.topics.length, 1);
  assert.equal(ctx.state.works.length, 1);
  assert.equal(calls.length, 1);
});

test("a single card only checks its monthly origin, never expanding into other cards", async (t) => {
  const { ctx, file, work, account, calls } = example(t);
  const monthly = file("Sources/Cards/2026-03.md", "已选片段\n其他卡片严禁外发");
  ctx.plugin.isCardPath = (path) => path.startsWith("Sources/Cards/");
  work.body = "已选片段";
  work.originPaths = [monthly.path];
  let reads = 0;
  ctx.app.vault.read = () => { reads++; return monthly.text; };
  await generateDraft(ctx, work, account);
  const report = await runReview(ctx, ctx.brand, week);
  assert.deepEqual(report.originPaths, [monthly.path]);
  await adopt(ctx, report, 0);
  assert.deepEqual(ctx.state.topics[0].originPaths, [monthly.path]);
  assert.equal(reads, 0);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(calls), /Cards|严禁外发/);
  monthly.index = null;
  assert.equal(permittedRefs(ctx, report), false);
  await assert.rejects(generateDraft(ctx, work, account), /来源/);
  assert.equal(calls.length, 2);
});

test("manual release review tolerates explicit revocation only, never private local material", (t) => {
  const { ctx, work, state, file } = example(t);
  const note = file("Sources/A.md", "手选脚本");
  work.sourcePaths = [note.path];
  work.shareIds = ["s"];
  state.shares.push({ id: "s", brandId: "other", targetBrandId: "b", revoked: true });
  assert.equal(permittedRefs(ctx, work), false);
  assert.equal(permittedAfterReview(ctx, work), true);
  note.index.frontmatter.helm_private = true;
  assert.equal(permittedAfterReview(ctx, work), false);
  work.sourcePaths = [];
  work.shareIds.push("missing");
  assert.equal(permittedAfterReview(ctx, work), false);
});

test("manual annotations survive automatic failure and regeneration and never enter a request or draft", async (t) => {
  const { ctx, calls, local, brand } = example(t, (body) => {
    if (calls.length === 2) throw new Error("timeout");
    if (!body.published) return { text: "已生成新脚本" };
    return { text: JSON.stringify({ ideas: [{ title: "案例", reason: "参考示例", ids: ["P1"] }] }) };
  });
  const master = "device-primary";
  local.set("helm-social-device", master);
  await storeSettings(ctx, brand, { ...brand.ai, enabled: true, master });
  const now = periodFor(week.to, "weekly", false);
  assert.equal(now.from, week.from);
  assert.equal(now.to, week.to);
  assert.notEqual(now.key, week.key);
  const old = await runReview(ctx, ctx.brand, now);
  assert.equal(old.partial, true);
  await saveMemo(ctx, old, "个人手记不可发送");
  await runDue(ctx);
  const failed = ctx.state.reports[1];
  assert.equal(failed.method, "failed");
  assert.equal(failed.automatic, true);
  assert.equal(failed.partial, false);
  await saveMemo(ctx, failed, "手动核对备注");
  const retry = await runReview(ctx, ctx.brand, week);
  assert.equal(retry.method, "model");
  assert.equal(retry.automatic, false);
  assert.equal(ctx.state.reports.length, 3);
  assert.equal(ctx.state.reports[0].memo, "个人手记不可发送");
  assert.equal(ctx.state.reports[0].body, old.body);
  assert.equal(ctx.state.reports[1].memo, "手动核对备注");
  assert.equal(retry.memo, undefined);
  await adopt(ctx, ctx.state.reports[0], 0);
  await generateDraft(ctx, { ...ctx.state.works[0], topicId: ctx.state.topics[0].id });
  assert.doesNotMatch(JSON.stringify([ctx.state.topics, calls]), /个人手记不可发送|手动核对备注/);
  assert.equal(calls.length, 4);
});

test("memo saves detect concurrent edits and reject cross-brand access without changing the stored report", async (t) => {
  const { ctx } = example(t);
  const report = await runReview(ctx, ctx.brand, week);
  await saveMemo(ctx, report, "保留\n手改段落");
  await assert.rejects(saveMemo(ctx, report, "过时写入"), /其他窗口/);
  ctx.brandId = "other";
  await assert.rejects(saveMemo(ctx, ctx.state.reports[0], "错品牌"), /变化/);
  assert.equal(ctx.state.reports[0].memo, "保留\n手改段落");
});

test("ignored suggestions are recoverable and cannot be adopted while ignored or hidden after adoption", async (t) => {
  const { ctx } = example(t);
  const report = await runReview(ctx, ctx.brand, week);
  await setIgnored(ctx, report, 0, true);
  const ignored = ctx.state.reports[0];
  assert.equal(ignored.ideas[0].ignored, true);
  await assert.rejects(adopt(ctx, ignored, 0), /恢复/);
  assert.equal(ctx.state.topics.length, 0);
  await saveMemo(ctx, ignored, "笔记");
  await setIgnored(ctx, ignored, 0, false);
  const restored = ctx.state.reports[0];
  assert.equal(restored.memo, "笔记");
  assert.equal(restored.ideas[0].ignored, false);
  await adopt(ctx, restored, 0);
  await assert.rejects(setIgnored(ctx, restored, 0, true), /采纳/);
  assert.equal(ctx.state.topics.length, 1);
});

function accountFact(day, value, metric = "粉丝数", mode = "total", other = {}) {
  return {
    accountId: "a", brandId: "b", metric, day, mode, value, batchId: "raw-batch-name",
    source: "import", memo: "private-cell", row: "private-row", path: "internal/files", ...other
  };
}

test("account-only reports use anonymous aggregate evidence and real net change even without works", async (t) => {
  const { ctx, state, calls, account } = example(t, () => ({ text: JSON.stringify({ ideas: [
    { ids: ["A1"], title: "常见问题回访", reason: "先收集读者对同一主题的困惑" },
    { ids: ["A2"], title: "无关账号", reason: "不得显示" },
    { ids: ["P1"], title: "虚构作品", reason: "不得显示" }
  ] }) }));
  state.publications = [];
  state.works = [];
  account.id = "actual-account-id";
  state.accounts.push({ ...account, id: "paused", active: false }, { ...account, id: "else", brandId: "other" });
  state.accountMetrics = [
    accountFact("2026-02-28", 204, "粉丝数", "total", { accountId: account.id }),
    accountFact(week.to, 199, "粉丝数", "total", { accountId: account.id }),
    accountFact(week.to, 0, "新增关注", "daily", { accountId: account.id }),
    accountFact(week.to, 850, "粉丝数", "total", { accountId: "paused" }),
    accountFact(week.to, 900, "粉丝数", "total", { accountId: "else", brandId: "other" })
  ];
  ctx.confirm = async (_, message) => {
    assert.match(message, /1 个账号的匿名汇总指标/);
    return true;
  };
  const report = await runReview(ctx, ctx.brand, periodFor(ctx.today(), "daily"));
  assert.equal(calls.length, 1);
  assert.equal(report.method, "model");
  assert.equal(report.ideas.length, 1);
  assert.deepEqual(report.ideas[0].ids, ["A1"]);
  assert.equal(report.accountRefs.A1, account.id);
  assert.match(report.body, /粉丝数 199/);
  assert.match(report.body, /净增粉丝 -5/);
  assert.match(report.body, /目标 新增关注 0/);
  assert.match(report.body, /暂无可比的作品数据/);
  assert.deepEqual(calls[0].body.accounts, [{
    id: "A1", goal: "新增关注", total: { 粉丝数: 199 }, daily: { 新增关注: 0 },
    days: { 粉丝数: week.to, 新增关注: week.to }, followerChange: -5
  }]);
  assert.deepEqual(calls[0].body.published, []);
  assert.doesNotMatch(JSON.stringify(calls), /actual-account-id|科普号|小红书|internal\/files|raw-batch|private|教育机构|900|850/);
  const buttons = new Map(), navigation = [];
  ctx.el = () => ({});
  ctx.btn = (_, label, run) => { buttons.set(label, run); return {}; };
  ctx.go = (...args) => navigation.push(args);
  renderAI(ctx, {});
  buttons.get("A1 · 科普号")();
  assert.deepEqual(navigation, [["metrics", account.id]]);
});

test("account, publication and notebook evidence remain distinct when making a recommendation", async (t) => {
  const { state, ctx, file, calls } = example(t, () => ({ text: JSON.stringify({
    ideas: [{ title: "进阶答疑", reason: "结合已发布内容和读者需求", ids: ["P1", "A1", "N1"] }]
  }) }));
  file("Sources/note.md", "一份参考文案");
  state.accountMetrics = [accountFact(week.to, 20, "新增关注", "daily")];
  state.metrics = [{ ...accountFact(week.to, 11, "新增关注", "daily"), publicationId: "p" }];
  const report = await runReview(ctx, ctx.brand, week);
  assert.deepEqual(report.ideas[0].ids, ["P1", "A1", "N1"]);
  assert.equal(calls[0].body.accounts[0].daily.新增关注, 20);
  assert.equal(calls[0].body.published[0].daily.新增关注, 11);
  assert.equal(calls[0].body.published[0].account, "A1");
  assert.doesNotMatch(report.body, /31/);
  assert.match(report.body, /仅有一条记录，暂无可比数据/);
  assert.doesNotMatch(JSON.stringify(calls), /科普号|phone-private|raw-batch-name|private-cell|Sources\/|internal\/files/);
  await adopt(ctx, report, 0);
  assert.deepEqual(ctx.state.topics[0].sourcePaths, ["Sources/note.md"]);
});

test("account-only local statistics distinguish missing baselines from actual reported net growth", async (t) => {
  const { ctx, state, calls } = example(t);
  state.publications = [];
  state.accountMetrics = [accountFact(week.to, 62)];
  const first = await runReview(ctx, ctx.brand, week, { local: true });
  assert.match(first.body, /缺少连续的粉丝数快照/);
  assert.match(first.body, /暂无可比数据/);
  assert.equal(first.ideas.length, 0);
  ctx.state.accountMetrics.push(accountFact(week.to, -2, "净增粉丝", "daily"));
  const second = await runReview(ctx, ctx.brand, week, { local: true });
  assert.match(second.body, /净增粉丝 -2/);
  assert.doesNotMatch(second.body, /净增粉丝 0/);
  assert.equal(calls.length, 0);
});

test("pre-upgrade consent cannot silently send account metrics, and newly enabled accounts require fresh consent", async (t) => {
  const { ctx, state, brand, account, profile, local, calls } = example(t);
  const master = "device-primary";
  local.set("helm-social-device", master);
  brand.ai = { ...brand.ai, enabled: true, master };
  state.accountMetrics = [accountFact(week.to, 35)];
  const oldScope = JSON.stringify([ctx.rootPath, brand.id, brand.ai,
    JSON.stringify([profile.id, profile.protocol, profile.baseUrl, profile.model]), ["Private"]]);
  const digest = require("node:crypto").createHash("sha256").update(oldScope).digest("hex");
  local.set("helm-social-consent-b", digest);
  await runDue(ctx);
  assert.equal(calls.length, 0);
  assert.equal(ctx.state.reports.length, 0);
  ctx.confirm = async (_, message) => {
    assert.match(message, /启用账号的匿名汇总指标/);
    return true;
  };
  await storeSettings(ctx, brand, brand.ai);
  ctx.state.accounts.push({ ...account, id: "additional" });
  await runDue(ctx);
  assert.equal(calls.length, 0);
  await storeSettings(ctx, ctx.brand, ctx.brand.ai);
  await runDue(ctx);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.accounts[0].total.粉丝数, 35);
});
