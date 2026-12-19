const test = require("node:test");
const assert = require("node:assert/strict");
const {
  todoDayKey, todoScan, todoFindLine, todoAddLine, todoToggleLine, todoRemoveLine,
  scanProjectTasks, makeTaskRef, resolveTaskRef, isTaskFileAllowed, writeProjectTask,
  todoFilePath, appendTodoItems, UNDATED, todoList, setTaskHidden
} = require("../src/helm-tasks.js");

const day = "2026-12-17";
const heading = "## " + day + "\n";

test("task parsing skips frontmatter, code, private blocks, math, comments and non-date sections", () => {
  const body = [
    "\uFEFF---", "example: |", "  - [ ] inside metadata", "---",
    "## 2026-12-17", "~~~helm-encrypted", "- [ ] secret", "~~~",
    "~~~md", "## 2026-12-15", "- [ ] example", "~~~",
    "$$", "- [ ] formula", "$$", "<!--", "- [ ] comment", "-->",
    " * [X] first ^part-one", "+ [ ] second", "## Other", "- [ ] project",
    "## 2026-02-30", "- [ ] invalid day"
  ].join("\r\n");
  const sections = todoScan(body);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].day, day);
  assert.deepEqual(sections[0].items.map((t) => t.text), ["first ^part-one", "second"]);
  assert.deepEqual(todoList(body, "Tasks.md").visible.map((t) => t.text),
    ["first ^part-one", "second", "project", "invalid day"]);
  assert.equal(sections[0].items[0].blockId, "part-one");
  assert.equal(sections[0].items[0].done, true);
  assert.equal(scanProjectTasks(body).length, 4);
  assert.deepEqual(todoScan("---\nhelm_private: true\n---\n" + heading + "- [ ] hidden"), []);
  assert.deepEqual(scanProjectTasks("---\nhelm_ai: false\n---\n- [ ] hidden"), []);
});

test("adding, toggling and removing leave the other bytes untouched", () => {
  const before = "\uFEFF---\r\ntags: [plan]\r\n---\r\n# List\r\n\r\n";
  const raw = before + "## 2026-12-17\r\n\t*  [ ]   first   \r\n+ [X] second\n";
  const added = todoAddLine(raw, day, "third\n step");
  assert.equal(added, raw.replace("\t*", "- [ ] third step\r\n\t*"));
  const [first, second] = todoScan(raw)[0].items;
  assert.equal(todoFindLine(added, day, first), first.line + 1);
  assert.equal(todoToggleLine(added, day, first), added.replace("*  [ ]", "*  [x]"));
  assert.equal(todoToggleLine(raw, day, second), raw.replace("[X]", "[ ]"));
  assert.equal(todoRemoveLine(added, day, first), added.replace("\t*  [ ]   first   \r\n", ""));
  assert.equal(todoAddLine(before, day, "one"), before + "## 2026-12-17\r\n- [ ] one\r\n\r\n");
  assert.equal(todoAddLine("## " + day, day, "one"), heading + "- [ ] one\n");
  assert.equal(todoAddLine("---\nstatus: unfinished", day, "one"), null);
  assert.equal(todoAddLine(heading + heading, day, "one"), null);
  assert.equal(todoAddLine("", "2026-02-30", "one"), null);
});

test("daily focus references do not store task text or depend on current line and status", () => {
  const original = heading + "- [ ] revise paper\n";
  const item = todoScan(original)[0].items[0];
  const ref = JSON.parse(JSON.stringify(makeTaskRef(day, item)));
  assert.ok(!JSON.stringify(ref).includes("revise paper"));
  const later = todoAddLine(original, "2026-12-18", item.text);
  const changed = todoToggleLine(later, day, item);
  assert.equal(changed, later.replace(original, original.replace("[ ]", "[x]")));
  assert.equal(resolveTaskRef(changed, ref).done, true);
  assert.equal(resolveTaskRef(changed, ref).day, day);
  assert.equal(todoToggleLine(changed, day, item), null);
  assert.equal(todoRemoveLine(later, "2026-12-18", item), null);
  assert.equal(resolveTaskRef(original.replace("revise", "review"), ref), null);
  assert.equal(resolveTaskRef(original, {}), null);
  assert.equal(makeTaskRef(day, null), null);
  assert.equal(todoDayKey(new Date(2026, 0, 1, 0, 1)), "2026-01-01");
});

test("creating a new date preserves loose tasks, their visibility and their original section", () => {
  const path = "Tasks.md";
  const prefix = "# 计划\r\n\r\n- [ ] 读论文";
  for (const raw of [prefix, prefix + "\r\n\r\n## 2024-12-01\r\n- [ ] 旧任务\r\n"]) {
    const item = todoList(raw, path).items[0];
    const ref = makeTaskRef(UNDATED, item);
    const next = todoAddLine(raw, day, "新任务");
    assert.ok(next.startsWith(prefix));
    assert.deepEqual(resolveTaskRef(next, ref), item);
    assert.deepEqual(todoList(next, path, [{ path, ref }]).hidden, [item]);
    assert.deepEqual(todoScan(next)[0].items.map((t) => t.text), ["新任务"]);
  }
  assert.equal(todoAddLine(prefix + "\n~~~js\n", day, "新任务"), null);
});

test("duplicates require unique block IDs even if an old line still matches", () => {
  const original = heading + "- [ ] duplicate\n";
  const item = todoScan(original)[0].items[0];
  for (const suffix of ["- [ ] duplicate", "- [x] duplicate", heading + "- [ ] duplicate"]) {
    const changed = original + suffix;
    assert.equal(todoFindLine(changed, day, item), -1);
    assert.equal(todoToggleLine(changed, day, item), null);
    assert.equal(todoRemoveLine(changed, day, item), null);
    assert.equal(resolveTaskRef(changed, makeTaskRef(day, item)), null);
  }
  const identified = heading + "- [ ] duplicate ^task-a\n- [ ] duplicate ^task-b";
  const target = todoScan(identified)[0].items[1];
  assert.equal(todoToggleLine(identified, day, target), identified.replace("[ ] duplicate ^task-b", "[x] duplicate ^task-b"));
  assert.equal(todoToggleLine(identified, day, { ...target, blockId: "task-a" }), null);
  assert.equal(todoToggleLine(identified + "\n- [ ] renamed ^task-b", day, target), null);
});

function fixture(path, text) {
  const file = { path, extension: "md" };
  const state = { text, file, cache: {}, leaves: [], writes: 0 };
  state.plugin = {
    settings: {},
    app: {
      workspace: { iterateAllLeaves: (visit) => state.leaves.forEach(visit) },
      metadataCache: { getFileCache: () => state.cache },
      vault: {
        getAbstractFileByPath: (p) => p === file.path ? file : null,
        process: async (target, change) => {
          assert.equal(target, file);
          state.before?.();
          const next = change(state.text);
          state.writes++;
          state.text = next;
        }
      }
    }
  };
  return state;
}

test("same title on different dates and undated lines have independent checks and visibility", async () => {
  const raw = "- [ ] 准备实验\n" + heading + "- [ ] 准备实验\n## 2024-05-09\n- [x] 准备实验\n";
  const path = "待办.md";
  const { plugin } = fixture(path, raw);
  plugin.app.vault.read = async () => raw;
  const state = { hiddenTasks: [] };
  plugin.deskStore = { change: (fn) => fn(state) };
  const [first, second, third] = todoList(raw, path).items;
  assert.equal(first.day, UNDATED);
  assert.equal(todoToggleLine(raw, UNDATED, first), raw.replace("[ ]", "[x]"));
  assert.equal(todoToggleLine(raw, day, first), null);
  assert.deepEqual(resolveTaskRef(raw, makeTaskRef(UNDATED, first)), first);
  await setTaskHidden(plugin, path, [first, third], true);
  const list = (body, file = path) => todoList(body, file, state.hiddenTasks);
  assert.deepEqual(list(raw).visible, [second]);
  assert.equal(list(raw, "Elsewhere.md").visible.length, 3);
  assert.equal(list("# List\n" + raw.replace("[x]", "[ ]")).hidden.length, 2);
  assert.deepEqual(list("---\nhelm_private: true\n---\n" + raw).items, []);
  await setTaskHidden(plugin, path, first, false);
  assert.deepEqual(list(raw).hidden, [third]);
  assert.doesNotMatch(JSON.stringify(state.hiddenTasks), /准备实验/);
});

test("ambiguous, stale, rebound and private selections cannot hide tasks", async () => {
  const path = "待办.md";
  const raw = heading + "- [x] 已交\n- [ ] 重复\n";
  const s = fixture(path, raw);
  const { plugin } = s;
  const state = { hiddenTasks: [] };
  plugin.deskStore = { change: (fn) => fn(state) };
  const items = todoList(raw, path).visible;
  const hide = () => setTaskHidden(plugin, path, items, true);
  plugin.app.vault.read = async () => s.text;
  s.text += "- [x] 重复\n";
  await assert.rejects(hide);
  assert.deepEqual(state.hiddenTasks, []);
  s.text = raw.replace("[x]", "[ ]");
  await assert.rejects(hide);
  s.text = raw;
  await hide();
  const copy = structuredClone(state.hiddenTasks);
  assert.equal(todoList(raw + "- [x] 重复\n", path, copy).visible.length, 2);
  plugin.app.vault.read = async () => {
    plugin.settings.todoFile = "Other.md";
    return raw;
  };
  await assert.rejects(setTaskHidden(plugin, path, items, false));
  plugin.settings.todoFile = path;
  s.cache.frontmatter = { helm_private: true };
  await assert.rejects(hide);
  assert.deepEqual(state.hiddenTasks, copy);
  assert.equal(s.writes, 0);
});

test("a unique block ID tracks edits, hiding a legacy project focus clears the pinned line", async () => {
  const path = "待办.md";
  const raw = heading + "- [ ] draft ^paper\n";
  const { plugin } = fixture(path, raw);
  const state = { hiddenTasks: [], focus: { path, ref: makeTaskRef("", scanProjectTasks(raw)[0]) } };
  plugin.deskStore = { change: (fn) => fn(state) };
  plugin.app.vault.read = async () => raw;
  await setTaskHidden(plugin, path, todoList(raw, path).items, true);
  assert.equal(state.focus, null);
  const updated = "- [x] renamed ^paper\n";
  assert.equal(todoList(updated, path, state.hiddenTasks).hidden.length, 1);
  assert.equal(todoList(raw + updated, path, state.hiddenTasks).visible.length, 2);
});

test("a project action toggles only the selected box and checks expected status", async () => {
  const raw = "---\nstatus: doing\n---\n# Plan\n* [ ] compare ^a-1\n";
  const s = fixture("Work/a.md", raw);
  const ref = makeTaskRef("", scanProjectTasks(raw)[0]);
  assert.equal(await writeProjectTask(s.plugin, s.file.path, ref), true);
  assert.equal(s.text, raw.replace("[ ]", "[x]"));
  assert.equal(await writeProjectTask(s.plugin, s.file.path, ref), false);
  assert.equal(await writeProjectTask(s.plugin, s.file.path, ref, true), true);
  assert.equal(s.text, raw);
  assert.equal(await writeProjectTask(s.plugin, s.file.path, { ...ref, path: "Other.md" }), false);
  assert.equal(await writeProjectTask(s.plugin, s.file.path, { ...ref, day }), false);
});

test("rejects stale targets, private paths and conflicting native or embedded editors", async () => {
  const raw = "- [ ] compare";
  const path = "Work/a.md";
  const ref = makeTaskRef("", scanProjectTasks(raw)[0]);
  for (const modify of [
    (s) => { s.file.path = "Elsewhere/a.md"; },
    (s) => { s.cache = null; },
    (s) => { s.cache = { frontmatter: { helm_private: true } }; },
    (s) => { s.plugin.settings.secureJournalFolder = "Work"; },
    (s) => { s.plugin.settings.sunPhotoFolder = "Work"; },
    (s) => { s.plugin.getPrivacyExcludedFolders = () => ["Work"]; },
    (s) => { s.text = raw + "\n" + raw; },
    (s) => { s.text = "- [ ] different"; },
    (s) => { s.leaves.push({ view: { file: s.file, editor: { getValue: () => "draft" } } }); },
    (s) => { s.leaves.push({ view: { embeddedMd: { filePath: path, pendingSave: {}, rawContent: raw } } }); }
  ]) {
    const s = fixture(path, raw);
    s.before = () => modify(s);
    assert.equal(await writeProjectTask(s.plugin, path, ref), false);
    assert.equal(s.writes, 0);
  }
  const s = fixture(path, raw);
  assert.equal(isTaskFileAllowed(s.plugin, { path: "../private.md" }), false);
  assert.equal(isTaskFileAllowed(s.plugin, { path: "Work/notes.helm-enc" }), false);
  s.plugin.app.vault.process = null;
  assert.equal(await writeProjectTask(s.plugin, path, ref), false);
});

test("batch append shares one guarded write and never replaces a concurrent creation", async () => {
  const s = fixture("待办.md", "# Existing");
  assert.equal(todoFilePath(s.plugin), s.file.path);
  const list = [{ text: "new" }, { text: "old", done: true }];
  assert.equal(await appendTodoItems(s.plugin, list), true);
  assert.equal(s.writes, 1);
  assert.match(s.text, /- \[ \] new\n- \[x\] old/);
  assert.equal(await appendTodoItems(s.plugin, [...list, { text: " " }]), false);
  assert.equal(s.writes, 1);
  s.plugin.settings.todoFile = "Inbox/tasks.md";
  s.plugin.app.vault.create = async () => { throw new Error("Already exists"); };
  assert.equal(await appendTodoItems(s.plugin, list), false);
  assert.equal(s.writes, 1);
});
