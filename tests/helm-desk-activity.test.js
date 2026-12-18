const test = require("node:test");
const assert = require("node:assert/strict");
const { activityMap, activityPreview, activityDetail } = require("../src/helm-desk-activity.js");

const at = (offset, hour, minute = 0) => new Date(2027, 0, 2 + offset, hour, minute).getTime();
const now = at(0, 17, 30);

function fixture() {
  const root = { path: "", children: [] };
  const nodes = new Map([["", root]]);
  const files = [];
  function add(path, mtime, meta = {}) {
    const parts = path.split("/");
    const name = parts.pop();
    let parent = root;
    for (const part of parts) {
      const key = parent.path ? parent.path + "/" + part : part;
      if (!nodes.has(key)) {
        const dir = { name: part, path: key, children: [] };
        nodes.set(key, dir);
        parent.children.push(dir);
      }
      parent = nodes.get(key);
    }
    const file = { name, path, extension: name.split(".").pop(), basename: name.slice(0, -3), stat: { mtime }, meta };
    parent.children.push(file);
    nodes.set(path, file);
    files.push(file);
    return file;
  }
  const app = {
    vault: {
      getRoot: () => root, getAbstractFileByPath: (path) => nodes.get(path),
      read: () => assert.fail("must not read note contents"),
      cachedRead: () => assert.fail("must not read note contents")
    },
    metadataCache: { getFileCache: (file) => file.meta }
  };
  const settings = { secureJournalFolder: "Daily/Journal", sunPhotoFolder: "Album", privacy: { excludedFolders: ["Ignored"] } };
  const view = {
    app, plugin: { app, settings },
    vaultFiles: () => files,
    isModuleFolderIgnored: (path) => path === "Hidden" || path === "Work/Internal",
    moduleForFolder: (path) => path === "Work" ? { name: "工作" } : null
  };
  return { add, view };
}

test("seven local days cross year boundaries and count a note only once in each scope", () => {
  const { add, view } = fixture();
  const a = add("Work/项目/记录.md", at(-2, 4));
  add("Work/记录.md", at(-2, 7));
  add("Inbox.md", at(-6, 0));
  add("Before.md", at(-7, 23, 59));
  add("Future.md", now + 1);
  const state = {
    events: [
      { path: a.path, at: at(-2, 11), type: "阅读" },
      { path: a.path, at: at(0, 17), type: "笔记" },
      { path: "Missing.md", at: now },
      { text: "私人记录", at: now }
    ],
    recent: [{ path: a.path, at: at(0, 17) }]
  };
  const model = activityMap(view, state, "week", now);
  assert.equal(model.axis[0].key, "2026-12-27");
  assert.equal(model.axis[6].key, "2027-01-02");
  assert.equal(model.notes.size, 3);
  assert.equal(model.rows[0].label, "工作");
  assert.equal(model.rows[0].notes.size, 2);
  assert.deepEqual(model.rows[0].cells.map((cell) => cell.size), [0, 0, 0, 0, 2, 0, 1]);
  assert.equal(model.rows[1].label, "根目录");
  const selected = activityDetail(model, JSON.stringify(["Work", "2026-12-31"]));
  assert.match(selected, /工作 · 12月31日/);
  assert.match(selected, /Work\/项目\/记录\.md/);
  assert.doesNotMatch(selected, /Inbox\.md|Before\.md|Future\.md|私人记录/);
});

test("today uses local four-hour slots, excludes future events and preserves per-note deduplication", () => {
  const { add, view } = fixture();
  const a = add("Work/A.md", at(0, 3, 59));
  add("Work/B.md", at(0, 4));
  add("Work/C.md", at(-1, 23, 59));
  const events = [at(0, 0), at(0, 4), at(0, 5), now, now + 1, at(0, 22)].map((ts) => ({ at: ts, path: a.path }));
  const model = activityMap(view, { events }, "today", now);
  assert.equal(model.notes.size, 2);
  assert.deepEqual(model.rows[0].cells.map((cell) => cell.size), [1, 2, 0, 0, 1, 0]);
  assert.equal(model.axis[4].current, true);
  assert.equal(model.axis[5].future, true);
  assert.equal(model.notes.get(a.path).at, now);
  assert.match(activityPreview(model), /inkCell future/);
  const selected = activityDetail(model, JSON.stringify(["Work", "2027-01-02T04"]));
  assert.match(selected, /04:00–08:00 · 2 篇/);
});

test("the shelf never exposes protected, hidden, unindexed or removed notes through activity records", () => {
  const { add, view } = fixture();
  const paths = [
    "Daily/Journal/private.md", "Album/photo.md", "Ignored/test.md", "Hidden/Sub/note.md",
    "Work/Internal/note.md", ".config/details.md", "Work/asset.pdf"
  ];
  const files = paths.map((path) => add(path, now));
  files.push(add("Daily/no-cache.md", now, null), add("Daily/secret.md", now, { frontmatter: { helm_private: true } }),
    add("Work/restricted.md", now, { frontmatter: { helm_ai: false } }),
    add("Daily/自动日报.md", now, { frontmatter: { helm_trending: true } }));
  const events = files.map((file) => ({ path: file.path, at: now }));
  const model = activityMap(view, { events }, "week", now);
  assert.equal(model.notes.size, 0);
  assert.deepEqual(model.rows.map((row) => row.path).sort(), ["Daily", "Work"]);
  assert.doesNotMatch(activityDetail(model), /Journal|secret|no-cache|Ignored|Album|Hidden|Internal|restricted|\.pdf/);
});

test("preview caps shelf rows, keeps the total, escapes file labels and pages large lists", () => {
  const { add, view } = fixture();
  assert.match(activityPreview(activityMap(view, {}, "week", now)), /暂无可见笔记/);
  for (let i = 0; i < 5; i++) add("D" + i + "/例子.md", now);
  for (let i = 0; i < 55; i++) add('A&B/<img onerror="x">' + i + ".md", now);
  const model = activityMap(view, {}, "week", now);
  const preview = activityPreview(model);
  assert.equal(preview.match(/class="inkRow"/g).length, 4);
  assert.match(preview, /<b>60<\/b>/);
  assert.match(preview, /A&amp;B/);
  assert.doesNotMatch(preview, /<img|onerror/);
  const first = activityDetail(model);
  assert.equal(first.match(/class="inkNote"/g).length, 50);
  assert.doesNotMatch(first, /<img/);
  assert.match(first, /&lt;img onerror=&quot;x&quot;/);
  assert.match(first, /inkMore/);
  const all = activityDetail(model, "", 100);
  assert.equal(all.match(/class="inkNote"/g).length, 60);
  assert.doesNotMatch(all, /inkMore/);
});
