const test = require("node:test");
const assert = require("node:assert/strict");
const { restoreBindings, boundPath, choices, saveBinding, moveBindings, allowed } = require("../src/helm-folder-bindings.js");
const { appendTodoItems, todoFilePath } = require("../src/helm-tasks.js");
const { TrendService } = require("../src/helm-trends.js");

function fixture(saved = {}) {
  const root = { path: "", children: [] };
  const files = new Map([["", root]]);
  const writes = [];
  const requests = [];
  const disk = new Map();
  const put = (path, text) => {
    assert(!files.has(path));
    const parts = path.split("/");
    const name = parts.pop();
    const parent = files.get(parts.join("/")) || put(parts.join("/"));
    const entry = { path, name, ...(text === undefined ? { children: [] } : { text, extension: name.split(".").pop() }) };
    files.set(path, entry);
    parent.children.push(entry);
    return entry;
  };
  const vault = {
    configDir: "Config",
    getRoot: () => root,
    getAbstractFileByPath: (p) => files.get(p),
    createFolder: (p) => { writes.push(p); return put(p); },
    create: (p, text) => { writes.push(p); return put(p, text); },
    adapter: {
      exists: (p) => disk.has(p) || files.has(p),
      read: (p) => disk.get(p),
      write: (p, text) => disk.set(p, text)
    }
  };
  const plugin = {
    manifest: { id: "helm" },
    app: { vault, metadataCache: { getFileCache: (file) => file.meta || {} } },
    settings: { ...saved, folderBindings: restoreBindings(saved, vault) },
    persistSettings: async () => {},
    moduleFolder: (key) => boundPath(plugin, key),
    canvasFolderPath: () => boundPath(plugin, "canvas") || "",
    cardFolderPath: () => boundPath(plugin, "cards") || ""
  };
  const request = async ({ url }) => {
    requests.push(url);
    return { status: 200, text: '<article><h2><a href="/org/repo">repo</a></h2></article>' };
  };
  plugin.trends = new TrendService(plugin, request);
  return { plugin, vault, files, disk, writes, requests, put, request };
}

test("fresh vault names are suggestions, never implicit bindings or consent to network requests", async () => {
  const { plugin, vault, put, writes, requests } = fixture();
  put("MyPapers");
  put("团队/Research");
  put("工作");
  put("画布");
  put("00-Inbox/速记/2025-05.md", "personal");
  put("待办.md", "# personal");
  assert.deepEqual(restoreBindings({}, vault), {});
  assert.deepEqual(choices(plugin, "research").filter((p) => p.match).map((p) => p.path).sort(),
    ["MyPapers", "团队/Research"]);
  assert.equal(boundPath(plugin, "research"), null);
  assert.equal(todoFilePath(plugin), "");
  plugin.ensureModuleFolder = async () => null;
  assert.equal(await appendTodoItems(plugin, [{ text: "未提交" }]), false);
  await plugin.trends.load();
  await plugin.trends.checkUpdates();
  assert.deepEqual([writes, requests], [[], []]);
});

test("explicit folder choices persist per vault, use nested paths, survive moves and stop on a missing directory", async () => {
  const { plugin, vault, files, put, writes } = fixture();
  put("团队/旧项目");
  const other = fixture();
  await saveBinding(plugin, "research", { folder: "团队/旧项目", create: false });
  await saveBinding(plugin, "todo", { folder: "团队/计划/任务", create: true });
  assert.equal(other.plugin.moduleFolder("todo"), null);
  assert.deepEqual(writes, ["团队/计划", "团队/计划/任务"]);
  assert.equal(await appendTodoItems(plugin, [{ text: "整理海报" }]), true);
  assert.match(files.get("团队/计划/任务/待办.md").text, /整理海报/);
  assert.deepEqual(restoreBindings(plugin.settings, vault), { research: "团队/旧项目", todo: "团队/计划/任务" });
  put("新的名字/任务");
  moveBindings(plugin, "团队/计划", "新的名字");
  assert.equal(todoFilePath(plugin), "新的名字/任务/待办.md");
  assert.equal(plugin.moduleFolder("research"), "团队/旧项目");
  files.delete("新的名字/任务");
  assert.equal(await appendTodoItems(plugin, [{ text: "不回退" }]), false);
  assert.equal(writes.length, 3);
  await assert.rejects(saveBinding(plugin, "work", { folder: "团队", create: true }));
  assert.equal(plugin.moduleFolder("work"), null);
  plugin.persistSettings = async () => { throw Error("save failed"); };
  await assert.rejects(saveBinding(plugin, "research", { folder: "团队", create: false }));
  assert.equal(plugin.moduleFolder("research"), "团队/旧项目");
});

test("old explicit configuration and live legacy documents are retained, missing defaults stay unbound", () => {
  const { vault, put } = fixture();
  const saved = { modules: [], "helm-board": { helm: { boardFolder: "画布" } } };
  assert.deepEqual(restoreBindings(saved, vault), {});
  put("00-Inbox/速记/2026-11.md", "prior");
  put("00-Inbox/待办.md", "prior");
  put("画布/草图.helm", "{}");
  assert.deepEqual(restoreBindings(saved, vault), { todo: "00-Inbox", cards: "00-Inbox/速记", canvas: "画布" });
  assert.deepEqual(restoreBindings({ ...saved, folderBindings: {} }, vault), {});
  assert.deepEqual(restoreBindings({ todoFile: "原目录/自定义.md", "helm-notes": { folderPath: "原目录/灵感" } }, fixture().vault),
    { todo: "原目录", cards: "原目录/灵感" });
});

test("special directories, ambiguous names and excluded paths cannot be silently adopted", async () => {
  const { plugin, put, writes } = fixture({ secureJournalFolder: "日记/私密", sunPhotoFolder: "家/照片",
    privacy: { excludedFolders: ["保密"] }, hiddenModuleFolders: ["隐藏"] });
  for (const path of ["日记/私密", "家/照片", "保密", "隐藏", "Config/plugins", "工作/项目", "工作/画布"]) put(path);
  await saveBinding(plugin, "canvas", { folder: "工作/画布", create: false });
  assert.equal(allowed(plugin, "cards", "工作"), false);
  assert.equal(allowed(plugin, "journal", "家"), false);
  for (const path of ["日记/私密", "家/照片", "保密", "隐藏", "Config/plugins", "工作/画布/子目录",
    "", "/tmp/test", "x//y", "C:\\root", "../逃逸", "研究/．．/资料", "研究/.obsidian", "x/CON"]) {
    await assert.rejects(saveBinding(plugin, "research", { folder: path, create: true }), undefined, path);
  }
  put("工作/项目/待办.md", "private").meta = { frontmatter: { helm_private: true } };
  assert.equal(allowed(plugin, "todo", "工作/项目"), false);
  assert.deepEqual(writes, []);
});

test("a single source binds directly, never fetches unbound sources, and respects deleted or renamed directories", async () => {
  const { plugin, request, requests, files, put, writes } = fixture();
  const service = plugin.trends;
  put("资讯/开源");
  await saveBinding(plugin, "github", { folder: "资讯/开源", create: false, auto: true, summarize: false });
  await assert.rejects(saveBinding(plugin, "ai", { folder: "资讯/开源", create: false }));
  await service.checkUpdates();
  assert.equal(requests.length, 1);
  assert.match(requests[0], /github\.com/);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /^资讯\/开源\/\d{4}-\d\d-\d\d\.md$/);
  assert.equal(service.directory("low"), "");
  const original = service.state.github.path;
  put("资料/开源");
  await service.moveDirectory("资讯", "资料");
  assert.equal(service.state.github.path, original.replace("资讯", "资料"));
  const next = new TrendService(plugin, request);
  await next.load();
  assert.equal(next.directory("github"), "资料/开源");
  files.delete("资料/开源");
  await next.refresh(true);
  assert.equal(requests.length, 1);
  assert.equal(writes.length, 1);
  assert.ok(files.has(original));
});

test("old shared archives without a new low-altitude module never create or fetch it automatically", async () => {
  const { plugin, put, disk, requests, writes } = fixture();
  put("档案/GitHub Trending");
  const service = plugin.trends;
  disk.set(service.config, JSON.stringify({ version: 1, auto: true, folder: "档案" }));
  await service.load();
  assert.equal(service.directory("github"), "档案/GitHub Trending");
  assert.equal(service.directory("ai"), "");
  assert.equal(service.directory("low"), "");
  await service.checkUpdates();
  assert.equal(requests.length, 1);
  assert.equal(writes.length, 1);
});
