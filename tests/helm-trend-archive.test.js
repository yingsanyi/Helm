const test = require("node:test");
const assert = require("node:assert/strict");
const { archiveTrend, validTrendFolder } = require("../src/helm-trend-archive.js");
const { TrendService, trendSnapshot } = require("../src/helm-trends.js");

const folder = "资料/每日趋势";
const day = "2026-12-19";
const at = new Date(2026, 11, 19, 8, 12, 34).getTime();
const base = folder + "/GitHub Trending/" + day;
const first = { id: "org/sun", title: "Org/Sun", url: "https://github.com/Org/Sun", summary: "清晨的阳光", meta: "15 stars" };
const second = { id: "org/sky", title: "Org/Sky", url: "https://github.com/Org/Sky", summary: "风吹树叶", meta: "10 stars" };
const ai = {
  id: "2612.12345v2", title: "示例论文", url: "https://huggingface.co/papers/2612.12345v2",
  summary: "这是一篇论文。", meta: "#3 · 113 赞 · A. Author"
};
const event = {
  id: "event:techcrunch.com/2026/12/19/openai-launch/", title: "OpenAI 发布新模型",
  url: "https://techcrunch.com/2026/12/19/openai-launch/", summary: "公司发布新模型并说明可用范围。",
  meta: "#1 · 行业事件 · 多源 2 · 2026-12-19", kind: "event",
  sources: [
    { name: "TechCrunch", url: "https://techcrunch.com/2026/12/19/openai-launch/" },
    { name: "The Verge", url: "https://www.theverge.com/ai-artificial-intelligence/100/openai-launch" }
  ]
};

function setup() {
  const files = new Map([["", { children: [], path: "" }]]);
  const leaves = [];
  const writes = [];
  function put(path, text) {
    const dirs = path.split("/");
    const name = dirs.pop();
    const parentPath = dirs.join("/");
    const parent = files.get(parentPath) || put(parentPath);
    assert(!files.has(path));
    const entry = { path, name, ...(text == null ? { children: [] } : { text, extension: "md", cache: {} }) };
    files.set(path, entry);
    parent.children.push(entry);
    return entry;
  }
  const vault = {
    configDir: "Config",
    getAbstractFileByPath: (key) => files.get(key),
    createFolder: async (path) => put(path),
    create: async (path, text) => {
      writes.push(path);
      return put(path, text);
    },
    read: async (node) => node.text,
    async process(node, change) {
      vault.onProcess?.(node);
      const text = change(node.text);
      assert.notEqual(text, node.text, "do not generate an Obsidian modify event on a no-op");
      node.text = text;
      writes.push(node.path);
      return text;
    }
  };
  const plugin = {
    app: { vault, workspace: { iterateAllLeaves: (cb) => leaves.forEach(cb) }, metadataCache: { getFileCache: (node) => node.cache } },
    settings: {
      secureJournalFolder: "私密/日记", sunPhotoFolder: "相册", hiddenModuleFolders: ["隐藏"],
      privacy: { excludedFolders: ["个人"] }
    },
    isSecureJournalPath: (path) => path.startsWith("Locked"),
    getPrivacyExcludedFolders: () => ["NoIndex"]
  };
  const run = (items = [first, second], time = at) => archiveTrend(plugin, folder, "github", day, items, time);
  return { plugin, vault, files, writes, leaves, run, put };
}

function dailyService() {
  const { plugin, vault, files, writes, put } = setup();
  const disk = new Map();
  const requests = [];
  const source = { github: true, ai: true };
  plugin.manifest = { id: "helm", dir: "Config/plugins/helm" };
  const config = "Config/plugins/helm/trending.json";
  vault.adapter = {
    exists: async (p) => disk.has(p) || files.has(p),
    read: async (p) => disk.get(p),
    write: async (p, text) => {
      assert.equal(p, config);
      disk.set(p, text);
    }
  };
  const request = async (opts) => {
    const key = opts.url.startsWith("https://github.com/") ? "github" : "ai";
    requests.push(key);
    if (!source[key]) return { status: 503 };
    const text = key === "github" ? '<article><h2><a href="/Org/Sun">Sun</a></h2><p>Open</p></article>' :
      opts.url.includes("daily_papers") ? JSON.stringify([{ paper: ai }]) : "<rss><channel></channel></rss>";
    return { status: 200, text };
  };
  const service = new TrendService(plugin, request);
  return { service, plugin, disk, files, writes, config, requests, request, source, put };
}

test("daily check deduplicates concurrent refreshes, survives restart and never backfills unavailable dates", async () => {
  const { service, plugin, files, writes, requests, request, disk, config } = dailyService();
  await service.load();
  await service.refresh(false, at);
  assert.deepEqual(requests, []);
  await service.configure(folder, true, true);
  await Promise.all([service.refresh(false, at), service.refresh(false, at), service.refresh(true, at)]);
  assert.deepEqual(requests, ["github", ...Array(6).fill("ai")]);
  assert.equal(writes.length, 2);
  const old = files.get(service.state.github.path);
  old.text += "\n我的批注\n";
  const before = old.text;
  assert.equal(JSON.parse(disk.get(config)).ai.preview[0].title, ai.title);
  const next = new TrendService(plugin, request);
  await next.load();
  await next.refresh(false, at + 60000);
  assert.equal(requests.length, 7);
  await next.refresh(true, at + 120000);
  assert.equal(writes.length, 2);
  await next.refresh(false, new Date(2026, 11, 21, 2).getTime());
  assert.equal(writes.length, 4);
  assert.equal(next.state.github.day, "2026-12-21");
  assert(!writes.some((name) => name.includes("2026-12-20")));
  assert.equal(old.text, before);
});

test("one unavailable source preserves its previous preview and retries without re-requesting the successful source", async () => {
  const { service, files, requests, source, put } = dailyService();
  put(folder);
  await service.configure(folder, true, false);
  await service.refresh(false, at);
  const saved = service.state.ai;
  const tomorrow = new Date(2026, 11, 20, 9).getTime();
  source.ai = false;
  await service.refresh(false, tomorrow);
  assert.equal(service.state.ai, saved);
  assert.equal(service.state.github.day, "2026-12-20");
  assert.match(service.errors.ai, /503/);
  assert(!files.has(folder + "/AI Trending/2026-12-20.md"));
  await service.refresh(false, tomorrow + 60000);
  assert.equal(requests.length, 14);
  source.ai = true;
  await service.refresh(false, tomorrow + 3600000);
  assert.deepEqual(requests.slice(14), Array(6).fill("ai"));
  assert.equal(service.state.ai.day, "2026-12-20");
  assert.deepEqual(service.errors, {});
});

test("unexpected archive errors identify the affected report without exposing raw details", async () => {
  const { service, plugin } = dailyService();
  await service.configure(folder, true, true);
  plugin.app.vault.create = async () => { throw Error("private adapter detail"); };
  await service.refresh(true, at, "github");
  assert.match(service.errors.github, /GitHub 项目归档写入失败/);
  assert.doesNotMatch(service.errors.github, /private adapter detail/);
});

test("configuration write errors show a safe system code and the failing stage", async () => {
  const { service, plugin } = dailyService();
  await service.configure(folder, true, true);
  plugin.app.vault.adapter.write = async () => {
    throw Object.assign(Error("C:\\private\\vault\\plugin data"), { code: "EACCES" });
  };
  await service.refresh(true, at, "github");
  assert.match(service.errors.github, /GitHub 项目配置保存失败/);
  assert.match(service.errors.github, /EACCES/);
  assert.doesNotMatch(service.errors.github, /C:\\private|plugin data/);
});

test("automatic AI refresh checks for new same-day stories hourly while GitHub stays daily", async () => {
  const { service, requests } = dailyService();
  await service.configure(folder, true, true);
  await service.refresh(false, at);
  assert.equal(requests.length, 7);
  await service.refresh(false, at + 30 * 60 * 1000);
  assert.equal(requests.length, 7);
  await service.refresh(false, at + 60 * 60 * 1000);
  assert.deepEqual(requests.slice(7), Array(6).fill("ai"));
  await service.refresh(false, at + 90 * 60 * 1000);
  assert.equal(requests.length, 13);
});

test("manual refresh retries immediately after a failure without waiting for the hourly auto-retry window", async () => {
  const { service, source, requests } = dailyService();
  await service.configure(folder, true, true);
  source.github = false;
  await service.refresh(true, at, "github");
  assert.match(service.errors.github, /503/);
  assert.equal(requests.length, 1);
  source.github = true;
  await service.refresh(false, at + 60000, "github");
  assert.equal(requests.length, 1);
  const results = await service.refresh(true, at + 60000, "github");
  assert.equal(requests.length, 2);
  assert.ok(results.github);
  assert.equal(service.errors.github, undefined);
});

test("manual mode and changing the report folder preserve old notes, block unsafe paths and respect external settings", async () => {
  const { service, plugin, files, writes, requests, disk, config } = dailyService();
  await assert.rejects(service.configure("私密/日记/日报", true, true));
  await assert.rejects(service.configure(folder, true, false));
  await service.configure(folder, false, true);
  await service.refresh(false, at);
  assert.equal(requests.length, 0);
  await service.refresh(true, at);
  const old = service.state.github.path;
  await service.configure("Daily/新日报", false, true);
  assert.equal(service.state.github, undefined);
  assert(files.has(old));
  assert.equal(writes.length, 2);
  disk.set(config, "external data");
  await assert.rejects(service.configure(folder, false, false));
  assert.equal(disk.get(config), "external data");
  const inactive = new TrendService(plugin);
  await inactive.load();
  assert(inactive.configError);
  await assert.rejects(inactive.configure(folder, true, false));
  assert.equal(disk.get(config), "external data");
});

test("aviation reports are separate, incremental, allowlisted and safe with annotated or occupied note paths", async () => {
  const { plugin, files, writes, put, leaves } = setup();
  const path = folder + "/低空前沿/" + day;
  const personal = put(path + ".md", "本人手记");
  const policy = { title: "低空管理办法", channel: "policy", kind: "征求意见", source: "发改委",
    date: "2026-12-11", url: "https://zfxxgk.ndrc.gov.cn/web/iteminfo.jsp?id=100",
    headline: "低空管理办法公布草案", point: "草案 [[本地文件]] <img> [x](obsidian://open)" };
  const tech = { title: "A new study", channel: "technology", kind: "预印本", source: "arXiv",
    date: "2026-12-18", url: "https://arxiv.org/abs/2612.12345", headline: "无人机遥感研究", point: "小样本研究。" };
  const save = (...items) => archiveTrend(plugin, folder, "low", day, items, at);
  await assert.rejects(save({ ...policy, url: tech.url }, { ...tech, date: "2026-12-30" }));
  const first = await save(policy, policy, tech);
  assert.equal(first.added, 2);
  assert.equal(first.path, path + " (2).md");
  const report = files.get(first.path);
  assert.match(report.text, /helm_trending: true\nsource: low/);
  assert.match(report.text, /2026-12-11 · 发改委 · 征求意见/);
  assert.match(report.text, /技术进展/);
  assert.doesNotMatch(report.text, /<img|obsidian:|\[\[|排名/);
  report.text += "个人批注\n";
  const annotated = report.text;
  await save(tech, policy);
  assert.equal(writes.length, 1);
  assert.equal(report.text, annotated);
  const revised = { ...policy, point: "补充一条资料。" };
  leaves.push({ view: { embeddedMd: { filePath: first.path, pendingSave: true } } });
  await assert.rejects(save(revised));
  leaves.length = 0;
  assert.equal((await save(revised)).updated, 1);
  assert(report.text.endsWith(annotated.slice(annotated.indexOf("条目日期"))));
  assert.equal(personal.text, "本人手记");
});

test("aviation checks run on the shared scheduler, survive restart and leave the two original daily feeds untouched", async () => {
  const { service, plugin, disk, files, config, writes } = dailyService();
  const vault = plugin.app.vault;
  const cache = service.low.config;
  const oldWrite = vault.adapter.write;
  vault.adapter.write = (p, value) => p === cache ? disk.set(p, value) : oldWrite(p, value);
  await service.configure(folder, true, true);
  await service.refresh(false, at);
  const settings = disk.get(config);
  const requests = [];
  let offline = false;
  const request = (opts) => {
    requests.push(opts.url);
    if (offline) return { status: 503 };
    if (opts.url.startsWith("https://zfxxgk.ndrc.gov.cn/")) return { status: 200,
      text: '<tr><td>1</td><td><a href="iteminfo.jsp?id=10101">关于印发《低空统计办法》的通知</a></td><td>2026-12-12</td><td>10号</td></tr>' };
    if (opts.url.startsWith("https://rss.arxiv.org/")) return { status: 200, text: '<feed><entry><link href="https://arxiv.org/abs/2612.12345"/>' +
      '<title>Drone delivery</title><published>2026-12-18T00:00:00Z</published><arxiv:announce_type>new</arxiv:announce_type>' +
      '<summary>A field test of drone delivery.</summary></entry></feed>' };
    return { status: 503 };
  };
  service.requestUrl = request;
  await Promise.all([service.checkUpdates(at), service.checkUpdates(at)]);
  assert.equal(requests.length, 6);
  const initial = service.low.snapshot;
  assert.equal(initial.policy.length, 1);
  assert.equal(initial.technology.length, 1);
  assert.match(initial.technology[0].headline, /无人机物流/);
  assert.equal(disk.get(config), settings);
  assert.equal(writes.length, 3);
  assert.match(files.get(initial.path).text, /政策动态/);
  const next = new TrendService(plugin, request);
  await next.load();
  assert.deepEqual(next.low.snapshot, initial);
  await next.checkUpdates(at + 60000);
  assert.equal(requests.length, 6);
  offline = true;
  await next.checkUpdates(at + 3600000);
  assert.equal(requests.length, 18);
  assert.ok(next.low.error);
  assert.deepEqual(next.low.snapshot, initial);
  assert.equal(writes.length, 3);
  await next.configure("Daily/改址", false, true);
  assert.equal(next.low.snapshot, null);
  await next.checkUpdates(at + 7 * 3600000);
  assert.equal(requests.length, 18);
  disk.set(cache, "unknown format");
  await next.low.refresh(true);
  assert.equal(requests.length, 18);
  assert.equal(disk.get(cache), "unknown format");
  assert.ok(files.has(initial.path));
});

test("archives real ranks in two families, creates missing folders, coalesces duplicate IDs and parallel runs", async () => {
  const { run, plugin, files, writes } = setup();
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) => run([first, first, second], at + i)));
  assert.deepEqual(results[0], { path: base + ".md", added: 2, updated: 0 });
  assert.ok(results.slice(1).every((r) => !r.added && !r.updated));
  assert.deepEqual(writes, [base + ".md"]);
  const text = files.get(base + ".md").text;
  assert.match(text, /^---\nhelm_trending: true\nsource: github\ndate: 2026-12-19\n---/);
  assert.match(text, /08:12:34/);
  assert.match(text, /1 \| \[Org\/Sun\]\(https:\/\/github.com\/Org\/Sun\)/);
  assert.match(text, /我的手记/);
  const paper = await archiveTrend(plugin, folder, "ai", day, [ai], at);
  assert.equal(paper.path, folder + "/AI Trending/" + day + ".md");
  assert.match(files.get(paper.path).text, /3 \| \[示例论文\]\(https:\/\/huggingface.co\/papers\/2612\.12345v2\) \| 113 赞/);
  await archiveTrend(plugin, folder, "github", "2026-12-20", [first], at + 86400000);
  assert.equal(files.get(base + ".md").text, text);
});

test("AI archive separates industry events from papers and retains corroborating source links", async () => {
  const { plugin, files } = setup();
  const result = await archiveTrend(plugin, folder, "ai", day, [event, ai], at);
  const text = files.get(result.path).text;
  assert.equal(result.added, 2);
  assert(text.includes("| 行业事件 | 1 | [OpenAI 发布新模型](https://techcrunch.com/2026/12/19/openai-launch/)"));
  assert(text.includes("| 论文精选 | 3 | [示例论文](https://huggingface.co/papers/2612.12345v2) | 113 赞"));
  assert(text.includes("**关联报道**"));
  assert(text.includes("[The Verge](https://www.theverge.com/ai-artificial-intelligence/100/openai-launch)"));
  assert.equal(text.match(/\[TechCrunch\]\(https:\/\/techcrunch\.com\/2026\/12\/19\/openai-launch\/\)/g), null);
});

test("offline AI snapshot overview recognizes an event URL as AI news", () => {
  const snapshot = trendSnapshot(day, at, folder + "/AI Trending/" + day + ".md", [event, ai], null);
  assert.equal(snapshot.overview.lead, "今日收录 1 条 AI 行业事件，另选 1 篇论文。");
});

test("reranking updates the summary only, records compact deltas and retains prior versions and handwritten text", async () => {
  const { run, files, writes } = setup();
  const { path } = await run();
  const file = files.get(path);
  const manual = "\r\n保留  两个空格\r\n\r\n## 我的 [[想法]]\n";
  file.text = file.text.replace("风吹树叶", "风吹树叶\n我写的批注") + manual;
  const changed = { ...first, meta: "18 stars" };
  assert.deepEqual(await run([second, changed], at + 60000), { path, added: 0, updated: 2 });
  assert.equal(file.text.match(/清晨的阳光/g).length, 1);
  assert.equal(file.text.match(/## 榜单/g).length, 1);
  assert.match(file.text, /15 stars/);
  assert.match(file.text, /18 stars/);
  assert.match(file.text, /第 2 → 1 名/);
  assert.match(file.text, /我写的批注/);
  assert(file.text.endsWith(manual));
  const updated = { ...changed, summary: "这是新版本" };
  assert.equal((await run([updated], at + 120000)).updated, 1);
  assert.match(file.text, /这是新版本/);
  assert.match(file.text, /风吹树叶/);
  assert(file.text.endsWith(manual));
  const stable = file.text;
  await run([updated], at + 240000);
  assert.equal(file.text, stable);
  assert.equal(writes.length, 3);
});

test("a Chinese brief augments an existing report without changing a byte of the ranking, raw history or user notes", async () => {
  const { run, plugin, files, writes } = setup();
  const { path } = await run();
  const file = files.get(path);
  file.text += "个人批注\n\n- [[手写笔记]]\n";
  const before = file.text;
  const marker = before.indexOf("<!-- helm-trend:v1 ");
  const lead = "两种记录方式都保留了原始资料。";
  const point = "先把图像在本地分类，再记录相同和不同之处。";
  const brief = {
    source: "github", lead,
    items: [{ id: first.id, headline: "归纳观察记录", point }, { id: second.id, headline: "检查证据", point: "用已有记录复核。"}],
    insights: [{ text: "两者都能整理资料，区别在于何时归类。", ids: [first.id, second.id] }]
  };
  const sync = () => archiveTrend(plugin, folder, "github", day, [first, second], at, brief);
  await sync();
  const updated = file.text;
  assert(updated.startsWith(before.slice(0, marker)));
  assert(updated.endsWith(before.slice(marker)));
  assert(updated.includes(lead) && updated.includes(point));
  assert(updated.indexOf("## 今日要点") < updated.indexOf("## 榜单"));
  await sync();
  assert.equal(file.text, updated);
  assert.equal(writes.length, 2);
  brief.lead = "这是另一条中文观察。";
  await sync();
  assert.equal(file.text.match(/## 今日要点/g).length, 1);
  assert(file.text.includes(brief.lead));
  const manual = file.text.replace(point, point + " 我的补充。");
  file.text = manual;
  brief.lead = "意外的覆盖请求";
  await sync();
  assert.equal(file.text, manual);
});

test("untrusted text from a summary can only link to validated public sources", async () => {
  const { plugin, files } = setup();
  const hostile = "不可信内容 ![[内嵌]] <script> [文字](obsidian://run) \n# 标题";
  const brief = { source: "github", lead: hostile,
    items: [{ id: first.id, headline: hostile, point: hostile }],
    insights: [{ ids: [first.id, second.id, "missing"], text: hostile }]
  };
  const { path } = await archiveTrend(plugin, folder, "github", day, [first, second], at, brief);
  const text = files.get(path).text;
  assert.doesNotMatch(text, /!\[\[|<script>|obsidian:|\n# 标题/);
  assert.match(text, /https:\/\/github\.com\/Org\/Sun/);
});

test("retains scientific punctuation, repository identifiers and the source rank without a duplicate statistics prefix", async () => {
  const { run, files } = setup();
  const row = {
    id: "org/sample_project", title: "Org/sample_project", url: "https://github.com/Org/sample_project",
    summary: "Results: C++ improves f(x) = x + 1 by 20%.", meta: "#7 · 今日 +1,242 ★ · C++"
  };
  const { path } = await run([row]);
  const text = files.get(path).text;
  assert(text.includes("| 7 | [Org/sample_project](https://github.com/Org/sample_project) | 今日 +1,242 ★ · C++ |"));
  assert(text.includes(row.summary));
  assert(!text.includes("#7"));
});

test("edited rankings are preserved verbatim, including annotations, BOM and mixed line endings", async () => {
  const { run, files } = setup();
  const { path } = await run([first]);
  const file = files.get(path);
  file.text = "\uFEFF" + file.text.replace("15 stars", "我的补充").replace(/\n/g, "\r\n") + "备注\r\n";
  const annotated = file.text.slice(file.text.indexOf("<!-- helm-trend:table"));
  await run([first, second], at + 1000);
  assert(file.text.startsWith("\uFEFF---\r\n"));
  assert(file.text.endsWith(annotated));
  assert.equal(file.text.match(/清晨的阳光/g).length, 1);
});

test("never overwrites personal files, private files or other dates, even when the original collision disappears", async () => {
  const { run, files, put } = setup();
  const personal = put(base + ".md", "私人文稿");
  const privateFile = put(base + " (2).md", "私密笔记");
  privateFile.cache.frontmatter = { helm_private: true };
  const result = await run();
  assert.equal(result.path, base + " (3).md");
  assert.equal(personal.text, "私人文稿");
  assert.equal(privateFile.text, "私密笔记");
  files.delete(base + ".md");
  assert.equal((await run([second])).path, result.path);
});

test("rejects malformed or untrusted inputs before directory creation, and neutralizes hostile markup", async () => {
  const { run, files, plugin } = setup();
  for (const path of ["", "/", "  ", "/folder", "foo//bar", "foo/..", ".obsidian", "A/.hidden", "dir\\\\x",
    "node_modules/a", "buiLd", "Config", "folder%2f..", "C:/temp", "A/foo.", "NoIndex/X", "个人/B", "私密/日记/X",
    "相册", "隐藏", "画布", "00-Inbox/速记", "Locked", "Helm 照片墙"]) {
    assert.equal(validTrendFolder(plugin, path), false, path);
  }
  assert.equal(validTrendFolder(plugin, folder), true);
  const invalid = ["http://github.com/org/sun", "https://github.com/org/sun?bad", "https://github.com.evil/org/sun",
    "https://github.com/org/sun/extra", "https://github.com/org/sun)\n![x](bad)", "https://github.com/org/..", "obsidian://open"];
  for (const url of invalid) await assert.rejects(run([{ ...first, url }]));
  await assert.rejects(run([{ ...first, id: "somebody/else" }]));
  await assert.rejects(run([]));
  await assert.rejects(archiveTrend(plugin, folder, "ai", day, [first], at));
  await assert.rejects(archiveTrend(plugin, folder, "github", "2026-02-29", [first], at));
  assert.equal(files.size, 1);
  const unsafe = "]]\n![[pasted.png]]\n#tag <img src=x> %%" + "```run" + " [run](obsidian://run) | {{exec}} <%" + "`a`" + "\u202E";
  const { path } = await run([{ ...first, title: unsafe, meta: unsafe, summary: unsafe }]);
  const text = files.get(path).text;
  assert.doesNotMatch(text, /!\[|\[\[|<img|#tag|%%|`|obsidian:|\{\{|\u202E/);
  assert.equal(text.match(/\]\(https:\/\/github.com\/org\/sun\)/gi).length, 2);
});

test("refuses stale disk text, moved folders, changed permissions and unsaved editor buffers", async () => {
  for (const reason of ["changed", "private", "moved", "native", "embedded"]) {
    const { run, files, plugin, vault, leaves, writes } = setup();
    const { path } = await run([first]);
    const file = files.get(path);
    if (reason === "changed") vault.onProcess = (f) => { f.text += "外部添加"; };
    if (reason === "private") vault.onProcess = () => { plugin.settings.secureJournalFolder = folder; };
    if (reason === "moved") vault.onProcess = (f) => { f.path = "Elsewhere/moved.md"; };
    if (reason === "native") leaves.push({ view: { file, editor: { getValue: () => "未保存的内容" } } });
    if (reason === "embedded") leaves.push({ view: { embeddedMd: { filePath: path, pendingSave: { content: "草稿" } } } });
    await assert.rejects(run([second]), undefined, reason);
    assert.equal(writes.length, 1);
    if (reason === "changed") assert(file.text.endsWith("外部添加"));
    assert.doesNotMatch(file.text, /风吹树叶/);
  }
});
