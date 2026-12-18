const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { createJournalEditor } = require("../src/helm-journal-editor.js");
const { buildNewDiaryTemplate, parseDiaryFrontmatter } = require("../src/helm-journal-data.js");

function withHostStub(run) {
  const load = Module._load;
  Module._load = function (name) {
    if (name === "obsidian") return { Modal: class {} };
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
