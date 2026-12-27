const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("module");
const { makeTaskRef } = require("../src/helm-tasks.js");

const originalLoad = Module._load;
let openSchedule, HelmTimelinePanel;
try {
  Module._load = function (request) {
    if (request === "obsidian") return { Notice: class {} };
    return originalLoad.apply(this, arguments);
  };
  ({ openSchedule } = require("../src/helm-desk-schedule.js"));
  ({ HelmTimelinePanel } = require("../src/helm-timeline.js"));
} finally {
  Module._load = originalLoad;
}

const day = "2026-12-17";

function fixture() {
  const file = { path: "Work/Todo.md" };
  const records = new Map();
  const adapter = {
    exists: async (path) => records.has(path),
    read: async (path) => records.get(path),
    write: async (path, text) => records.set(path, text)
  };
  const app = {
    vault: { adapter, getAbstractFileByPath: (path) => path === file.path ? file : null },
    metadataCache: { getFileCache: () => ({}) }
  };
  const plugin = { app, settings: {} };
  const panel = new HelmTimelinePanel(app, plugin, null);
  const messages = [];
  const desk = {
    day, plugin, doc: file, tasks: [],
    view: { timeline: panel, todoFilePath: () => file.path },
    toast: (message) => messages.push(message),
    refresh() {},
    modal(title, html) {
      if (this.el) this.el.isConnected = false;
      const fields = {};
      const nodes = { form: { elements: { namedItem: (name) => fields[name] ||= { focus() {}, value: "" } } } };
      this.el = { title, html, isConnected: true, querySelector: (selector) => nodes[selector] ||= {} };
      return this.el;
    }
  };
  panel.hostView = desk.view;
  desk.view.loadTodoState = async () => ({ day: desk.day, path: desk.doc.path, items: desk.tasks });
  function click(plan, index = "") {
    return desk.el.onclick({ target: { closest: () => ({ dataset: { plan, index } }) } });
  }
  function submit(title, startTime, endTime = "", category = "focus") {
    const form = desk.el.querySelector("form");
    for (const [name, value] of Object.entries({ title, startTime, endTime, category })) {
      form.elements.namedItem(name).value = value;
    }
    return form.onsubmit({ preventDefault() {} });
  }
  return { desk, panel, records, messages, click, submit, adapter };
}

test("schedule modal navigates days, validates edits, escapes values and persists independent blocks", async () => {
  const { desk, panel, records, messages, click, submit } = fixture();
  await openSchedule(desk);
  click("prev");
  assert.match(desk.el.html, /昨天/);
  click("today");
  click("next");
  assert.match(desk.el.html, /明天/);
  click("new");
  await submit("meeting", "15:10", "15:00");
  assert.match(messages.at(-1), /结束时间/);
  assert.equal(records.size, 0);
  await submit('Review <img src=x> "draft"', "15:10", "16:00", "meeting");
  assert.ok(!desk.el.html.includes("<img"));
  assert.match(desk.el.html, /&lt;img/);
  const nextDay = "2026-12-18";
  const blocks = () => panel.scheduleStore.days[nextDay];
  assert.equal(blocks()[0].category, "meeting");
  assert.equal(blocks()[0].startTime, "15:10");
  click("edit", "0");
  assert.match(desk.el.html, /&quot;draft&quot;/);
  await submit("Revised", "16:00");
  assert.equal(blocks()[0].endTime, "");
  await click("toggle", "0");
  assert.equal(blocks()[0].done, true);
  const saved = JSON.parse(records.get(panel.getScheduleFilePath()));
  assert.deepEqual(saved.days[nextDay], blocks());
  click("remove", "0");
  assert.equal(blocks().length, 1);
  await desk.el.querySelector("[data-plan=confirm]").onclick();
  assert.equal(blocks(), undefined);
});

test("publication shortcuts validate stale entries and leave the ordinary schedule untouched", async () => {
  const { desk, click, panel, records, messages } = fixture();
  const plans = [{ id: "p1", title: "演示 <draft>", scheduledAt: day + "T15:35" }];
  desk.plugin.social = { plans: date => date === day ? plans : [] };
  let focused, closed = false;
  desk.close = () => { closed = true; };
  desk.view.openSocial = options => { focused = options; };
  await openSchedule(desk);
  assert.match(desk.el.html, /社媒待发 · 1.*演示 &lt;draft&gt;.*15:35/);
  click("next");
  assert.doesNotMatch(desk.el.html, /社媒待发/);
  click("today");
  click("social", "0");
  assert.deepEqual(focused, { page: "publish", focusId: "p1" });
  assert.equal(closed, true);
  await openSchedule(desk);
  desk.plugin.social = null;
  click("social", "0");
  assert.match(messages.at(-1), /发布安排已变化/);
  assert.doesNotMatch(desk.el.html, /演示/);
  assert.equal(records.size, 0);
  assert.deepEqual(panel.scheduleStore.days, {});
});

test("a calendar day opens the requested date and notifies only live calendars after successful persistence", async () => {
  const { desk, panel, click, submit, adapter } = fixture();
  const peer = new HelmTimelinePanel(desk.plugin.app, desk.plugin, null);
  const days = [];
  const unsubscribe = peer.onScheduleSaved((saved) => days.push(Object.keys(saved.days)));
  await openSchedule(desk, "2027-02-29");
  assert(!desk.el);
  const selected = "2028-02-29";
  await openSchedule(desk, selected);
  click("new");
  await submit("闰日", "13:15", "14:15");
  assert.deepEqual(days, [[selected]]);
  assert.equal(peer.scheduleStore.days[selected][0].title, "闰日");
  const write = adapter.write;
  adapter.write = async () => { throw Error("offline"); };
  click("new");
  await submit("失败", "15:00", "16:00");
  assert.equal(days.length, 1);
  assert.equal(peer.scheduleStore.days[selected].length, 1);
  unsubscribe();
  adapter.write = write;
  await panel.saveScheduleStore();
  assert.equal(days.length, 1);
});

test("task scheduling uses the task reference, does not alter the task and does not inflate focus time", async () => {
  const { desk, panel, click, submit } = fixture();
  desk.tasks = [
    { text: "Review ^one", day, done: false },
    { text: "Review ^two", day, done: false },
    { text: "Already done", day, done: true }
  ];
  await openSchedule(desk);
  assert.equal(desk.el.html.match(/data-plan="task"/g).length, 2);
  assert.doesNotMatch(desk.el.html, /Already done/);
  click("task", "1");
  await submit("Read again", "10:00", "11:00");
  assert.equal(desk.el.html.match(/data-plan="task"/g).length, 1);
  await click("toggle", "0");
  assert.equal(panel.scheduleStore.days[day][0].done, true);
  assert.equal(desk.tasks[1].done, false);
  assert.equal(desk.tasks[1].text, "Review ^two");
  const other = new HelmTimelinePanel(desk.plugin.app, desk.plugin, null);
  assert.equal(await other.ensureScheduleLoaded(), true);
  assert.deepEqual(other.scheduleStore, panel.scheduleStore);
  click("task", "0");
  desk.plugin.settings.secureJournalFolder = "Work";
  await submit("suppressed", "12:00");
  assert.equal(panel.scheduleStore.days[day].length, 1);
  assert.doesNotMatch(desk.el.html, /data-plan="task"/);
});

test("today accepts older and undated namesakes without changing existing same-day schedules", async () => {
  const { desk, panel, records, click, submit } = fixture();
  const past = "2026-11-05";
  desk.tasks = [day, past, "undated"].map((source) => ({ text: "Review", day: source, done: false }));
  const existing = {
    id: "legacy", taskKey: makeTaskRef(day, desk.tasks[0]).fingerprint,
    startTime: "08:30", endTime: "", title: "Old title", category: "focus", done: true, createdAt: 123
  };
  const file = panel.getScheduleFilePath();
  records.set(file, JSON.stringify({ version: 1, days: { [day]: [existing] } }));
  await openSchedule(desk);
  assert.equal(desk.el.html.match(/data-plan="task"/g).length, 2);
  assert.match(desk.el.html, /2026-11-05/);
  assert.match(desk.el.html, /无日期/);
  click("prev");
  assert.doesNotMatch(desk.el.html, /data-plan="task"/);
  click("today");
  click("task", "0");
  await submit("Earlier", "10:00");
  assert.equal(desk.el.html.match(/data-plan="task"/g).length, 1);
  assert.match(desk.el.html, /无日期/);
  click("task", "0");
  await submit("Undated", "11:00");
  assert.doesNotMatch(desk.el.html, /data-plan="task"/);
  const saved = JSON.parse(records.get(file));
  assert.deepEqual(Object.keys(saved.days), [day]);
  assert.deepEqual(saved.days[day][0], existing);
  assert.deepEqual(saved.days[day].slice(1).map((block) => block.taskDay), [past, "undated"]);
  assert.equal(desk.tasks.some((task) => task.done), false);
  await panel.loadScheduleStore();
  await openSchedule(desk);
  assert.doesNotMatch(desk.el.html, /data-plan="task"/);
});

test("a stale task form cannot use a matching title from another date or a rebound note", async () => {
  const { desk, panel, records, messages, click, submit } = fixture();
  const prior = { text: "Review", day: "2026-12-16", done: false };
  desk.tasks = [prior, { ...prior, day }];
  await openSchedule(desk);
  click("task", "0");
  desk.tasks = desk.tasks.slice(1);
  await submit("Removed or hidden", "10:00");
  assert.match(messages.pop(), /待办已变化/);
  click("task", "0");
  desk.doc.path = "Other/Todo.md";
  await submit("Rebound", "10:00");
  assert.match(messages.pop(), /待办已变化/);
  assert.equal(records.size, 0);
  assert.deepEqual(panel.scheduleStore.days, {});
});

test("malformed storage is never overwritten and a failed save keeps the draft open", async () => {
  const { desk, panel, records, messages, click, submit, adapter } = fixture();
  records.set(panel.getScheduleFilePath(), "{bad json");
  await openSchedule(desk);
  assert.equal(desk.el, undefined);
  assert.match(messages.at(-1), /读取失败/);
  assert.equal(records.get(panel.getScheduleFilePath()), "{bad json");
  records.clear();
  await openSchedule(desk);
  click("new");
  adapter.write = async () => { throw new Error("No space"); };
  await submit("Test", "12:00");
  assert.match(messages.at(-1), /未保存/);
  assert.equal(desk.el.title, "新建排期");
  assert.deepEqual(panel.scheduleStore.days, {});
});

test("a stale schedule form cannot overwrite an edit from another pane", async () => {
  const { desk, panel, messages, click, submit } = fixture();
  await openSchedule(desk);
  click("new");
  const other = new HelmTimelinePanel(desk.plugin.app, desk.plugin, null);
  other.scheduleStore = { version: 1, days: { [day]: [{ id: "other", title: "External", startTime: "10:00", category: "life" }] } };
  await other.saveScheduleStore();
  await submit("Local", "11:00");
  assert.match(messages.at(-1), /其他窗口/);
  assert.equal(panel.scheduleStore.days[day][0].title, "External");
  assert.equal(panel.scheduleStore.days[day].length, 1);
});
