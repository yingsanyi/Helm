const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const { DeskStore, localDay } = require("../src/helm-desk-model.js");
const { todoAddLine, makeTaskRef, todoScan } = require("../src/helm-tasks.js");

// Keep the real shell, card renderers, dialogs and store. Replace only platform
// imports and the animation clock, so this suite also runs without a browser.
function loadDesk() {
  const load = Module._load;
  try {
    Module._load = function (request) {
      if (request === "obsidian") return { Modal: class {}, Notice: class {} };
      if (request === "../build/helm-desk.css") return fs.readFileSync(require.resolve("../build/helm-desk.css"), "utf8");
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
    matchMedia: () => ({ matches: false }),
    setInterval(fn) { this.tick = fn; return 1; },
    clearInterval() { this.tick = null; },
    clearTimeout() {},
    setTimeout() {}
  };
  const document = { defaultView: win, createElement: (tag) => new Element(tag) };
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.ownerDocument = document;
      this.dataset = {};
      this.children = [];
      this.classes = new Set();
      this.classList = {
        contains: (name) => this.classes.has(name),
        remove: (...names) => names.forEach((name) => this.classes.delete(name)),
        toggle: (name, enabled = !this.classes.has(name)) => enabled ? this.classes.add(name) : this.classes.delete(name)
      };
      this.style = { setProperty() {} };
      this.clientWidth = 1000;
      this.isConnected = true;
    }
    append(node) { this.children.push(node); }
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
      if (selector === ".archive") return { insertAdjacentHTML: (_, html) => { this.link = html; } };
      if (selector === "span" || selector === '[data-action="start"]') return new Element("button");
      return null;
    }
    get innerHTML() { return this.html; }
    set innerHTML(value) {
      this.html = value;
      if (this.tag === "template") {
        const parts = /^<div class="paperTop">([\s\S]*?)<\/div><div class="cardTitle">([\s\S]*?)<\/div><div class="paperBody">([\s\S]*?)<\/div><footer>([\s\S]*)<\/footer>$/.exec(value);
        assert.ok(parts, "each paper has four mountable regions");
        this.content = { children: parts.slice(1).map((html) => Object.assign(new Element("div"), { html })) };
      }
      for (const [, id] of value.matchAll(/\sid="([\w-]+)"/g)) {
        if (!ids.has(id)) ids.set(id, Object.assign(new Element("div"), { id }));
      }
    }
  }
  const shadow = new Element("shadow");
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

test("home mounts six real cards, filters sensitive sources and adapts to pane width", async (t) => {
  const { desk, note } = workspace(t);
  await settle();
  assert.deepEqual([...desk.cards.values()].map((card) => card["aria-label"]),
    ["今日焦点", "科研进度管线", "在读文献架", "灵感拾光", "理财微瞰 & 决策", "继续编辑"]);
  assert.match(desk.$("timeline").link, /data-action="schedule"/);
  assert.match(desk.$("groups").innerHTML, /有待复盘/);
  assert.doesNotMatch(desk.$("events").innerHTML, /private-event/);
  assert.match(desk.cards.get(1).deskHTML, /class="waiting"[^>]*><span>Today<\/span>/);
  assert.match(desk.cards.get(4).deskHTML, /A &lt;b&gt;test&lt;\/b&gt;/);
  assert.doesNotMatch(desk.cards.get(4).deskHTML, /secret/);
  assert.match(desk.cards.get(5).deskHTML, /解锁/);
  assert.doesNotMatch(desk.cards.get(5).deskHTML, /¥|%|复盘日期/);
  assert.match(desk.cards.get(6).deskHTML, /Research/);
  assert.doesNotMatch(desk.cards.get(6).deskHTML, /Journal|Pending/);
  note.meta.frontmatter = { helm_private: true };
  desk.refresh();
  await settle();
  assert.doesNotMatch(desk.cards.get(6).deskHTML, /Research/);
  assert.doesNotMatch(desk.cards.get(4).deskHTML, /test&lt;/);
  for (const [width, columns] of [[836, 3], [835, 2], [595, 2], [594, 1]]) {
    desk.$("surface").clientWidth = width;
    desk.resize.trigger();
    assert.equal(desk.columns, columns);
    assert.equal(desk.cards.size, 6);
  }
  await desk.action("timeline");
  assert.equal(desk.root.classList.contains("showTimeline"), true);
  desk.$("scrim").onclick();
  assert.equal(desk.root.classList.contains("showTimeline"), false);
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
  desk.taskSnapshot.day = localDay(Date.now(), -1);
  const before = tasks.text;
  await assert.rejects(desk.toggleTask("0", button));
  assert.equal(tasks.text, before);
});

