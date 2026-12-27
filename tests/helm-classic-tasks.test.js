const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const tasks = require("../src/helm-tasks.js");
const { DeskStore } = require("../src/helm-desk-model.js");

// Exercise the host methods with the real parser and store, without starting Obsidian.
const source = fs.readFileSync(require.resolve("../src/main.js"), "utf8");
const loadView = new Function("module", "require", source + "\nreturn HelmView;");
const settle = () => new Promise((resolve) => setImmediate(resolve));

class Element {
  constructor({ cls = "", text, attr } = {}) {
    this.text = text;
    this.attr = attr;
    this.classes = cls.split(" ");
    this.children = [];
    this.isConnected = true;
    this.style = {};
    this.classList = { toggle() {} };
  }
  createEl(tag, opts) {
    const child = new Element(opts);
    this.children.push(child);
    return child;
  }
  createDiv(opts) { return this.createEl("div", opts); }
  createSpan(opts) { return this.createEl("span", opts); }
  setText(text) { this.text = text; }
  focus() {}
  empty() { this.children = []; }
  addEventListener(event, fn) { this[event] = fn; }
  all(cls) {
    return this.children.flatMap((child) => child.classes.includes(cls) ? [child] : child.all(cls));
  }
}

function fixture(text) {
  const notices = [];
  class Stub {}
  const obsidian = {
    Plugin: Stub, ItemView: Stub, Modal: Stub, FileView: Stub, PluginSettingTab: Stub,
    setIcon() {}, Notice: class { constructor(message) { notices.push(message); } }
  };
  const View = loadView({}, (id) =>
    id === "obsidian" ? obsidian :
    id === "./helm-tasks.js" ? tasks :
    id === "./dom-utils.js" ? { setHtml() {}, setInlineStyles() {} } :
    {}
  );
  const file = { path: "Bound/List.md", text, meta: {}, writes: 0 };
  const app = {
    vault: {
      getAbstractFileByPath: (path) => path === file.path ? file : null,
      cachedRead: async (f) => f.text,
      read: async (f) => f.text,
      async process(f, mutate) { f.text = mutate(f.text); f.writes++; }
    },
    metadataCache: { getFileCache: (f) => f.meta },
    workspace: { iterateAllLeaves() {} }
  };
  const plugin = {
    app, settings: { todoFile: file.path, todoFoldDone: true }, hostData: {},
    async ensureModuleFolder() { return "Bound"; },
    async readHostData() { return this.hostData; },
    async writeHostData() {}
  };
  plugin.deskStore = new DeskStore(plugin);
  const view = Object.assign(Object.create(View.prototype), { app, plugin });
  const render = async () => {
    const card = new Element();
    view.renderHomeTodos(card);
    await settle();
    return card;
  };
  return { render, view, plugin, file, notices };
}

test("the host reports the current day but keeps source dates and limits hidden tasks to the recovery view", async () => {
  const { view, plugin, file } = fixture("- [ ] Inbox\n## 2020-02-29\n- [x] Past\n## 2090-05-31\n- [ ] Future");
  const before = await view.loadTodoState();
  assert.equal(before.day, tasks.todoDayKey());
  assert.deepEqual(before.items.map((item) => item.day), ["undated", "2020-02-29", "2090-05-31"]);
  await tasks.setTaskHidden(plugin, file.path, before.items[1], true);
  plugin.deskStore = new DeskStore(plugin);
  const next = await view.loadTodoState();
  assert.deepEqual(next.items, [before.items[0], before.items[2]]);
  assert.equal("hidden" in next, false);
  assert.deepEqual((await view.loadTodoState({ includeHidden: true })).hidden, [before.items[1]]);
  file.meta.frontmatter = { helm_private: true };
  const blocked = await view.loadTodoState({ includeHidden: true });
  assert.deepEqual([blocked.items, blocked.hidden], [[], []]);
});

test("classic pages retain completed tasks and toggle the matching source section after a redraw", async () => {
  const { render, file, plugin } = fixture("- [x] Done\n- [ ] A\n- [ ] B\n- [ ] C\n- [ ] Same\n## 2021-10-12\n- [ ] Same");
  const card = await render();
  assert.equal(card.all("cl-hm-todoitem").length, 5);
  assert.equal(card.all("is-done").length, 1);
  const pager = card.all("cl-hm-todopager")[0];
  assert.equal(pager.children[0].disabled, true);
  pager.children[2].onclick();
  assert.deepEqual(card.all("cl-hm-todomod").map((el) => el.text), ["2021-10-12"]);
  const original = file.text;
  await card.all("cl-hm-todocheck")[0].onclick();
  assert.equal(file.text, original.replace("2021-10-12\n- [ ]", "2021-10-12\n- [x]"));
  const redrawn = await render();
  assert.equal(redrawn.all("cl-hm-todopager")[0].children[2].disabled, true);
  assert.equal(redrawn.all("cl-hm-todocheck")[0].attr["aria-checked"], "true");
  await redrawn.all("cl-hm-todohide")[0].onclick();
  await settle();
  assert.equal(redrawn.all("cl-hm-todopager").length, 0);
  assert.equal(redrawn.all("cl-hm-todoitem").length, 5);
  assert.equal(plugin.settings.todoFoldDone, true);
});

test("hiding the last classic task leaves a recovery path without modifying the source note", async () => {
  const { render, file, view, notices } = fixture("- [ ] Project ^ref");
  const card = await render();
  assert.equal(card.all("cl-hm-todotext")[0].text, "Project");
  await card.all("cl-hm-todohide")[0].onclick();
  await settle();
  assert.equal(card.all("cl-hm-todoitem").length, 0);
  assert.equal(card.all("cl-hm-todofoot")[0].style.display, "");
  card.all("cl-hm-todomode")[0].onclick();
  assert.equal(card.all("cl-hm-todohide")[0].text, "恢复");
  await card.all("cl-hm-todohide")[0].onclick();
  await settle();
  assert.equal(card.all("cl-hm-todohide")[0].text, "隐藏");
  assert.equal((await view.loadTodoState()).items.length, 1);
  assert.deepEqual(notices, []);
  assert.equal(file.writes, 0);
});

test("adding a task opens the page containing today's section even when an older section comes first", async () => {
  const old = "## 2019-11-01\n- [ ] A\n- [ ] B\n- [ ] C\n- [ ] D\n- [ ] E\n";
  const { render, file } = fixture(old + "## " + tasks.todoDayKey() + "\n- [ ] Earlier");
  const card = await render();
  const input = card.all("cl-hm-todoaddinput")[0];
  input.value = "New";
  input.keydown({ key: "Enter", preventDefault() {} });
  await settle();
  assert.deepEqual(card.all("cl-hm-todotext").map((el) => el.text), ["New", "Earlier"]);
  assert.equal(file.text.startsWith(old), true);
  assert.equal(file.writes, 1);
});

test("a replaced or unreadable note cannot populate the classic list from stale data", async () => {
  const { view, file } = fixture("- [ ] Stale");
  const { vault } = view.app;
  vault.cachedRead = async () => {
    const replacement = { ...file };
    vault.getAbstractFileByPath = () => replacement;
    return file.text;
  };
  assert.deepEqual((await view.loadTodoState()).items, []);
  vault.cachedRead = async () => { throw new Error("Unavailable"); };
  assert.deepEqual((await view.loadTodoState()).items, []);
});

test("a stale classic selection cannot hide a replacement task", async () => {
  const { render, file, notices } = fixture("- [ ] Old");
  const card = await render();
  file.text = "- [ ] New";
  await card.all("cl-hm-todohide")[0].onclick();
  await settle();
  assert.equal(notices.length, 1);
  assert.equal(card.all("cl-hm-todotext")[0].text, "New");
  assert.equal(file.writes, 0);
});
