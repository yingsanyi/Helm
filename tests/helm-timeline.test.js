const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const { todoList, makeTaskRef } = require("../src/helm-tasks.js");

const root = path.join(__dirname, "..");

function loadTimelineModule() {
  const originalLoad = Module._load;
  const stub = new Proxy(
    {},
    {
      get(target, prop) {
        if (prop === "default") return stub;
        if (!target[prop]) target[prop] = class Stub {};
        return target[prop];
      }
    }
  );
  Module._load = function (request) {
    if (request === "obsidian") return stub;
    return originalLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve("../src/helm-timeline.js")];
    return require("../src/helm-timeline.js");
  } finally {
    Module._load = originalLoad;
  }
}

const tl = loadTimelineModule();

test("normalizeTimelineSettings clamps width and normalizes mode, filter, and collapsed flags", () => {
  assert.deepEqual(tl.normalizeTimelineSettings(null), {
    collapsed: false,
    width: 276,
    mode: "activity",
    filter: "all"
  });
  assert.deepEqual(
    tl.normalizeTimelineSettings({ collapsed: 1, width: 120, mode: "today", filter: "todo" }),
    { collapsed: true, width: 228, mode: "today", filter: "todo" }
  );
  assert.deepEqual(
    tl.normalizeTimelineSettings({ collapsed: false, width: 999, mode: "bad", filter: "bad" }),
    { collapsed: false, width: 380, mode: "activity", filter: "all" }
  );
});

test("shouldAutoHideTimeline yields on embedded notes, office preview, journal, and canvas while staying visible on home/modules", () => {
  assert.equal(tl.shouldAutoHideTimeline({ active: "home" }), false);
  assert.equal(tl.shouldAutoHideTimeline({ active: "inbox" }), false);
  assert.equal(tl.shouldAutoHideTimeline({ active: "notes" }), false);
  assert.equal(tl.shouldAutoHideTimeline({ active: "mod-mypapers" }), false);

  assert.equal(tl.shouldAutoHideTimeline({ active: "home", hasEmbeddedNote: true }), true);
  assert.equal(tl.shouldAutoHideTimeline({ active: "mod-mypapers", hasOfficePreview: true }), true);
  assert.equal(tl.shouldAutoHideTimeline({ active: "journal" }), true);
  assert.equal(tl.shouldAutoHideTimeline({ active: "canvas" }), true);
});

test("parseQuickScheduleInput parses single times, ranges, CJK colons, and fallback slots", () => {
  assert.deepEqual(tl.parseQuickScheduleInput("19:30 整理专利附图", "17:00"), {
    startTime: "19:30",
    endTime: "",
    title: "整理专利附图"
  });
  assert.deepEqual(tl.parseQuickScheduleInput("14:00-15:30 组会评审", "09:00"), {
    startTime: "14:00",
    endTime: "15:30",
    title: "组会评审"
  });
  assert.deepEqual(tl.parseQuickScheduleInput("9：5 晨间阅读", "10:00"), {
    startTime: "09:05",
    endTime: "",
    title: "晨间阅读"
  });
  assert.deepEqual(tl.parseQuickScheduleInput("复盘今日进展", "20:30"), {
    startTime: "20:30",
    endTime: "",
    title: "复盘今日进展"
  });
  assert.equal(tl.parseQuickScheduleInput("   ", "10:00"), null);
});

test("schedule store operations sort blocks chronologically, toggle done, update, delete, and place now marker", () => {
  let store = tl.normalizeScheduleStore(null);
  const day = "2026-12-17";

  const r1 = tl.addScheduleBlock(store, day, { startTime: "16:00", title: "实验验证", category: "focus" });
  store = r1.store;
  const r2 = tl.addScheduleBlock(store, day, { startTime: "09:30", endTime: "11:00", title: "专利撰写", category: "idea" });
  store = r2.store;
  const r3 = tl.addScheduleBlock(store, day, { startTime: "14:00", title: "团队同步", category: "meeting" });
  store = r3.store;

  assert.deepEqual(
    store.days[day].map((b) => b.startTime),
    ["09:30", "14:00", "16:00"]
  );

  // Now marker at 08:00 -> index 0; at 14:30 -> index 2; at 18:00 -> index 3
  assert.equal(tl.computeNowMarkerPosition(store.days[day], 8 * 60), 0);
  assert.equal(tl.computeNowMarkerPosition(store.days[day], 14 * 60 + 30), 2);
  assert.equal(tl.computeNowMarkerPosition(store.days[day], 18 * 60), 3);

  store = tl.toggleScheduleBlock(store, day, r2.block.id);
  assert.equal(store.days[day][0].done, true);

  store = tl.updateScheduleBlock(store, day, r3.block.id, { startTime: "17:30", title: "代码评审" });
  assert.deepEqual(
    store.days[day].map((b) => [b.startTime, b.title]),
    [
      ["09:30", "专利撰写"],
      ["16:00", "实验验证"],
      ["17:30", "代码评审"]
    ]
  );

  store = tl.deleteScheduleBlock(store, day, r1.block.id);
  store = tl.deleteScheduleBlock(store, day, r2.block.id);
  store = tl.deleteScheduleBlock(store, day, r3.block.id);
  assert.equal(store.days[day], undefined);
});

test("buildActivityTimeline aggregates notes, todos, cards, and boards by day while strictly isolating private/encrypted paths", () => {
  const now = new Date(2026, 11, 17, 17, 0, 0).getTime();
  const yest = new Date(2026, 11, 16, 10, 30, 0).getTime();

  const res = tl.buildActivityTimeline({
    nowTs: now,
    secureFolder: "拾光私密",
    excludedFolders: ["Private", "Secret/Sub"],
    notes: [
      { path: "MyPapers/专利/交底书.md", basename: "交底书", stat: { mtime: now - 300000 } },
      { path: "拾光私密/2026-12-17.md", basename: "私密日记", stat: { mtime: now - 60000 } },
      { path: "Private/密码.md", basename: "密码", stat: { mtime: now - 60000 } },
      { path: "Work/加密.helm-enc", basename: "加密", stat: { mtime: now - 60000 } },
      { path: "Daily/复盘.md", basename: "复盘", stat: { mtime: yest } }
    ],
    todos: [
      { text: "核对实施例编号", done: false, line: 3, day: "2026-12-17", order: 0 }
    ],
    cards: [
      { id: "c1", body: "流式阻断屏障的尾窗优化灵感", sortKey: "2026-12-17 15:20", tags: ["灵感"], file: { path: "Cards/2026-12.md" } }
    ],
    boards: [
      { path: "Boards/架构图.helm", basename: "架构图", stat: { mtime: yest + 3600000 } }
    ],
    filter: "all"
  });

  assert.equal(res.counts.note, 2);
  assert.equal(res.counts.todo, 1);
  assert.equal(res.counts.card, 1);
  assert.equal(res.counts.board, 1);
  assert.equal(res.counts.all, 5);

  // 确保私密/加密条目完全未泄漏
  const allTitles = res.groups.flatMap((g) => g.items.map((x) => x.title));
  assert.ok(!allTitles.includes("私密日记"));
  assert.ok(!allTitles.includes("密码"));
  assert.ok(!allTitles.includes("加密"));

  // 按日分组：今天在前，昨天在后
  assert.equal(res.groups.length, 2);
  assert.equal(res.groups[0].dayKey, "2026-12-17");
  assert.equal(res.groups[0].primary, "今天");
  assert.equal(res.groups[0].items.length, 3);
  assert.equal(res.groups[1].dayKey, "2026-12-16");
  assert.equal(res.groups[1].primary, "昨天");
  assert.equal(res.groups[1].items.length, 2);

  // 仅看卡片筛选
  const cardsOnly = tl.buildActivityTimeline({
    nowTs: now,
    notes: [{ path: "Daily/复盘.md", basename: "复盘", stat: { mtime: yest } }],
    cards: [{ id: "c1", body: "灵感记录", sortKey: "2026-12-17 15:20", file: { path: "Cards/2026-12.md" } }],
    filter: "card"
  });
  assert.equal(cardsOnly.totalCount, 1);
  assert.equal(cardsOnly.groups[0].items[0].kind, "card");
});

test("timeline uses the shared task identity and never toggles a stale line", async () => {
  const day = "2026-12-17";
  const path = "Plans/Todo.md";
  const file = { path, extension: "md" };
  const app = {
    vault: { getAbstractFileByPath: (p) => p === path ? file : null },
    metadataCache: { getFileCache: () => ({}) }
  };
  let source = "## 2026-12-17\r\n- [ ] inserted\r\n* [ ] original\r\n";
  const hv = {
    todoFilePath: () => path,
    loadTodoState: async () => ({ path, day, items: [{ line: 1, text: "original", done: false }] }),
    writeTodoDoc: async (mutate, expectedPath) => {
      assert.equal(expectedPath, path);
      const next = mutate(source);
      if (next == null) return false;
      source = next;
      return true;
    }
  };
  const panel = new tl.HelmTimelinePanel(app, { app, settings: {} }, hv);
  const [event] = tl.buildActivityTimeline(await panel.collectActivityData()).groups[0].items;
  await panel.toggleTodoFromTimeline(event);
  assert.equal(source, "## 2026-12-17\r\n- [ ] inserted\r\n* [x] original\r\n");
  await panel.toggleTodoFromTimeline(event);
  assert.match(source, /\* \[x\] original/);
  source = "## 2026-12-17\n- [ ] original\n- [ ] original";
  await panel.toggleTodoFromTimeline(event);
  assert.ok(!source.includes("[x]"));
  source = "## 2026-12-17\n- [ ] original";
  hv.todoFilePath = () => "changed.md";
  await panel.toggleTodoFromTimeline(event);
  assert.ok(!source.includes("[x]"));
});

test("activity keeps source dates and toggles only the selected namesake, omitting undated tasks", async () => {
  const day = "2026-12-17";
  const prior = "2026-11-05";
  const file = { path: "Plans/Todo.md", extension: "md" };
  const app = {
    vault: { getAbstractFileByPath: () => file },
    metadataCache: { getFileCache: () => ({}) }
  };
  const original = "- [ ] No date\n## " + day + "\n- [ ] Review\n## " + prior + "\n- [ ] Review\n";
  const hidden = [];
  let source = original;
  const hv = {
    todoFilePath: () => file.path,
    loadTodoState: async () => ({
      path: file.path, day,
      items: todoList(source, file.path, hidden).visible
    }),
    writeTodoDoc: async (mutate, expectedPath) => {
      assert.equal(expectedPath, file.path);
      const next = mutate(source);
      if (!next) return false;
      source = next;
      return true;
    }
  };
  const panel = new tl.HelmTimelinePanel(app, { app, settings: {} }, hv);
  const data = await panel.collectActivityData();
  assert.deepEqual(data.todos.map((task) => task.day), [day, prior]);
  const result = tl.buildActivityTimeline({ ...data, nowTs: new Date(day + "T12:00:00").getTime() });
  assert.deepEqual(result.groups.map((group) => group.dayKey), [day, prior]);
  const [event] = result.groups[1].items;
  assert.equal(event.todoDay, prior);
  await panel.toggleTodoFromTimeline(event);
  assert.equal(source, original.replace(prior + "\n- [ ]", prior + "\n- [x]"));
  hidden.push({ path: file.path, ref: makeTaskRef(day, { text: "Review" }) });
  const before = source;
  await panel.toggleTodoFromTimeline(result.groups[0].items[0]);
  assert.equal(source, before);
  assert.deepEqual((await panel.collectActivityData()).todos.map((task) => task.day), [prior]);
  assert.equal(tl.buildActivityTimeline({ todos: [
    { day: "undated", text: "Unscheduled" }, { day: "2026-02-30", text: "Invalid" }
  ] }).counts.todo, 0);
});

test("activity collection filters private, excluded and unindexed notes, tasks and cards", async () => {
  const files = ["Public/a.md", "Secret/b.md", "Private.md", "Unknown.md"].map((path) => ({ path, stat: { mtime: 1 } }));
  const app = {
    metadataCache: { getFileCache: (f) => f === files[3] ? null : { frontmatter: { helm_private: f === files[2] } } },
    vault: { getAbstractFileByPath: () => files[2] }
  };
  const host = {
    vaultFiles: () => files,
    getBoardFiles: () => [{ path: "Secret/b.helm", stat: { mtime: 2 } }],
    getRecentCards: async () => files.map((file) => ({ text: "idea", file })),
    todoFilePath: () => files[2].path,
    loadTodoState: async () => ({ path: files[2].path, items: [{ text: "private" }] })
  };
  const panel = new tl.HelmTimelinePanel(app, { app, settings: {}, getPrivacyExcludedFolders: () => ["Secret"] }, host);
  const data = await panel.collectActivityData();
  assert.deepEqual(data.notes, [files[0]]);
  assert.equal(data.cards.length, 1);
  assert.deepEqual(data.todos, []);
  assert.equal(tl.buildActivityTimeline(data).counts.board, 0);
});

test("built styles.css and dist/main.js include right timeline rail and toggle command", () => {
  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const mainBundle = fs.readFileSync(path.join(root, "dist/main.js"), "utf8");

  assert.match(styles, /\.helm-tl-rail\b/);
  assert.match(styles, /\.helm-tl-restore\b/);
  assert.match(styles, /\.helm-tl-nowline\b/);
  assert.match(styles, /\.is-tl-auto-hidden\b/);
  assert.match(mainBundle, /HelmTimelinePanel/);
  assert.match(mainBundle, /toggle-helm-timeline/);
  assert.match(mainBundle, /timeline-schedule\.json/);
});
