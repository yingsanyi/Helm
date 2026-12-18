const test = require("node:test");
const assert = require("node:assert/strict");
const { DeskProjects } = require("../src/helm-desk-projects.js");
const { DeskStore, PHASES, localDay, radar, readingWeek } = require("../src/helm-desk-model.js");
const { todoScan, makeTaskRef } = require("../src/helm-tasks.js");

function fixture() {
  const files = ["Research", "Methods", "Testing", "Analysis", "Tasks"].map(basename => ({
    basename, path: basename + ".md", extension: "md", meta: {}
  }));
  const app = {
    vault: { getAbstractFileByPath: path => files.find(file => file.path === path) },
    metadataCache: { getFileCache: file => file.meta }
  };
  const plugin = {
    app, settings: {}, hostData: {},
    async readHostData() { return this.hostData; },
    async writeHostData() { this.snapshot = JSON.stringify(this.hostData); }
  };
  const desk = Object.assign(new DeskProjects(), {
    app, plugin, store: new DeskStore(plugin),
    title: path => app.vault.getAbstractFileByPath(path).basename,
    commit: fn => desk.store.change(fn),
    modal(title, html) { this.heading = title; this.html = html; },
    form(title, html, save) { this.modal(title, html); this.save = save; },
    close() { this.html = ""; },
    projectFocus(path) { this.focused = path; },
    pickNote(title, pick) { this.selectNote = pick; }
  });
  return { desk, files, plugin };
}

async function addBook(desk, file) {
  await desk.handleProject("addBook");
  desk.selectNote(file);
  await desk.save({ book: file.basename, kind: "论文", value: "25" });
}

test("project links support stages, deadlines, append-only progress and selecting an original task", async () => {
  const { desk, files, plugin } = fixture();
  await desk.handleProject("addProject");
  desk.selectNote(files[0]);
  const deadline = localDay(Date.now(), 14);
  await desk.save({ phase: PHASES[1], date: deadline });
  const { id } = desk.store.state.projects[0];
  assert.equal(radar(desk.store.state).count, 1);
  assert.match(desk.html, /调整截止日期/);
  await desk.handleProject("phase", id + ":4");
  assert.equal(radar(desk.store.state).count, 0);
  assert.match(desk.html, /已完成/);
  await desk.handleProject("projectPhase", id + ":2");
  await desk.handleProject("deadline", id);
  await assert.rejects(desk.save({ date: "2027-02-29" }), /有效日期/);
  await desk.save({ date: localDay(Date.now(), 15) });
  assert.equal(radar(desk.store.state).count, 0);
  await desk.handleProject("progress");
  await desk.save({ project: id, detail: "<b>test</b>" });
  assert.match(desk.html, /&lt;b&gt;test&lt;\/b&gt;/);
  assert.doesNotMatch(desk.html, /<b>test/);
  await desk.handleProject("newProgress", id);
  await desk.save({ project: id, detail: "second" });
  await desk.handleProject("startProjectFocus", id);
  assert.equal(desk.focused, files[0].path);
  const stored = new DeskStore(plugin).state.projects[0];
  assert.equal(stored.phase, 2);
  assert.deepEqual(stored.logs.map(l => l.text), ["second", "<b>test</b>"]);
  assert.throws(() => desk.linkProject(files[0]), /已经关联/);
  await desk.handleProject("removeProject", id);
  await desk.save({});
  assert.equal(desk.store.state.projects.length, 0);
  assert.equal(files[0].basename, "Research");
});

test("shelf holds three notes, caps shortcut at 100 and counts actual reading time per source", async () => {
  const { desk, files } = fixture();
  for (const file of files.slice(0, 3)) await addBook(desk, file);
  await assert.rejects(desk.handleProject("addBook"), /文献架已满/);
  assert.equal(readingWeek(desk.store.state).count, 0);
  const { id } = desk.store.state.books[0];
  await desk.handleProject("book", id);
  const value = { value: "97" };
  await desk.handleProject("ten", "", { closest: () => ({ elements: { namedItem: () => value } }) });
  assert.equal(value.value, "100");
  const values = { book: "Custom name", kind: "Journal", value: value.value, minutes: "15" };
  await assert.rejects(desk.save({ ...values, value: "101" }), /整数/);
  await desk.save(values);
  await desk.handleProject("book", id);
  await desk.save({ ...values, minutes: "5" });
  const week = readingWeek(desk.store.state);
  assert.equal(week.count, 1);
  assert.equal(week.minutes, 20);
  await desk.handleProject("readLog");
  assert.match(desk.html, /Custom name/);
  await desk.handleProject("removeBook", id);
  await desk.save({});
  await addBook(desk, files[3]);
  assert.equal(desk.store.state.books.length, 3);
  assert.equal(readingWeek(desk.store.state).minutes, 20);
});

test("stale, renamed, removed or private sources never receive a pending edit", async () => {
  const { desk, files } = fixture();
  await addBook(desk, files[0]);
  const { id } = desk.store.state.books[0];
  await desk.handleProject("book", id);
  const edit = { book: "changed", kind: "Book", value: "50", minutes: "20" };
  files[0].meta.frontmatter = { helm_private: true };
  await assert.rejects(desk.save(edit), /不可访问/);
  await desk.handleProject("books");
  assert.doesNotMatch(desk.html, /Research/);
  files[0].meta = {};
  files[0].path = "New.md";
  files[0].basename = "New";
  await desk.store.moved("Research.md", "New.md");
  await assert.rejects(desk.save(edit), /记录已变动/);
  await desk.handleProject("books");
  assert.match(desk.html, /New/);
  await desk.handleProject("book", id);
  await desk.store.moved(files[0].path);
  await assert.rejects(desk.save(edit), /不可访问/);
  assert.equal(desk.store.state.events.length, 0);
  desk.linkProject(files[1]);
  files[1].meta = null;
  await assert.rejects(desk.save({ phase: PHASES[1] }), /不可访问/);
  assert.deepEqual(desk.store.state.projects, []);
});

test("radar uses five days since registration independently of the follow-up date", async () => {
  const { desk } = fixture();
  const inTwoDays = localDay(Date.now(), 2);
  await desk.addWaiting("response", inTwoDays, localDay(Date.now(), -5));
  await desk.addWaiting("later", inTwoDays, localDay(Date.now(), -4));
  await desk.handleProject("radar");
  assert.match(desk.html, /response/);
  assert.doesNotMatch(desk.html, /later/);
  const { id } = desk.store.state.waiting[1];
  await desk.handleProject("editWait", id);
  await desk.save({ text: "new info", due: localDay() });
  await desk.handleProject("wait", id);
  assert.match(desk.html, /new info/);
  await desk.handleProject("resolve", id);
  assert.equal(radar(desk.store.state).count, 0);
  assert.equal(desk.store.state.waiting[1].closed, true);
});

test("linked feedback resolves the original task at display time without persisting its text", async () => {
  const { desk, files, plugin } = fixture();
  const date = localDay();
  desk.doc = { path: files[4].path, text: "## " + date + "\n- [ ] origin-label ^b\n" };
  const ref = makeTaskRef(date, todoScan(desk.doc.text)[0].items[0]);
  const id = "ref";
  await desk.commit(s => s.waiting.push({ id, ref, path: desk.doc.path, due: date, since: date, closed: false }));
  await desk.handleProject("wait", id);
  assert.match(desk.html, /origin-label/);
  await desk.handleProject("editWait", id);
  await desk.save({ text: "origin-label", due: localDay(Date.now(), 1) });
  desk.doc.text += "- [ ] duplicate ^b\n";
  await desk.handleProject("wait", id);
  assert.doesNotMatch(desk.html, /origin-label/);
  await desk.handleProject("resolve", id);
  assert.doesNotMatch(plugin.snapshot, /origin-label/);
});
