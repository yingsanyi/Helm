const test = require("node:test");
const assert = require("node:assert/strict");
const { BATCH_SIZE, moduleCounts, modulePreview, moduleCard, moduleDetail } = require("../src/helm-module-counts.js");

function shelf() {
  const root = { path: "", children: [] };
  const files = [];
  const nodes = new Map([["", root]]);
  function folder(path) {
    if (nodes.has(path)) return nodes.get(path);
    const parts = path.split("/");
    const node = { path, name: parts.pop(), children: [] };
    nodes.set(path, node);
    folder(parts.join("/")).children.push(node);
    return node;
  }
  function add(path, meta = {}) {
    const parts = path.split("/");
    const name = parts.pop();
    const file = { path, name, basename: name.replace(/\.md$/, ""), extension: name.split(".").pop(), meta };
    nodes.set(path, file);
    folder(parts.join("/")).children.push(file);
    files.push(file);
    return file;
  }
  const app = {
    vault: {
      getRoot: () => root,
      getAbstractFileByPath: (path) => nodes.get(path),
      read: () => assert.fail("must not read file contents"),
      cachedRead: () => assert.fail("must not read file contents")
    },
    metadataCache: { getFileCache: (file) => file.meta }
  };
  const settings = {
    secureJournalFolder: "Daily/Journal", sunPhotoFolder: "Album", privacy: { excludedFolders: ["Ignored"] }
  };
  const view = {
    app, plugin: { app, settings }, vaultFiles: () => files,
    moduleForFolder: (path) => path === "Work" ? { name: "工作" } : null,
    isModuleFolderIgnored: (path) => ["Work/Hidden", "00-Inbox/速记", "画布", "node_modules"].includes(path)
  };
  return { add, folder, files, view };
}

test("top-level shelf counts include old and nested notes, group root notes separately and deduplicate by path", () => {
  const { add, folder, files, view } = shelf();
  const old = add("Work/项目/周报.md");
  old.stat = { mtime: 1 };
  files.push(old);
  add("Work/周报.md");
  add("Work/项目/旧资料/归档.md");
  add("Daily/趋势日报/GitHub Trending/2026-12-19.md", { frontmatter: { helm_trending: true } });
  add("未归档.md");
  folder("Empty");
  const data = moduleCounts(view);
  assert.equal(data.notes.size, 5);
  assert.deepEqual(data.rows.map((row) => [row.path, row.label, row.notes.size]), [
    ["Work", "工作", 3], ["Daily", "Daily", 1], ["", "收集箱", 1], ["Empty", "Empty", 0]
  ]);
  const preview = modulePreview(data);
  assert.match(preview, /共 5 篇/);
  assert.match(preview, /width:100\.000%/);
  assert.match(preview, /width:33\.333%/);
  assert.match(preview, /width:0\.000%/);
  assert.doesNotMatch(preview, /周报|未归档|\.md/);
  const work = moduleDetail(data, JSON.stringify(["Work"]));
  assert.match(work, /工作 · 3 篇/);
  assert.match(work, /Work\/项目\/旧资料\/归档\.md/);
  assert.equal((work.match(/data-action="open"/g) || []).length, 3);
  assert.doesNotMatch(work, /未归档|2026-12-19/);
  assert.match(work, /data-action="moduleReset"/);
  const root = moduleDetail(data, JSON.stringify([""]));
  assert.match(root, /收集箱 · 1 篇/);
  assert.match(root, /未归档/);
  assert.doesNotMatch(root, /周报/);
});

test("hidden folders, private notes, attachments, encrypted files and unindexed notes never enter counts", () => {
  const { add, view } = shelf();
  for (const path of ["Album/Photo.md", "Daily/Journal/Entry.md", "Ignored/秘密.md", ".obsidian/Config.md",
    "Work/Hidden/Nested/secret.md", "Work/slides.pptx", "画布/board.md", "00-Inbox/速记/month.md",
    "node_modules/Tool.md", "Work/safe.helm-workspace", "Work/locked.helm-enc", "Work/locked.helm-file-enc"]) add(path);
  add("未索引.md", null);
  add("Work/私密.md", { frontmatter: { helm_private: true } });
  add("Work/排除.md", { frontmatter: { helm_ai: false } });
  const live = add("Work/说明.md");
  const data = moduleCounts(view);
  assert.deepEqual([...data.notes.keys()], [live.path]);
  assert.doesNotMatch(moduleDetail(data), /秘密|画布|Album|Journal|Ignored|Hidden|未索引|私密|排除|收集箱 · 1 篇/);
  live.meta.frontmatter = { helm_private: true };
  const updated = moduleCounts(view);
  assert.equal(updated.notes.size, 0);
  assert.doesNotMatch(modulePreview(updated), /NaN|Infinity/);
  assert.doesNotMatch(moduleDetail(updated), /说明/);
});

test("compact chart and paper limits do not truncate the detail view or allow injected markup", () => {
  const { add, view } = shelf();
  for (let i = 0; i < BATCH_SIZE + 2; i++) add('A"&<x>/条目 ' + i + ".md");
  for (let i = 0; i < 5; i++) add("B" + i + "/笔记.md");
  const data = moduleCounts(view);
  const barCount = (html) => (html.match(/class="moduleBar"/g) || []).length;
  assert.equal(barCount(modulePreview(data)), 4);
  for (const [size, expected] of [["S", 3], ["M", 4], ["L", 5]]) {
    const parts = moduleCard(data, size);
    assert.equal(parts.length, 3);
    assert.equal(barCount(parts[1]), expected);
    assert.match(parts[2], /data-action="moduleDetail"/);
  }
  const all = moduleDetail(data);
  assert.equal(barCount(all), 6);
  assert.match(all, /A&quot;&amp;&lt;x&gt;/);
  assert.doesNotMatch(all, /<x>/);
  assert.equal(all.match(/class="moduleNote"/g).length, BATCH_SIZE);
  assert.match(all, /data-action="moduleMore"/);
  const expanded = moduleDetail(data, "", 2 * BATCH_SIZE);
  assert.equal(expanded.match(/class="moduleNote"/g).length, data.notes.size);
  assert.doesNotMatch(expanded, /moduleMore/);
  const missing = moduleDetail(data, JSON.stringify(["Removed"]));
  assert.match(missing, /目录已变更/);
  assert.doesNotMatch(missing, /class="moduleNote"/);
});
