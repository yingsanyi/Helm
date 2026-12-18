const test = require("node:test");
const assert = require("node:assert/strict");
const { BATCH_SIZE, moduleCounts, modulePreview, moduleCard, moduleDetail } = require("../src/helm-module-counts.js");
const { summitY, renderLandscape } = require("../src/helm-module-landscape.js");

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
  assert.match(preview, /data-counts="3,1,1"/);
  assert.match(preview, /查看全部 4 项/);
  assert.doesNotMatch(preview, /周报|未归档|\.md/);
  const work = moduleDetail(data, JSON.stringify(["Work"]));
  assert.match(work, /width:100\.000%/);
  assert.match(work, /width:33\.333%/);
  assert.match(work, /width:0\.000%/);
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
  assert.equal(barCount(modulePreview(data)), 3);
  for (const [size, expected] of [["S", 3], ["M", 4], ["L", 5]]) {
    const parts = moduleCard(data, size);
    assert.equal(parts.length, 3);
    assert.equal(barCount(parts[1]), expected);
    assert.match(parts[1], /A&quot;&amp;&lt;x&gt;/);
    assert.doesNotMatch(parts[1], /<x>|\.md|moduleTrack/);
    assert.match(parts[1], /<canvas class="moduleWash"[^>]+aria-hidden="true"/);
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

test("mountain tops use a common zero and linear heights including empty and tied groups", () => {
  const base = summitY(0, 0);
  assert.equal(summitY(0, 42), base);
  assert.equal(summitY(1, 1), summitY(140, 140));
  assert.equal(base - summitY(7, 14), (base - summitY(14, 14)) / 2);
  const { add, folder, view } = shelf();
  folder("无记录");
  const blank = moduleCard(moduleCounts(view), "M")[1];
  assert.match(blank, /data-counts="0"/);
  assert.doesNotMatch(blank, /Infinity|NaN/);
  add("A/first.md");
  add("A/second.md");
  add("B/third.md");
  add("C/fourth.md");
  const html = moduleCard(moduleCounts(view), "M")[1];
  assert.match(html, /data-counts="2,1,1,0"/);
  assert.deepEqual([...html.matchAll(/--summit:([\d.]+)%/g)].map((hit) => +hit[1]),
    [2, 1, 1, 0].map((count) => summitY(count, 2)));
  assert.match(html, /aria-label="无记录 · 0 篇"/);
  assert.match(html, /aria-label="A · 2 篇"/);
  assert.equal((html.match(/data-action="moduleDetail"/g) || []).length, 4);
});

test("the canvas paints only when needed and is repeatable across resize and palette changes", () => {
  let paints = 0;
  const noop = () => {};
  const ctx = new Proxy({
    createLinearGradient() { return { addColorStop: noop }; },
    createRadialGradient() { return { addColorStop: noop }; }
  }, { get: (target, key) => target[key] ?? noop });
  let ink = "#123a32";
  const win = { devicePixelRatio: 2, getComputedStyle: () => ({ getPropertyValue: () => ink }) };
  const canvas = {
    clientWidth: 0, clientHeight: 160, ownerDocument: { defaultView: win },
    dataset: { counts: "9,7,1,0" }, getContext: () => { paints++; return ctx; }
  };
  renderLandscape(canvas);
  assert.equal(paints, 0);
  canvas.clientWidth = 260;
  renderLandscape(canvas);
  renderLandscape(canvas);
  assert.equal(paints, 1);
  assert.equal(canvas.width, 520);
  ink = "#803c20";
  renderLandscape(canvas);
  canvas.clientHeight = 170;
  renderLandscape(canvas);
  canvas.dataset.counts = "0";
  renderLandscape(canvas);
  assert.equal(paints, 4);
  assert.equal(canvas.height, 340);
});
