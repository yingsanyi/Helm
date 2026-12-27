const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const { DeskStore, localDay } = require("../src/helm-desk-model.js");
const { folderOptions, movedFolderKey, suggestedFolder } = require("../src/helm-vault-tree.js");
const { todoAddLine, makeTaskRef, todoScan } = require("../src/helm-tasks.js");

// Keep the real shell, card renderers, dialogs and store. Replace only platform
// imports and the animation clock, so this suite also runs without a browser.
function loadDesk() {
  const load = Module._load;
  try {
    Module._load = function (request) {
      if (request === "obsidian") return { Modal: class {}, Notice: class {} };
      if (["../build/helm-desk.css", "../build/helm-activity-card.css", "../build/helm-calendar-card.css",
        "../build/helm-module-counts.css"].includes(request)) {
        return fs.readFileSync(require.resolve(request), "utf8");
      }
      if (request === "../build/album/prints.webp" || request === "../build/album/low-altitude.webp") return "data:image/webp;base64," + fs.readFileSync(require.resolve(request)).toString("base64");
      if (request === "./helm-desk-wind.js") return {
        createDeskWind: () => ({
          attachments: 0,
          attach() { this.attachments++; },
          strength(n) { this.speed = n; },
          destroy() { this.stopped = true; }
        })
      };
      return load.apply(this, arguments);
    };
    return require("../src/helm-desk.js").SunDesk;
  } finally {
    Module._load = load;
  }
}

const SunDesk = loadDesk();
const settle = () => new Promise((resolve) => setImmediate(resolve));

// Only the shell IDs and the four paper sections are needed by SunDesk.mount.
// All markup, including the h2 used as the accessible name, comes from the app.
function deskHost() {
  const ids = new Map();
  const win = {
    ResizeObserver: class {
      constructor(callback) { this.trigger = callback; }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
    CSSStyleSheet: class {
      replaceSync(css) { this.css = css; }
    },
    DOMParser: class {
      parseFromString(markup) {
        const text = String(markup == null ? "" : markup);
        const parts = /^<div class="paperTop">([\s\S]*?)<\/div><div class="cardTitle">([\s\S]*?)<\/div><div class="paperBody">([\s\S]*?)<\/div><footer>([\s\S]*)<\/footer>$/.exec(text);
        if (parts) {
          const nodes = parts.slice(1).map((html) => {
            const el = new Element("div");
            el.html = html;
            el.childNodes = [{ rawHtml: html }];
            return el;
          });
          return { body: { childNodes: nodes } };
        }
        return { body: { childNodes: [{ rawHtml: text }] } };
      }
    },
    matchMedia: () => ({ matches: false }),
    setInterval(fn) { this.tick = fn; return 1; },
    clearInterval() { this.tick = null; },
    clearTimeout() {},
    setTimeout() {}
  };
  const document = { defaultView: win, createElement: (tag) => new Element(tag), importNode: (node) => node };
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.ownerDocument = document;
      this.dataset = {};
      this.children = [];
      this.childNodes = [];
      this.html = "";
      this.classes = new Set();
      this.classList = {
        contains: (name) => this.classes.has(name),
        remove: (...names) => names.forEach((name) => this.classes.delete(name)),
        toggle: (name, enabled = !this.classes.has(name)) => enabled ? this.classes.add(name) : this.classes.delete(name)
      };
      this.style = { setProperty(name, value) { this[name] = value; } };
      this.clientWidth = 1000;
      this.clientHeight = 800;
      this.isConnected = true;
    }
    append(node) { this.children.push(node); }
    cloneNode() { return Object.assign(new Element(this.tag), { id: this.id }); }
    replaceWith(node) { this.isConnected = false; ids.set(this.id, node); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    replaceChildren(...nodes) {
      this.children = [];
      this.childNodes = nodes;
      const raw = nodes.map((n) => (n && typeof n.rawHtml === "string" ? n.rawHtml : "")).join("");
      this.innerHTML = raw;
    }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(event, fn) { this[event] = fn; }
    querySelectorAll() { return []; }
    querySelector(selector) {
      if (this.id === "board") {
        const match = /^\.c(\d+) \.paper$/.exec(selector);
        if (!match || !this.html.includes("clipSlot c" + match[1] + " ")) return null;
        const paper = new Element("article");
        paper.children = Array.from({ length: 4 }, () => new Element("div"));
        return paper;
      }
      if (selector === "h2") return { textContent: this.html.match(/<h2>(.+?)<\/h2>/)[1] };
      if (selector === ".archive") {
        return {
          ownerDocument: document,
          before: (...nodes) => {
            this.link = nodes.map((n) => (n && typeof n.rawHtml === "string" ? n.rawHtml : "")).join("");
          },
          insertAdjacentHTML: (_, html) => { this.link = html; }
        };
      }
      if (selector === "span" || selector === '[data-action="start"]') return new Element("button");
      return null;
    }
    get innerHTML() { return this.html; }
    set innerHTML(value) {
      this.html = value;
      for (const [, id] of value.matchAll(/\sid="([\w-]+)"/g)) {
        if (!ids.has(id)) ids.set(id, Object.assign(new Element("div"), { id }));
      }
    }
  }
  const shadow = new Element("shadow");
  shadow.adoptedStyleSheets = [];
  shadow.getElementById = (id) => ids.get(id);
  return Object.assign(new Element("host"), { attachShadow: () => shadow });
}

function workspace(t) {
  const today = localDay();
  const yesterday = localDay(Date.now(), -1);
  const files = ["Tasks", "Research", "Journal", "Pending"].map((basename) => ({
    basename, path: basename + ".md", extension: "md", meta: {}, stat: { mtime: 1 }
  }));
  const [tasks, note, hidden, unindexed] = files;
  hidden.meta = { frontmatter: { helm_private: true } };
  unindexed.meta = null;
  tasks.text = "## " + yesterday + "\n- [ ] Yesterday\n## " + today + "\n- [ ] Today ^one\n";
  const ref = makeTaskRef(today, todoScan(tasks.text)[1].items[0]);
  const app = {
    vault: {
      getAbstractFileByPath: (path) => files.find((file) => file.path === path),
      read: async (file) => file.text
    },
    metadataCache: { getFileCache: (file) => file.meta }
  };
  const plugin = {
    app, settings: {},
    hostData: {
      sunDesk: {
        version: 1,
        recent: [hidden, note, unindexed].map((file) => ({ path: file.path, at: Date.now() })),
        waiting: [{ id: "wait1", path: tasks.path, ref, due: today, since: yesterday }],
        events: [{ path: hidden.path, text: "private-event", at: Date.now() }]
      },
      sunJournal: { id: "a".repeat(32), nextReview: yesterday }
    },
    async readHostData() { return this.hostData; },
    async writeHostData() { this.saved = JSON.stringify(this.hostData.sunDesk); }
  };
  plugin.deskStore = new DeskStore(plugin);
  const view = {
    app, plugin,
    getModules: () => [],
    vaultFiles: () => files,
    readTodoDoc: async () => ({ path: tasks.path, text: tasks.text }),
    writeTodoDoc: async (change, path) => {
      assert.equal(path, tasks.path);
      const next = change(tasks.text);
      if (!next) return false;
      tasks.text = next;
      return true;
    },
    addTodoItem: async (text) => {
      tasks.text = todoAddLine(tasks.text, today, text);
      return true;
    },
    getRecentCards: async () => [hidden, note].map((file) => ({
      file, tags: ["灵感"], date: yesterday, time: "09:00", text: file === hidden ? "secret" : "A <b>test</b>"
    }))
  };
  const desk = new SunDesk(view);
  t.after(() => { if (!desk.disposed) desk.destroy(); });
  desk.mount(deskHost());
  return { desk, plugin, view, tasks, note };
}

function withTree(t) {
  const { desk, plugin, view } = workspace(t);
  const root = { path: "", children: [] };
  const files = new Map([["", root]]);
  function add(path, props = {}) {
    const parts = path.split("/");
    const name = parts.pop();
    const parent = files.get(parts.join("/"));
    const node = { path, name, parent, ...props };
    parent.children.push(node);
    files.set(path, node);
    return node;
  }
  const modules = [{ name: "工作", id: "work", folder: "Team/Work" }];
  view.getModules = () => modules;
  view.moduleTargetFolder = (mod) => mod.folder;
  view.moduleForFolder = (path) => modules.find((mod) => mod.folder === path) ||
    { name: files.get(path).name, folder: path, id: "dir:" + path };
  view.isModuleFolderIgnored = (path) => ["工具", "画布", "隐藏"].includes(path);
  plugin.settings.secureJournalFolder = "日记";
  plugin.settings.sunPhotoFolder = "相片";
  plugin.settings.privacy = { excludedFolders: ["Team/保密"] };
  const vault = view.app.vault;
  const get = vault.getAbstractFileByPath;
  vault.getRoot = () => root;
  vault.getAbstractFileByPath = (path) => files.get(path) || get(path);
  vault.create = async (path, text) => {
    assert(!files.has(path), "cannot overwrite " + path);
    const basename = path.split("/").pop().slice(0, -3);
    return add(path, { extension: "md", basename, text, meta: {} });
  };
  for (const dir of ["Team", "Team/Work", "Team/Work/会议", "Team/保密", "另一个", "另一个/会议", "MyPapers",
    "工具", "画布", "日记", "相片", ".obsidian", "隐藏", "隐藏/内层", "A&B"]) add(dir, { children: [] });
  return { desk, view, plugin, add, files, vault };
}

test("home reads live folders and files, expands nested modules and keeps private entries out", async (t) => {
  const { desk, view, add, files, vault } = withTree(t);
  await vault.create("散记.md", "");
  await vault.create("Team/Work/会议/周五.md", "");
  (await vault.create("Team/Work/会议/已保护.md", "")).meta.frontmatter = { helm_private: true };
  (await vault.create("待索引.md", "")).meta = null;
  add("密文.helm-workspace", { extension: "helm-workspace" });
  add("Team/Work/会议/会场.pdf", { extension: "pdf" });
  desk.nav();
  const nav = () => desk.$("groups").innerHTML;
  assert.match(nav(), /散记/);
  assert.match(nav(), /A&amp;B/);
  assert.doesNotMatch(nav(), /周五|待索引|密文|data-id="(?:日记|相片|画布|工具|隐藏|\.obsidian)"|data-action="domain"/);
  for (const path of ["Team", "Team/Work", "Team/Work/会议"]) await desk.action("toggleFolder", path);
  assert.match(nav(), /周五/);
  assert.match(nav(), /会场\.pdf/);
  assert.doesNotMatch(nav(), /已保护|保密/);
  let opened;
  view.openFile = (file) => { opened = file.path; };
  await desk.action("treeFile", "Team/Work/会议/周五.md");
  assert.equal(opened, "Team/Work/会议/周五.md");
  files.get(opened).meta.frontmatter = { helm_ai: false };
  const previous = opened;
  opened = null;
  await desk.action("treeFile", previous);
  assert.equal(opened, null);
  add("新项目", { children: [] });
  desk.refresh();
  assert.match(nav(), /新项目/);
  assert.doesNotMatch(nav(), /周五/);
});

test("new notes, templates and quick capture use real folders and never silently create domain folders", async (t) => {
  const { desk, view, files, vault, add } = withTree(t);
  const choices = folderOptions(view);
  assert.equal(suggestedFolder(choices, "工作"), "Team/Work");
  assert.equal(suggestedFolder(choices, "科研"), "MyPapers");
  assert.equal(suggestedFolder(choices, "会议"), undefined);
  assert.equal(suggestedFolder(choices, "日常"), undefined);
  assert(!choices.some((item) => /隐藏|日记|相片|保密|画布|\.obsidian/.test(item.path)));
  let fields, submit, opened;
  desk.form = (_, html, save) => { fields = html; submit = save; };
  view.openEmbeddedNote = (file, opts) => { opened = [file.path, opts.viewMode]; };
  await desk.action("template", "3");
  assert.match(fields, /value="dir:Team\/Work" selected/);
  await desk.action("newNote", "dir:Team/Work/会议");
  assert.match(fields, /value="dir:Team\/Work\/会议" selected/);
  await vault.create("Team/Work/会议/汇报.md", "原文");
  await submit({ title: "汇报", folder: "dir:Team/Work/会议", body: "正文" });
  assert.deepEqual(opened, ["Team/Work/会议/汇报 2.md", "write"]);
  assert.equal(files.get("Team/Work/会议/汇报.md").text, "原文");
  desk.draft.mode = "dir:另一个/会议";
  desk.draft.capture = "简报";
  await desk.action("capture");
  assert(files.has("另一个/会议/简报.md"));
  desk.draft.capture = "/r 新实验";
  await desk.action("capture");
  assert(files.has("MyPapers/新实验.md"));
  assert(!files.has("科研"));
  add("另一个/Research", { children: [] });
  desk.draft.capture = "/r 待确认";
  await desk.action("capture");
  assert.match(fields, /请选择保存位置/);
  assert.equal(desk.draft.capture, "/r 待确认");
  files.delete("另一个/会议");
  desk.draft.capture = "未提交";
  await desk.action("capture");
  assert.equal(desk.draft.capture, "未提交");
  assert(!files.has("未提交.md"));
  for (const path of ["Team/保密", "隐藏/内层", "日记", "../错误", "相片", "散失"]) {
    await assert.rejects(desk.createNote("内容", "正文", "dir:" + path, false), /保存位置/);
  }
});

test("moving a folder follows its nested capture target without changing siblings or custom module IDs", () => {
  const move = (key) => movedFolderKey(key, "Work", "Team/工作");
  assert.equal(move("dir:Work"), "dir:Team/工作");
  assert.equal(move("dir:Work/会议"), "dir:Team/工作/会议");
  assert.equal(move("dir:Workshop"), "dir:Workshop");
  assert.equal(move("work"), "work");
});

test("all reading and working pages share the home scene, capture draft, shelf and timeline", async (t) => {
  const { desk, view, plugin } = withTree(t);
  await settle();
  const shell = desk.$("shell");
  const timeline = desk.$("timeline");
  const input = desk.$("capture");
  input.value = "稍后再整理";
  input.oninput({ target: input });
  await desk.action("toggleFolder", "Team");
  const initial = desk.$("groups").innerHTML;
  assert.match(initial, /书架 <span>LIBRARY/);
  assert.doesNotMatch(initial, /文件树|DOMAINS|OVERVIEW|WORKSPACE/);
  assert.match(initial, /Team\/Work/);
  for (const [page, active] of [["inbox", "inbox"], ["module", "work"], ["notes", "notes"],
    ["canvas", "canvas"], ["journal", "journal"], ["editor", "home"], ["classic", "home"]]) {
    view.active = active;
    view._embeddedNotePath = page === "editor" ? "散记.md" : "";
    desk.showPage(page);
    assert.equal(desk.$("pageFrame").hidden, false);
    assert.equal(desk.$("surface").hidden, true);
    assert.equal(desk.root.dataset.page, page);
    assert.equal(desk.cards.size, 0);
    assert.equal(desk.$("shell"), shell);
    assert.equal(desk.$("timeline"), timeline);
    assert.match(desk.$("pageCord").innerHTML, /class="cord"/);
    assert.match(desk.$("groups").innerHTML, /Team\/Work/);
    if (page === "module") assert.match(desk.$("groups").innerHTML, /treeRow selected/);
    if (active !== "work" && page !== "editor") {
      assert.match(desk.$("groups").innerHTML, new RegExp('data-action="' + active + '"[^>]+navLink selected'));
    }
    assert.equal(desk.$("capture"), input);
    assert.equal(input.value, "稍后再整理");
  }
  const cord = desk.$("pageCord").innerHTML;
  await plugin.deskStore.change((s) => { s.theme = "清晰绿"; s.rope = "织带"; s.sun = false; });
  assert.equal(desk.root.dataset.theme, "清晰绿");
  assert.equal(desk.root.classList.contains("overcast"), true);
  assert.notEqual(desk.$("pageCord").innerHTML, cord);
  desk.showPage("");
  await settle();
  assert.equal(desk.$("surface").hidden, false);
  assert.equal(desk.$("pageFrame").hidden, true);
  assert.equal(desk.cards.size, 6);
  assert.equal(desk.draft.capture, "稍后再整理");
  assert.equal(desk.root.dataset.theme, "清晰绿");
});

test("the shared new-note and import commands use the current shelf folder", async (t) => {
  const { desk, view } = withTree(t);
  view.active = "work";
  view.moduleById = (id) => view.getModules().find((m) => m.id === id);
  desk.showPage("module");
  let fields;
  desk.form = (_, html) => { fields = html; };
  for (const command of ["newNote", "import"]) {
    fields = "";
    await desk.action(command);
    assert.match(fields, /value="dir:Team\/Work" selected/);
  }
});

test("home mounts six real cards, filters sensitive sources and adapts to pane width", async (t) => {
  const { desk, note } = workspace(t);
  await settle();
  assert.deepEqual([...desk.cards.values()].map((card) => card["aria-label"]),
    ["今日焦点", "科研进度管线", "趋势日报", "灵感拾光", "低空前沿", "模块分布"]);
  assert.match(desk.cards.get(3).deskHTML, /GitHub Trending/);
  assert.match(desk.cards.get(3).deskHTML, /AI Trending/);
  assert.match(desk.$("timeline").link, /data-action="schedule"/);
  assert.doesNotMatch(desk.$("groups").innerHTML, /有待复盘|理财|目录绑定|模板箱|更多工具/);
  assert.doesNotMatch(desk.$("events").innerHTML, /private-event/);
  assert.match(desk.cards.get(1).deskHTML, /class="waiting"[^>]*><span>Today<\/span>/);
  assert.match(desk.cards.get(4).deskHTML, /A &lt;b&gt;test&lt;\/b&gt;/);
  assert.doesNotMatch(desk.cards.get(4).deskHTML, /secret/);
  assert.match(desk.cards.get(5).deskHTML, /lowScene/);
  assert.doesNotMatch(desk.cards.get(5).deskHTML, /¥|%|复盘日期/);
  assert.match(desk.cards.get(6).deskHTML, /moduleBars/);
  assert.doesNotMatch(desk.cards.get(6).deskHTML, /tracePlot|近7天|今日活动/);
  assert.equal(desk.$("deskCalendar").hidden, false);
  assert.equal(desk.$("shelfCounts").hidden, true);
  assert.match(desk.$("deskCalendar").innerHTML, /aria-current="date"/);
  assert.equal(desk.moduleData.notes.size, 2);
  assert.doesNotMatch(desk.cards.get(6).deskHTML, /Research|Journal|Pending/);
  note.meta.frontmatter = { helm_private: true };
  desk.refresh();
  await settle();
  assert.equal(desk.moduleData.notes.size, 1);
  assert.doesNotMatch(desk.cards.get(6).deskHTML, /Research/);
  assert.doesNotMatch(desk.cards.get(4).deskHTML, /test&lt;/);
  for (const [width, height, columns] of [[966, 800, 3], [966, 520, 3], [620, 1100, 2], [350, 2100, 1]]) {
    const frame = desk.$("wallFrame");
    frame.clientWidth = width;
    frame.clientHeight = height;
    desk.resize.trigger();
    assert.equal(desk.columns, columns);
    assert.equal(desk.cards.size, 6);
    const stage = desk.$("wallStage").style;
    assert.ok(parseFloat(stage.width) * stage["--wall-scale"] <= width + .01);
    assert.ok(parseFloat(stage.height) * stage["--wall-scale"] <= height + .01);
  }
  await desk.action("timeline");
  assert.equal(desk.root.classList.contains("showTimeline"), true);
  desk.$("scrim").onclick();
  assert.equal(desk.root.classList.contains("showTimeline"), false);
});

test("height-only pane resizing scales intact cards and zoom is local to the current view", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const previous = structuredClone(plugin.hostData);
  const frame = desk.$("wallFrame");
  const stage = desk.$("wallStage");
  const first = desk.cards.get(1);
  const scale = stage.style["--wall-scale"];
  frame.clientHeight = 510;
  desk.resize.trigger();
  assert.ok(stage.style["--wall-scale"] < scale);
  assert.equal(desk.cards.get(1), first);
  frame.clientWidth = 390;
  desk.resize.trigger();
  assert.equal(desk.$("board").dataset.compact, "true");
  await desk.action("zoomPaper", "5");
  assert.deepEqual([...desk.cards.keys()], [5]);
  assert.match(desk.cards.get(5).deskHTML, /TAG-05.*返回全部挂卡/);
  await desk.action("zoomPaper", "5");
  assert.deepEqual([...desk.cards.keys()], [1, 2, 3, 4, 5, 6]);
  await desk.action("zoomPaper", "1");
  await desk.action("home");
  assert.equal(desk.cards.size, 6);
  frame.clientHeight = 0;
  desk.resize.trigger();
  assert.equal(desk.cards.size, 6);
  frame.clientHeight = 730;
  desk.resize.trigger();
  assert.ok(parseFloat(stage.style.height) * stage.style["--wall-scale"] <= 730.01);
  assert.deepEqual(plugin.hostData, previous);
});

test("the wall reserves room on the side or bottom for the dock and releases it when hidden", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const wall = desk.$("surface");
  const rail = desk.$("timeline");
  const dock = { width: 74, top: 16, bottom: 90, left: 224, right: 298 };
  let height = 134;
  const location = () => ({ ...dock, top: height - 118, bottom: height - 44 });
  wall.getBoundingClientRect = () => ({ left: 0, right: 320, width: 320, height, bottom: height });
  rail.getBoundingClientRect = () => ({ left: 0, right: 0, width: 0 });
  plugin.mascot = { dockEl: { ownerDocument: rail.ownerDocument, getBoundingClientRect: location } };
  desk.syncMascotClearance();
  assert.equal(wall.style["--pet-right"], "100px");
  assert.equal(wall.style["--pet-bottom"], "0px");
  height = 518;
  desk.syncMascotClearance();
  assert.equal(wall.dataset.petEdge, "right");
  assert.equal(wall.style["--pet-bottom"], "122px");
  Object.assign(dock, { left: 10, right: 84 });
  desk.syncMascotClearance();
  assert.equal(wall.dataset.petEdge, "left");
  Object.assign(dock, { left: 123, right: 197 });
  desk.syncMascotClearance();
  assert.equal(wall.dataset.petEdge, "center");
  plugin.mascot = null;
  desk.syncMascotClearance();
  assert.equal(wall.style["--pet-bottom"], "0px");
  assert.equal(wall.dataset.petEdge, "");
});

test("layout edits remain drafts, allow the first slot to move, and never save an incomplete replacement", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const initial = structuredClone(plugin.hostData);
  await desk.action("layout");
  const editor = desk.layoutEditor;
  const panel = desk.$("modalContent");
  assert.equal(panel.innerHTML.match(/<details data-group=/g).length, 4);
  assert.equal(panel.innerHTML.match(/class="sortRow"/g).length, 6);
  assert.match(panel.innerHTML, /data-sort="0" data-card="1" draggable="true"/);
  assert.doesNotMatch(panel.innerHTML, /固定首位|data-third|data-fifth|data-sixth/);
  panel.onchange({ target: { matches: () => true, dataset: { size: "0" }, value: "L" } });
  await desk.action("down", "0");
  assert.deepEqual(editor.draft[1], { id: 1, size: "L" });
  await desk.action("up", "1");
  await desk.action("showCard", "1");
  assert.equal(editor.replacing, null);
  await desk.action("showCard", "11");
  assert.equal(editor.draft.length, 6);
  assert.equal(editor.replacing, 11);
  await desk.action("saveLayout");
  assert.equal(desk.dialog.open, true);
  assert.deepEqual(plugin.hostData, initial);
  await desk.action("cancelReplace");
  await desk.action("showCard", "7");
  await desk.action("replaceCard", "0");
  assert.deepEqual(editor.draft[0], { id: 7, size: "L" });
  await desk.action("close");
  assert.deepEqual(plugin.hostData, initial);
  await desk.action("layout");
  assert.deepEqual(desk.layoutEditor.draft, desk.data.layout);
  await desk.action("hideCard", "0");
  await desk.action("showCard", "7");
  await desk.action("saveLayout");
  assert.deepEqual([...desk.cards.keys()], [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(new DeskStore(plugin).state.layout, desk.data.layout);
});

test("former slot alternatives can coexist, including both chart types and a calendar", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const ids = [9, 6, 11, 3, 7, 10];
  await plugin.deskStore.change((s) => { s.layout = ids.map((id) => ({ id, size: "M" })); });
  assert.deepEqual([...desk.cards.keys()], ids);
  assert.match(desk.cards.get(9).deskHTML, /TAG-01.*CALENDAR/);
  assert.match(desk.cards.get(6).deskHTML, /moduleBars/);
  assert.match(desk.cards.get(11).deskHTML, /tracePlot/);
  assert.match(desk.cards.get(10).deskHTML, /TAG-06.*RECENT/);
  assert.equal(desk.$("deskCalendar").hidden, true);
  assert.equal(desk.$("shelfCounts").hidden, true);
  for (const id of [3, 7]) assert.doesNotMatch(desk.cards.get(id).deskHTML, /trendSwap/);
  await desk.action("trendSwap");
  assert.deepEqual([...desk.cards.keys()], ids);
  await desk.action("inkRange", "today");
  assert.match(desk.cards.get(11).deskHTML, /--samples:6/);
  const before = desk.cards.get(9).deskHTML;
  await desk.action("calNext");
  assert.notEqual(desk.cards.get(9).deskHTML, before);
  await plugin.deskStore.change((s) => { s.layout = [8, 5].map((id) => ({ id, size: "M" })); });
  for (const id of [5, 8]) assert.doesNotMatch(desk.cards.get(id).deskHTML, /lowSwap/);
  assert.match(desk.cards.get(8).deskHTML, /vaultLock/);
  assert.match(desk.cards.get(5).deskHTML, /lowScene/);
  assert.equal(desk.$("deskCalendar").hidden, false);
});

test("an empty wall offers a way back and restore defaults still needs a save", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const initial = structuredClone(desk.data.layout);
  await desk.action("layout");
  for (const _item of initial) await desk.action("hideCard", "0");
  await desk.action("saveLayout");
  assert.deepEqual(new DeskStore(plugin).state.layout, []);
  assert.equal(desk.cards.size, 0);
  assert.match(desk.$("board").innerHTML, /data-action="layout"/);
  desk.win.tick();
  await desk.action("layout");
  await desk.action("defaultLayout");
  assert.deepEqual(desk.data.layout, []);
  await desk.action("saveLayout");
  assert.deepEqual(desk.data.layout, initial);
});

test("replacing a full layout slot updates the calendar, recent notes and activity with no stale previews", async (t) => {
  const { desk, plugin, note } = workspace(t);
  await settle();
  const initial = structuredClone(plugin.deskStore.state.recent);
  const order = structuredClone(desk.data.layout);
  const sixth = () => desk.cards.get(desk.data.layout[5].id);
  async function replace(id) {
    await desk.action("layout");
    await desk.action("showCard", String(id));
    await desk.action("replaceCard", "5");
    await desk.action("saveLayout");
    assert.equal(new DeskStore(plugin).state.layout[5].id, id);
  }
  await replace(9);
  assert.match(sixth().deskHTML, /monthGrid/);
  assert.equal(desk.$("deskCalendar").hidden, true);
  assert.equal(desk.$("shelfCounts").hidden, false);
  assert.match(desk.$("shelfCounts").innerHTML, /moduleBars/);
  await replace(10);
  assert.equal(sixth()["aria-label"], "继续编辑");
  assert.match(sixth().deskHTML, /Research/);
  assert.doesNotMatch(sixth().deskHTML, /Journal|Pending/);
  note.meta.frontmatter = { helm_private: true };
  desk.refresh();
  assert.doesNotMatch(sixth().deskHTML, /Research/);
  await replace(11);
  assert.match(sixth().deskHTML, /tracePlot/);
  await desk.action("inkRange", "today");
  assert.equal(desk.activity.range, "today");
  assert.match(sixth().deskHTML, /--samples:6/);
  await desk.action("inkRange", "week");
  assert.match(sixth().deskHTML, /--samples:7/);
  await replace(6);
  assert.match(sixth().deskHTML, /moduleBars/);
  assert.equal(desk.$("deskCalendar").hidden, false);
  assert.deepEqual(plugin.deskStore.state.recent, initial);
  assert.deepEqual(plugin.deskStore.state.layout, order);
  assert.equal(desk.cards.size, 6);
});

test("the optional social paper and calendar show only counts, without copying publications into schedules", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  await desk.action("layout");
  await desk.action("showCard", "12");
  await desk.action("replaceCard", "5");
  await desk.action("saveLayout");
  const card = () => desk.cards.get(12).deskHTML;
  assert.match(card(), /data-action="social"[^>]*>.*设置社媒运营/s);
  const before = structuredClone(plugin.hostData);
  plugin.social = {
    summary: () => ({ today: 1, topics: 5, review: 2, title: "hidden draft" }),
    plans: date => date === desk.day ? [{ id: "p1", title: "hidden draft" }] : []
  };
  desk.refresh();
  assert.match(card(), /今日待发.*<small>1<\/small>.*待确认选题.*<small>5<\/small>.*待复盘.*<small>2<\/small>/s);
  assert.match(card(), /data-action="social"[^>]*>进入运营中心/);
  const calendar = desk.$("deskCalendar").innerHTML;
  assert.match(calendar, /今天，1 条待发/);
  assert.doesNotMatch(card() + calendar, /hidden draft/);
  assert.deepEqual(plugin.hostData, before);
});

test("calendar navigation crosses year boundaries, returns to today and does not touch the vault", async (t) => {
  const { desk, plugin } = workspace(t);
  const before = structuredClone(plugin.hostData);
  desk.calendarMonth = "2026-12";
  desk.calendarDays = new Map([["2027-01-12", 2]]);
  await desk.action("calNext");
  assert.equal(desk.calendarMonth, "2027-01");
  assert.match(desk.$("deskCalendar").innerHTML, /2027-01-12[^"]*2 项排期/);
  await desk.action("calPrev");
  assert.equal(desk.calendarMonth, "2026-12");
  await desk.action("calToday");
  assert.equal(desk.calendarMonth, desk.day.slice(0, 7));
  assert.deepEqual(plugin.hostData, before);
});

test("the sidebar keeps frequent tools in reach and all directory management in settings", async (t) => {
  const { desk } = workspace(t);
  await settle();
  const nav = () => desk.$("groups").innerHTML;
  assert.match(nav(), /rhythmGroup.*首页挂墙.*收集箱.*复盘与罗盘/);
  assert.match(nav(), /studioLinks.*灵感库.*画布.*拾光/);
  assert.doesNotMatch(nav(), /data-action="(?:bindings|templates|more|finance)"/);
  assert.match(nav(), /data-action="shelfFocus"[^>]+aria-pressed="false"/);
  await desk.action("shelfFocus");
  assert.equal(desk.$("nav").classList.contains("shelfFocus"), true);
  assert.match(nav(), /data-action="shelfFocus"[^>]+aria-pressed="true"/);
  await desk.action("shelfFocus");
  assert.equal(desk.$("nav").classList.contains("shelfFocus"), false);
  await desk.action("deskSettings");
  const menu = desk.$("modalContent").innerHTML;
  for (const action of ["bindings", "layout", "look", "templates", "more", "settings"]) {
    assert.ok(menu.includes('data-action="' + action + '"'));
  }
  assert.doesNotMatch(menu, /有待复盘|理财/);
});

test("adding finance prompts at save, respects cancellation and keeps the journal out of the sidebar", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const initial = structuredClone(plugin.hostData);
  const requested = [];
  let selected = null;
  plugin.moduleFolder = () => selected;
  plugin.ensureModuleFolder = async (key) => { requested.push(key); return selected; };
  await desk.action("layout");
  await desk.action("showCard", "8");
  await desk.action("replaceCard", "4");
  assert.deepEqual(requested, []);
  assert.match(desk.$("modalContent").innerHTML, /保存时请选择投资手记/);
  await desk.action("saveLayout");
  assert.equal(desk.dialog.open, true);
  assert.deepEqual(requested, ["finance"]);
  assert.deepEqual(plugin.hostData, initial);
  assert.equal(desk.cards.has(8), false);
  selected = "个人/敏感目录";
  await desk.action("saveLayout");
  assert.equal(desk.dialog.open, false);
  assert.match(desk.cards.get(8).deskHTML, /有待复盘/);
  assert.doesNotMatch(desk.cards.get(8).deskHTML, /敏感目录|复盘日期|¥/);
  assert.doesNotMatch(desk.$("groups").innerHTML, /理财|有待复盘/);
  await desk.action("lowSwap");
  assert.equal(desk.cards.has(5), true);
  assert.deepEqual(requested, ["finance", "finance"]);
  selected = null;
  await desk.action("lowSwap");
  assert.equal(desk.cards.has(8), false);
  assert.deepEqual(requested, ["finance", "finance", "finance"]);
  assert.deepEqual(plugin.hostData.sunJournal, initial.sunJournal);
});

test("the fifth paper defaults to aviation and can restore the locked journal without changing layout or its records", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const layout = structuredClone(desk.data.layout);
  const journal = structuredClone(plugin.hostData.sunJournal);
  plugin.trends = { state: { folder: "Daily" }, low: { snapshot: {
    day: desk.day, policy: [{ headline: "征求意见 <img>", date: "2026-12-01", title: "政策", source: "甲", kind: "草案" }],
    technology: [{ headline: "低空遥感研究", date: "2026-12-02", title: "研究", source: "乙", kind: "预印本" }]
  } } };
  desk.board();
  const html = () => (desk.cards.get(5) || desk.cards.get(8)).deskHTML;
  assert.match(html(), /征求意见 &lt;img&gt;/);
  assert.match(html(), /低空遥感研究/);
  assert.doesNotMatch(html(), /<img|vaultLock|解锁/);
  await desk.action("lowSwap");
  assert.match(html(), /vaultLock/);
  assert.match(html(), /有待复盘/);
  assert.doesNotMatch(html(), /低空遥感研究|复盘日期|¥/);
  assert.equal(new DeskStore(plugin).state.layout[4].id, 8);
  await desk.action("lowSwap");
  assert.equal(new DeskStore(plugin).state.layout[4].id, 5);
  assert.match(html(), /低空遥感研究/);
  assert.deepEqual(plugin.hostData.sunDesk.layout, layout);
  assert.deepEqual(plugin.hostData.sunJournal, journal);
});

test("the third card swaps content without resetting books, other settings or the user's layout", async (t) => {
  const { desk, plugin } = workspace(t);
  const savedBook = { title: "我的阅读记录", path: "Research.md", kind: "专著", id: "b", progress: 71 };
  plugin.hostData.other = { untouched: true };
  await plugin.deskStore.change((s) => {
    s.books = [savedBook];
    s.layout[2].size = "L";
  });
  const layout = structuredClone(desk.data.layout);
  await desk.action("trendSwap");
  assert.equal(desk.cards.get(7)["aria-label"], "在读文献架");
  assert.match(desk.cards.get(7).deskHTML, /我的阅读记录/);
  assert.match(desk.cards.get(7).deskHTML, /71%/);
  assert.deepEqual(new DeskStore(plugin).state.layout[2], { id: 7, size: "L" });
  await desk.action("trendSwap");
  assert.equal(desk.cards.get(3)["aria-label"], "趋势日报");
  assert.deepEqual(plugin.hostData.sunDesk.books, [savedBook]);
  assert.deepEqual(plugin.hostData.sunDesk.layout, layout);
  assert.deepEqual(plugin.hostData.other, { untouched: true });
});

test("trend previews use escaped local Chinese highlights and only save an explicit pause", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const html = () => (desk.cards.get(3) || desk.cards.get(7)).deskHTML;
  assert.match(html(), /探索热门开源项目/);
  assert.match(html(), /data-action="trendSetup"/);
  const before = structuredClone(plugin.hostData);
  const github = {
    day: desk.day, count: 7, preview: [{ title: "raw title", id: "example/project" }],
    overview: { lead: "中文导读", insights: [{ text: "更多观察" }] },
    digest: { items: [{ headline: "中文导读" }, { headline: "本地索引 <img src=x>" }, { headline: "英文 & 中文" }] }
  };
  plugin.trends = { state: { folder: "Daily", github }, busy: true, stage: "正在生成要点" };
  desk.board();
  assert.match(html(), /data-action="trendOpen" data-id="github"/);
  assert.match(html(), /data-action="trendHub" data-id="ai"/);
  assert.match(html(), /正在生成要点/);
  assert.match(html(), /本地索引 &lt;img src=x&gt;/);
  assert.match(html(), /英文 &amp; 中文/);
  assert.doesNotMatch(html(), /<img|raw title|更多观察/);
  assert.equal(html().match(/class="trendHeadline/g).length, 4);
  assert.deepEqual(plugin.hostData, before);
  const stories = desk.cards.get(3).children[2];
  const body = stories.innerHTML;
  await desk.action("trendPause");
  assert.ok(new DeskStore(plugin).state.trendPaused);
  assert.equal(stories.innerHTML, body);
  assert.equal(desk.data.wind, before.sunDesk.wind !== false);
  await desk.action("trendSwap");
  assert.doesNotMatch(html(), /trendSignal|trendPause/);
  await desk.action("trendSwap");
  assert.ok(desk.data.trendPaused);
  await desk.action("trendPause");
  assert.equal(new DeskStore(plugin).state.trendPaused, false);
});

test("the desk clock only advances visible, unpaused trends outside reading focus", async (t) => {
  const { desk, plugin } = workspace(t);
  await settle();
  const paper = desk.cards.get(3);
  const before = structuredClone(plugin.hostData);
  const stories = {};
  let reading = false;
  paper.querySelector = (selector) => selector === ".trendStories" ? stories : null;
  paper.matches = (selector) => reading && selector.includes(":hover") && selector.includes(":focus-within");
  desk.win.tick();
  for (const [obj, key] of [[desk.motion, "matches"], [desk, "offscreen"], [desk, "page"],
    [desk, "closeGallery"], [desk.dialog, "open"], [desk.data, "trendPaused"]]) {
    const saved = obj[key];
    obj[key] = true;
    desk.tickTrends();
    obj[key] = saved;
  }
  desk.host.ownerDocument.hidden = true;
  desk.syncTrendVisibility();
  desk.tickTrends();
  desk.host.ownerDocument.hidden = false;
  desk.syncTrendVisibility();
  reading = true;
  desk.tickTrends();
  assert.equal(stories.trendSeconds, 1);
  reading = false;
  desk.win.tick();
  assert.equal(stories.trendSeconds, 2);
  assert.deepEqual(plugin.hostData, before);
});

test("feedback and registration share a row on empty and paged cards and in the feedback panel", async (t) => {
  const { desk, tasks, plugin } = workspace(t);
  await plugin.deskStore.change((s) => { s.waiting = []; });
  await settle();
  const checkSummary = () => {
    const html = desk.cards.get(1).deskHTML;
    assert.match(html, /class="waitSummary"><button [^>]*data-id="waiting"[^>]*>.*?等待反馈.*?<\/button><button [^>]*data-action="addWait"[^>]*aria-label="登记等待反馈"/);
    assert.equal(html.match(/data-action="addWait"/g).length, 1);
    return html;
  };
  assert.doesNotMatch(checkSummary(), /class="waiting"/);
  let register;
  desk.form = (title, fields, save) => {
    assert.equal(title, "登记等待反馈");
    register = save;
  };
  await desk.action("addWait");
  await register({ text: "确认时间", since: desk.day, due: desk.day });
  await settle();
  assert.match(checkSummary(), /class="waiting".*确认时间/);

  tasks.text += Array.from({ length: 6 }, (_, i) => "- [ ] 事项 " + i + "\n").join("");
  await plugin.deskStore.change((s) => { s.layout.find((c) => c.id === 1).size = "S"; });
  await settle();
  assert.match(checkSummary(), /class="taskPager"/);
  await desk.action("tasks", "waiting");
  const panel = desk.$("modalContent").innerHTML;
  assert.match(panel, /class="waitActions"><button [^>]*>等待反馈 1<\/button><button [^>]*data-action="addWait"/);
  assert.equal(panel.match(/class="options"/g).length, 1);
  assert.match(panel, /确认时间/);
});

test("all paper sizes page the checklist and check off the correct sorted task", async (t) => {
  const { desk, tasks, plugin } = workspace(t);
  tasks.text = "## " + desk.day + "\n" + [
    "- [x] 已交报告", "- [ ] 修改实验记录", "- [ ] 跑第二组实验", "- [x] 配置环境",
    "- [ ] 读文献", "- [ ] 联系导师", "- [ ] 提交申请", "- [ ] 准备<汇报> ^slides"
  ].join("\n") + "\n";
  desk.refresh();
  await settle();
  const html = () => desk.cards.get(1).deskHTML;
  const ids = () => [...html().matchAll(/data-action="task" data-id="([^"]+)"/g)].map((m) => m[1]);
  const before = tasks.text;
  for (const size of ["S", "M", "L"]) {
    await plugin.deskStore.change((s) => { s.layout.find((c) => c.id === 1).size = size; });
    await settle();
    assert.deepEqual(ids(), ["1", "2", "4", "5", "6"]);
    assert.match(html(), /class="taskQueue"[^>]*--task-rows:5/);
    assert.match(html(), /class="counter taskAll"[^>]*查看全部 8 条待办/);
    await desk.action("taskNext");
    assert.deepEqual(ids(), ["7", "0", "3"]);
    assert.match(html(), /准备&lt;汇报&gt;/);
    assert.doesNotMatch(html(), /\^slides|<汇报>/);
    assert.match(html(), /等待反馈/);
    assert.match(html(), /id="timerText"/);
    await desk.action("taskPrev");
  }
  assert.equal(tasks.text, before);
  await desk.action("taskNext");
  await desk.action("task", ids()[0]);
  await settle();
  assert.equal(tasks.text, before.replace("[ ] 准备", "[x] 准备"));
  assert.deepEqual(ids(), ["0", "3", "7"]);
  await desk.action("taskPrev");
  assert.deepEqual(ids(), ["1", "2", "4", "5", "6"]);
  await desk.action("tasks");
  assert.equal(desk.$("modalContent").innerHTML.match(/class="taskRow"/g).length, 8);
});

test("today's pinned task appears once and an external focus does not consume any of the five rows", async (t) => {
  const { desk, tasks, note, view } = workspace(t);
  tasks.text = "## " + desk.day + "\n" +
    Array.from({ length: 5 }, (_, i) => "- [ ] 待办 " + i + "\n").join("");
  desk.refresh();
  await settle();
  const html = () => desk.cards.get(1).deskHTML;
  const queueIds = () => [...html().split('class="taskQueue"')[1].matchAll(/data-action="task" data-id="(\d+)"/g)]
    .map((m) => m[1]);
  assert.deepEqual(queueIds(), ["0", "1", "2", "3", "4"]);
  assert.doesNotMatch(html(), /data-action="taskNext"/);
  await view.addTodoItem("优先处理");
  desk.refresh();
  await settle();
  await desk.pick(tasks.path, desk.tasks[0]);
  await settle();
  assert.match(html(), /class="chosen".*data-id="focus"/);
  assert.deepEqual(queueIds(), ["1", "2", "3", "4", "5"]);
  assert.equal(html().match(/<span>优先处理<\/span>/g).length, 1);
  note.text = "项目记录";
  desk.app.vault.cachedRead = desk.app.vault.read;
  await desk.pick(note.path, null, "项目重点");
  await settle();
  assert.match(html(), /<span>项目重点<\/span>/);
  assert.deepEqual(queueIds(), ["0", "1", "2", "3", "4"]);
  assert.match(html(), /class="counter taskAll"[^>]*查看全部 6 条待办/);
  await desk.action("taskNext");
  assert.deepEqual(queueIds(), ["5"]);
  assert.match(html(), /<span>项目重点<\/span>/);
});

test("midnight keeps pending, completed, future and undated tasks and the selected focus", async (t) => {
  const { desk, tasks, plugin } = workspace(t);
  const yesterday = localDay(Date.now(), -1);
  const original = tasks.text = "- [ ] 无日期条目\n" + tasks.text +
    "## " + localDay(Date.now(), 1) + "\n- [ ] 明天处理\n- [x] 已完成\n";
  desk.refresh();
  await settle();
  const expected = ["明天处理", "已完成", "Today ^one", "Yesterday", "无日期条目"];
  assert.deepEqual(desk.tasks.map((x) => x.text), expected);
  await desk.pick(tasks.path, desk.tasks[3]);
  await plugin.deskStore.change((s) => { s.focus.day = yesterday; });
  await settle();
  desk.day = desk.store.day = yesterday;
  await desk.action("tasks");
  const saved = plugin.saved;
  desk.store.tick();
  await settle();
  assert.equal(desk.day, localDay());
  assert.equal(desk.dialog.open, true);
  assert.equal(desk.focus.text, "Yesterday");
  assert.deepEqual(desk.tasks.map((x) => x.text), expected);
  assert.equal(plugin.saved, saved);
  assert.equal(tasks.text, original);
  await desk.toggleTask("2", { closest: () => ({}) });
  await settle();
  assert.equal(tasks.text, original.replace("[ ] Yesterday", "[x] Yesterday"));
  assert.equal(desk.tasks.length, 5);
});

test("manual hide, restore and bulk actions persist without rewriting the note or changing feedback", async (t) => {
  const { desk, tasks, plugin } = workspace(t);
  plugin.settings.todoFile = tasks.path;
  const original = tasks.text += "- [x] 已交\n- [x] 已读\n";
  desk.refresh();
  await settle();
  await desk.pick(tasks.path, desk.tasks[0]);
  await settle();
  await desk.action("hideTask", "0");
  await settle();
  assert.equal(desk.focus, null);
  assert.equal(desk.tasks.length, 3);
  assert.equal(desk.data.waiting.length, 1);
  assert.equal(desk.hiddenTasks[0].text, "Today ^one");
  assert.match(desk.cards.get(1).deskHTML, /查看已隐藏的 1 条待办/);
  const saved = new DeskStore(plugin).state.hiddenTasks;
  assert.equal(saved.length, 1);
  assert.doesNotMatch(JSON.stringify(saved), /Today/);
  const button = { closest: () => ({}), isConnected: true };
  await desk.action("tasks", "hidden");
  await desk.action("restoreTask", "0", button);
  await settle();
  assert.equal(desk.hiddenTasks.length, 0);
  await desk.action("tasks");
  await desk.action("hideDone", "", button);
  await settle();
  assert.deepEqual(desk.hiddenTasks.map((x) => x.text), ["已交", "已读"]);
  await desk.action("tasks", "hidden");
  await desk.action("restoreTasks", "", button);
  await settle();
  assert.equal(desk.tasks.length, 4);
  assert.deepEqual(new DeskStore(plugin).state.hiddenTasks, []);
  assert.equal(tasks.text, original);
});

test("yesterday's focus survives new tasks, rejects duplicates and never moves to today's section", async (t) => {
  const { desk, tasks, plugin } = workspace(t);
  await settle();
  const original = tasks.text;
  await desk.pick(tasks.path, desk.items[0]);
  await settle();
  assert.equal(tasks.text, original);
  assert.equal(desk.focus.text, "Yesterday");
  assert.doesNotMatch(plugin.saved, /Yesterday/);
  const capture = desk.$("capture");
  capture.value = "/t New action";
  capture.oninput({ target: capture });
  await desk.action("capture");
  await settle();
  assert.equal(desk.focus.text, "Yesterday");
  assert.equal(desk.tasks[0].text, "New action");
  assert.equal(capture.value, "");
  const before = tasks.text;
  tasks.text = before.replace("- [ ] Yesterday", "- [ ] Yesterday\n- [ ] Yesterday");
  const duplicate = tasks.text;
  await desk.action("task", "focus");
  await settle();
  assert.equal(tasks.text, duplicate);
  assert.equal(desk.brokenFocus, true);
  tasks.text = before;
  desk.refresh();
  await settle();
  await desk.action("task", "focus");
  await settle();
  assert.equal(tasks.text, before.replace("[ ] Yesterday", "[x] Yesterday"));
  assert.equal(desk.focus.done, true);
});

test("energy, reflection and timer update in place and closing the desk invalidates late reads", async (t) => {
  const { desk, view, plugin } = workspace(t);
  await settle();
  const card = desk.cards.get(1);
  await desk.action("energy", "4");
  const mood = desk.$("mood");
  mood.value = "<test> reflection";
  mood.oninput({ target: mood });
  await desk.action("mood");
  await desk.action("start");
  assert.ok(desk.store.state.timer.end > 0);
  await desk.action("reset");
  await settle();
  assert.equal(desk.$("timerText").textContent, "25:00");
  assert.equal(desk.store.state.energy[desk.day], 4);
  assert.match(desk.$("events").innerHTML, /&lt;test&gt; reflection/);
  assert.equal(desk.cards.get(1), card);
  assert.equal(desk.wind.attachments, 1);
  let resolve;
  view.getRecentCards = () => new Promise((done) => { resolve = done; });
  desk.refresh();
  desk.destroy();
  resolve([]);
  await settle();
  assert.equal(desk.cards.size, 0);
  assert.equal(desk.wind.stopped, true);
  assert.equal(desk.win.tick, null);
  assert.equal(desk.resize.disconnected, true);
  assert.equal(plugin.deskStore.listeners.size, 0);
});

test("an already visible task dialog cannot act on a newly inserted row", async (t) => {
  const { desk, tasks } = workspace(t);
  await settle();
  desk.modal = () => {};
  desk.tasksPanel();
  const button = { closest: () => ({}) };
  const day = desk.day;
  tasks.text = todoAddLine(tasks.text, day, "New first row");
  desk.refresh();
  await settle();
  assert.equal(desk.tasks[0].text, "New first row");
  await desk.toggleTask("0", button);
  assert.match(tasks.text, /- \[ \] New first row\n- \[x\] Today \^one/);
  desk.tasksPanel();
  desk.taskSnapshot.path = "Other.md";
  const before = tasks.text;
  await assert.rejects(desk.toggleTask("0", button));
  assert.equal(tasks.text, before);
});

