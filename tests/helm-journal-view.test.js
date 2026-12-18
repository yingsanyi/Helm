const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { createJournalEditor } = require("../src/helm-journal-editor.js");
const { buildNewDiaryTemplate, parseDiaryFrontmatter } = require("../src/helm-journal-data.js");

class TestMenu {
  items = [];
  addItem(build) {
    const item = {
      setTitle(title) { this.title = title; return this; },
      setIcon(icon) { this.icon = icon; return this; },
      onClick(fn) { this.action = fn; return this; }
    };
    build(item);
    this.items.push(item);
  }
  addSeparator() { this.items.push(null); }
  onHide(callback) { this.dismiss = callback; }
  hide() { this.dismiss(); }
  showAtPosition(position, doc) { this.position = position; this.doc = doc; }
  showAtMouseEvent(event) { this.event = event; }
}

function withHostStub(run) {
  const load = Module._load;
  Module._load = function (name) {
    if (name === "obsidian") return { Menu: TestMenu, Modal: class {} };
    if (name.startsWith("@codemirror/")) return null;
    return load.apply(this, arguments);
  };
  try {
    return run();
  } finally {
    Module._load = load;
  }
}

const { SecureFolderModuleView } = withHostStub(() => require("../src/secure-folder-module-view.js"));
const template = buildNewDiaryTemplate("2026-12-17");
const { body } = parseDiaryFrontmatter(template);

function textarea(options) {
  const previous = global.document;
  global.document = { createElement: () => new EventTarget() };
  try {
    return withHostStub(() => createJournalEditor({
      parent: { appendChild() {} },
      value: body,
      startAfterTitle: true,
      ...options
    }));
  } finally {
    if (previous === undefined) delete global.document;
    else global.document = previous;
  }
}

test("diary editor starts below the heading and only publishes committed Chinese input", async () => {
  const updates = [];
  let escapes = 0;
  const editor = textarea({ onChange: (s) => updates.push(s), onEscape: () => escapes++ });
  const input = editor.el;
  assert.equal(input.selectionStart, body.length);
  assert.equal(input.selectionEnd, body.length);
  input.dispatchEvent(new Event("compositionstart"));
  for (const pinyin of ["s", "shi", "shi'guang"]) {
    input.value = body + pinyin;
    input.dispatchEvent(new Event("input"));
    await Promise.resolve();
    assert.deepEqual(updates, []);
  }
  input.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal(escapes, 0);
  editor.setValue("stale file");
  assert.equal(editor.getValue(), body + "shi'guang");
  input.value = body + "拾光";
  input.dispatchEvent(new Event("compositionend"));
  input.dispatchEvent(new Event("input"));
  await Promise.resolve();
  assert.deepEqual(updates, [body + "拾光"]);
  input.dispatchEvent(new Event("compositionstart"));
  input.value += "ri'ji";
  input.dispatchEvent(new Event("compositionend"));
  editor.destroy();
  await Promise.resolve();
  assert.deepEqual(updates, [body + "拾光"]);
});

test("opening an existing diary or a non-journal note does not rewrite it", () => {
  for (const value of ["\n# 原标题\n\n正文\n", "# 标题\n原文", "无标题"]) {
    const editor = textarea({ value });
    assert.equal(editor.getValue(), value);
    assert.equal(editor.el.selectionStart, 0);
    editor.destroy();
  }
  const note = textarea({ startAfterTitle: false });
  assert.equal(note.el.selectionStart, 0);
  note.destroy();
});

function journal(read) {
  const file = { path: "Demo/2026-12-17.md", basename: "2026-12-17", extension: "md", stat: { mtime: 1 } };
  const app = { vault: { getFiles: () => [file], cachedRead: read } };
  const plugin = { settings: { secureJournalFolder: "Demo" } };
  const wrapper = new SecureFolderModuleView(app, plugin);
  const view = wrapper.folderView;
  view.mounted = view.unlocked = true;
  view.containerEl = {};
  view._shellEl = view._railEl = { isConnected: true };
  view.activePath = file.path;
  view.contentCache.set(file.path, template);
  view.paintRightRail = () => {};
  view.renderUnlocked = () => assert.fail("replaced the writing surface");
  return { wrapper, view, file };
}

test("Vault refresh keeps the editor mounted and never replaces in-progress composition", async () => {
  const { wrapper, view, file } = journal(async () => template + "外部更新");
  const editor = view.activeEditor = textarea();
  wrapper.mount(view.containerEl);
  wrapper.setTocOpen(false);
  assert.equal(view.tocOpen, false);
  editor.el.dispatchEvent(new Event("compositionstart"));
  editor.el.value = body + "pin'yin";
  await view.refreshJournalData(true);
  assert.equal(view.activeEditor, editor);
  assert.equal(editor.getValue(), body + "pin'yin");
  assert.equal(view.contentCache.get(file.path), template);
  editor.destroy();
});

test("slow Vault reads cannot rewind a new edit or repopulate a locked journal", async () => {
  let resolve;
  const { view, file } = journal(() => new Promise((done) => { resolve = done; }));
  const latest = template + "新的输入";
  view.activeEditor = textarea({ value: parseDiaryFrontmatter(latest).body });
  const loading = view.refreshJournalData(true);
  view.contentCache.set(file.path, latest);
  resolve(template);
  await loading;
  assert.equal(view.contentCache.get(file.path), latest);
  const stale = view.refreshJournalData(true);
  view.unlocked = false;
  view.contentCache.clear();
  resolve(latest);
  await stale;
  assert.equal(view.contentCache.size, 0);
  view.activeEditor.destroy();
});

function trashFixture() {
  const { view, file } = journal();
  const other = { path: "Demo/2026-12-17-2.md", extension: "md" };
  const first = { file, path: file.path, dateKey: "2026-12-17" };
  const second = { file: other, path: other.path, dateKey: first.dateKey };
  const dialog = { isConnected: true };
  const files = new Map([[file.path, file], [other.path, other]]);
  const calls = [];
  const leaves = [];
  const vault = view.app.vault;
  view.entries = [first, second];
  view.contentCache.set(other.path, "第二篇");
  view.selectedDateKey = first.dateKey;
  view.deleteDialog = dialog;
  view.app.workspace = { iterateAllLeaves: (visit) => leaves.forEach(visit) };
  vault.getAbstractFileByPath = (path) => files.get(path);
  vault.read = async (current) => current === file ? template : "第二篇";
  vault.trash = async (current, system) => {
    calls.push([current.path, system]);
    files.delete(current.path);
  };
  vault.delete = () => assert.fail("never permanently delete a diary");
  return { view, vault, first, second, dialog, calls, files, leaves };
}

function actionFixture() {
  const fixture = trashFixture();
  const { view, first, second } = fixture;
  view.deleteDialog = null;
  view.resetLockTimer = () => {};
  const anchors = [];
  view._shellEl.contains = (el) => anchors.includes(el);
  const bar = {
    createEl(tag, options) {
      const node = {
        tag, attrs: { ...options.attr }, ownerDocument: {},
        hasAttribute(key) { return key in this.attrs; },
        setAttribute(key, value) { this.attrs[key] = value; },
        getBoundingClientRect() { return { left: 80, bottom: 65 }; },
        setText(value) { this.text = value; },
        click() { this.onclick(); }
      };
      anchors.push(node);
      return node;
    }
  };
  view.entryMenuButton(bar, first);
  const row = bar.createEl("div", { attr: { role: "button" } });
  view.bindTimelineActions(row, second);
  return { ...fixture, anchors, button: anchors[0], row };
}

test("journal toolbar uses one neutral menu button and never trashes on the first click", async () => {
  const { view, first, button, anchors, calls } = actionFixture();
  assert.equal(anchors.filter((el) => el.tag === "button").length, 1);
  assert.equal(button.attrs["aria-label"], "更多日记操作");
  assert.equal(button.attrs["aria-haspopup"], "menu");
  assert.equal(button.attrs["aria-expanded"], "false");
  const actions = [];
  view.openFile = (file) => actions.push(file.path);
  view.confirmDelete = (entry) => actions.push(entry);
  button.click();
  const menu = view.entryMenu;
  assert.equal(menu.doc, button.ownerDocument);
  assert.equal(button.attrs["aria-expanded"], "true");
  assert.deepEqual(menu.items.map((item) => item && item.title), ["在原生页签中打开", null, "删除日记…"]);
  assert.deepEqual(actions, []);
  menu.hide();
  assert.equal(button.attrs["aria-expanded"], "false");
  assert.equal(view.entryMenu, null);
  button.click();
  await view.entryMenu.items[0].action();
  assert.deepEqual(actions, [first.file.path]);
  button.click();
  view.entryMenu.items.at(-1).action();
  assert.deepEqual(actions, [first.file.path, first]);
  assert.deepEqual(calls, []);
});

test("timeline context menus target the clicked entry without selecting it or interrupting IME", () => {
  const { view, first, second, row, calls } = actionFixture();
  const confirmations = [];
  view.confirmDelete = (entry) => confirmations.push(entry);
  let opened = 0;
  row.onclick = () => opened++;
  const context = new Event("contextmenu", { cancelable: true });
  row.oncontextmenu(context);
  assert(context.defaultPrevented);
  assert.equal(view.entryMenu.event, context);
  view.entryMenu.items.at(-1).action();
  view.entryMenu.hide();
  const press = (key, options = {}) => row.onkeydown(Object.assign(new Event("keydown", { cancelable: true }), { key, ...options }));
  press("Enter", { isComposing: true });
  press("F10", { shiftKey: true, keyCode: 229 });
  assert.equal(view.entryMenu, null);
  for (const key of ["F10", "ContextMenu"]) {
    press(key, { shiftKey: key === "F10" });
    assert.equal(view.entryMenu.doc, row.ownerDocument);
    view.entryMenu.items.at(-1).action();
    view.entryMenu.hide();
  }
  assert.deepEqual(confirmations, [second, second, second]);
  assert.equal(view.activePath, first.path);
  assert.equal(opened, 0);
  assert.deepEqual(calls, []);
  press("Enter");
  press(" ");
  assert.equal(opened, 2);
});

test("stale journal menu actions cannot open or confirm after locking, reloading, or replacing the file", async () => {
  for (const invalidate of [
    ({ view }) => { view.unlocked = false; },
    ({ view }) => { view._shellEl = { isConnected: true, contains: () => false }; },
    ({ first, files }) => { files.set(first.path, { ...first.file }); }
  ]) {
    const fixture = actionFixture();
    const { view, button, calls } = fixture;
    view.openFile = () => assert.fail("revealed stale diary");
    view.confirmDelete = () => assert.fail("opened stale confirmation");
    button.click();
    const menu = view.entryMenu;
    const opening = menu.items[0].action();
    invalidate(fixture);
    view.dismissEntryActions();
    await opening;
    menu.items.at(-1).action();
    button.click();
    assert.equal(view.entryMenu, null);
    assert.deepEqual(calls, []);
  }
});

test("deleting an inactive diary preserves the editor and trashes only its own Markdown file", async () => {
  const { view, first, second, dialog, calls } = trashFixture();
  const editor = view.activeEditor = textarea();
  await view.trashDiary(second, "第二篇", dialog);
  assert.deepEqual(calls, [[second.path, false]]);
  assert.deepEqual(view.entries, [first]);
  assert.equal(view.activePath, first.path);
  assert.equal(view.activeEditor, editor);
  assert(!view.contentCache.has(second.path));
  editor.destroy();
});

test("deleting the open diary selects the other entry on the same day and then the empty state", async () => {
  const { view, first, second, dialog, calls } = trashFixture();
  let renders = 0;
  view.renderUnlocked = () => { renders++; };
  await view.trashDiary(first, template, dialog);
  assert.equal(view.activePath, second.path);
  assert.equal(view.selectedDateKey, second.dateKey);
  await view.trashDiary(second, "第二篇", dialog);
  assert.deepEqual(calls, [[first.path, false], [second.path, false]]);
  assert.equal(view.entries.length, 0);
  assert.equal(view.activePath, "");
  assert.equal(view.selectedDateKey, "");
  assert.equal(renders, 2);
});

test("diary removal waits for a save already underway and rechecks the target afterwards", async () => {
  const { view, vault, second, dialog, calls, files } = trashFixture();
  let finish;
  view.saving = new Promise((resolve) => { finish = resolve; });
  const pending = view.trashDiary(second, "第二篇", dialog);
  await assert.rejects(view.trashDiary(second, "第二篇", dialog));
  assert.deepEqual(calls, []);
  files.set(second.path, { ...second.file });
  finish(true);
  await assert.rejects(pending);
  assert.deepEqual(calls, []);
  assert.equal(view.deletingPath, "");
  assert.equal(view.entries.length, 2);
  assert.equal(await vault.read(second.file), "第二篇");
});

test("diary deletion blocks stale confirmations, unsafe paths, unsaved edits and locked views", async () => {
  for (const change of [
    ({ view }) => { view.unlocked = false; },
    ({ view }) => { view.mounted = false; },
    ({ view }) => { view.deleteDialog = null; },
    ({ view }) => { view.plugin.settings.secureJournalFolder = "Other"; },
    ({ view }) => { view.saving = Promise.resolve(false); },
    ({ view }) => { view.activeEditor = { isComposing: () => true }; },
    ({ first }) => { first.file.extension = "png"; },
    ({ first }) => { first.file.path = "Outside/2026-12-17.md"; },
    ({ vault }) => { vault.read = async () => "外部已改写"; },
    ({ leaves, first }) => { leaves.push({ view: { file: first.file, editor: { getValue: () => "尚未保存" } } }); },
    ({ leaves, first }) => {
      leaves.push({ view: { journal: { folderView: { unlocked: true, activePath: first.path } } } });
    }
  ]) {
    const fixture = trashFixture();
    change(fixture);
    const { view, first, dialog, calls } = fixture;
    await assert.rejects(view.trashDiary(first, template, dialog));
    assert.deepEqual(calls, []);
    assert.equal(view.contentCache.get(first.path), template);
    assert.equal(view.entries.length, 2);
  }
});

test("failed or unavailable trash never falls back to deletion or drops the cached draft", async () => {
  for (const trash of [undefined, async () => { throw Error("read only"); }]) {
    const { view, first, vault, dialog } = trashFixture();
    vault.trash = trash;
    await assert.rejects(view.trashDiary(first, template, dialog));
    assert.equal(view.deletingPath, "");
    assert.equal(view.activePath, first.path);
    assert.equal(view.contentCache.get(first.path), template);
    assert.equal(view.entries.length, 2);
  }
});
