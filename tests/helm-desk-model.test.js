const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DeskStore,
  localDay,
  deskData,
  packRows,
  fitWall,
  defaultLayout,
  normalizeLayout,
  CARDS,
  CARD_GROUPS,
  MAX_CARDS,
  viewData,
  recordAccess,
  remap,
  timerAction,
  SESSION,
  columnCount,
  visibleNote
} = require("../src/helm-desk-model.js");

function fixture() {
  const files = ["A.md", "B.md", "Photos/one.md", "Journal/note.md", "private/test.md", "Board.helm"].map((path) => ({
    path,
    extension: path.split(".").at(-1),
    cache: {}
  }));
  const plugin = {
    settings: { sunPhotoFolder: "Photos", secureJournalFolder: "Journal", privacy: { excludedFolders: ["Private"] } },
    app: {
      vault: { getAbstractFileByPath: (path) => files.find((file) => file.path === path) },
      metadataCache: { getFileCache: (file) => file.cache }
    },
    hostData: { other: { enabled: true } },
    async readHostData() {
      return this.hostData;
    },
    async writeHostData() {
      this.disk = JSON.parse(JSON.stringify(this.hostData));
    }
  };
  return { plugin, files, store: new DeskStore(plugin) };
}

test("all modules, including focus, can change size, move and leave the wall", () => {
  const input = [
    { id: 3, size: "L" },
    { id: 1, size: "S" },
    { id: 4, size: "M" }
  ];
  const layout = normalizeLayout(input);
  assert.deepEqual(layout, input);
  assert.deepEqual(normalizeLayout([]), []);
  assert.deepEqual(normalizeLayout([input[0], input[2]]), [input[0], input[2]]);
  assert.deepEqual(normalizeLayout(null), defaultLayout());
  assert.deepEqual(normalizeLayout([...input, input[1], { id: 7, size: "X" }, { id: -1 }]), [...input, { id: 7, size: "M" }]);
  for (const [width, n] of [
    [594, 1],
    [595, 2],
    [835, 2],
    [836, 3]
  ]) {
    assert.equal(columnCount(width), n);
    const rows = packRows(layout, n);
    assert.deepEqual(
      rows.flat().map((c) => c.id),
      [3, 1, 4]
    );
    assert.ok(rows.every((r) => r.at(-1).span + r.at(-1).col <= n));
  }
  assert.deepEqual(
    packRows(defaultLayout(), 3).map((r) => r.map((c) => c.id)),
    [
      [1, 2, 3],
      [4, 5, 6]
    ]
  );
});

test("the wall fits portrait, split, landscape and ultrawide panes without changing the user's layout", () => {
  const viewports = [[966, 800], [1280, 954], [1920, 640], [3200, 2040], [876, 570], [750, 1060],
    [468, 800], [390, 535], [320, 394], [650, 220], [230, 650]];
  const sizes = ["S", "M", "L"];
  for (let code = 0; code < 3 ** 6; code++) {
    const layout = defaultLayout().map((item, i) => ({
      ...item, size: sizes[Math.floor(code / 3 ** i) % 3]
    }));
    const saved = JSON.stringify(layout);
    for (const [w, h] of viewports) {
      const fit = fitWall(layout, w, h, h + 100);
      assert.ok(fit.scale > 0 && Number.isFinite(fit.scale));
      assert.ok(fit.height / fit.rows.length >= 350);
      assert.ok(fit.width * fit.scale <= w + .01 && fit.height * fit.scale <= h + .01);
      assert.deepEqual(fit.rows.flat().map((card) => card.id), [1, 2, 3, 4, 5, 6]);
      assert.ok(fit.rows.every((row) => row.at(-1).col + row.at(-1).span <= fit.columns));
    }
    assert.equal(JSON.stringify(layout), saved);
  }
  assert.equal(fitWall(defaultLayout(), 966, 800, 900).scale, 1);
  assert.ok(fitWall(defaultLayout(), 3200, 2040, 2160).scale > 1);
  assert.ok(fitWall(defaultLayout(), 966, 800, 900, 20).scale < 1);
  assert.equal(fitWall(defaultLayout(), 390, 535, 720).columns, 2);
  assert.equal(fitWall(defaultLayout(), 966, 520, 620).columns, 3);
  assert.deepEqual(fitWall([], 320, 415, 580).rows, []);
});

test("all twelve presets appear once in the catalog and only six may be committed", async () => {
  const { store, plugin } = fixture();
  const ids = CARD_GROUPS.flatMap((group) => group.ids);
  assert.equal(MAX_CARDS, 6);
  assert.equal(ids.length, 12);
  assert.equal(CARDS[12].title, "社媒运营");
  assert.equal(CARD_GROUPS.length, 4);
  assert.deepEqual(ids.slice().sort((a, b) => a - b), Object.keys(CARDS).map(Number));
  const full = ids.map((id) => ({ id, size: "M" }));
  assert.deepEqual(normalizeLayout(full), full.slice(0, MAX_CARDS));
  for (const invalid of [full, [full[0], full[0]], [{ id: 99, size: "S" }], [{ id: 1, size: "X" }]]) {
    await assert.rejects(store.change((s) => { s.layout = invalid; }), /Invalid card layout/);
  }
  assert.deepEqual(store.state.layout, defaultLayout());
  assert.equal(plugin.disk, undefined);
});

test("legacy alternatives become independent modules once, preserving hidden cards, order and size", async () => {
  const { plugin } = fixture();
  const old = {
    version: 1, thirdCard: "books", fifthCard: "finance", sixthCard: "curve",
    layout: [{ id: 1, size: "M" }, { id: 5, size: "L" }, { id: 6, size: "S" }, { id: 3, size: "M" }]
  };
  plugin.hostData.sunDesk = structuredClone(old);
  const store = new DeskStore(plugin);
  assert.deepEqual(store.state.layout, [
    { id: 1, size: "M" }, { id: 8, size: "L" }, { id: 11, size: "S" }, { id: 7, size: "M" }
  ]);
  assert.deepEqual(plugin.hostData.sunDesk, old);
  assert.equal(deskData({ ...old, sixthCard: "calendar" }).layout[2].id, 9);
  assert.equal(deskData({ ...old, sixthCard: "recent" }).layout[2].id, 10);
  await store.change((s) => { s.layout.push({ id: 3, size: "L" }, { id: 5, size: "S" }); });
  assert.deepEqual(new DeskStore(plugin).state.layout, store.state.layout);
  for (const key of ["thirdCard", "fifthCard", "sixthCard"]) assert(!Object.hasOwn(plugin.disk.sunDesk, key));
});

test("queued updates preserve unrelated plugin data, and a failed save cannot publish a phantom layout", async () => {
  const { store, plugin } = fixture();
  await Promise.all([
    store.change((s) => {
      s.layout.splice(1, 1);
    }),
    store.change((s) => {
      s.rope = "织带";
    })
  ]);
  assert.deepEqual(plugin.disk.other, { enabled: true });
  const previous = structuredClone(store.state);
  assert.equal(previous.layout.length, 5);
  const write = plugin.writeHostData;
  plugin.writeHostData = async () => {
    throw new Error("simulated failure");
  };
  await assert.rejects(
    store.change((s) => {
      s.layout = defaultLayout();
    }),
    /failure/
  );
  assert.deepEqual(store.state, previous);
  assert.deepEqual(plugin.hostData.sunDesk, previous);
  plugin.writeHostData = write;
  await store.change((s) => {
    s.sun = false;
  });
  assert.equal(new DeskStore(plugin).state.sun, false);
  assert.equal(new DeskStore(plugin).state.layout.length, 5);
});

test("access is ordered by a real visit, filters private sources, de-duplicates and survives a rename", async () => {
  const { store, plugin, files } = fixture();
  const [a, b, ...rest] = files;
  assert.ok(rest.every((f) => !visibleNote(plugin, f)));
  for (const file of rest) await store.access(file);
  assert.equal(store.state.recent.length, 0);
  recordAccess(store.state, "A.md", 10000);
  assert.equal(recordAccess(store.state, "A.md", 10200), false);
  b.stat = { mtime: 50000 };
  assert.equal(store.state.recent[0].path, a.path);
  recordAccess(store.state, "B.md", 11000);
  recordAccess(store.state, "A.md", 12000);
  assert.deepEqual(
    store.state.recent.map((r) => r.path),
    ["A.md", "B.md"]
  );
  store.state.hiddenTasks.push({ path: "A.md", ref: { day: localDay(), blockId: "test", fingerprint: "abc" } });
  remap(store.state, "A.md", "C.md");
  assert.equal(store.state.hiddenTasks[0].path, "C.md");
  assert.deepEqual(
    store.state.recent.map((r) => r.path),
    ["C.md", "B.md"]
  );
  assert.ok(store.state.events.every((e) => e.path !== "A.md"));
  remap(store.state, "C.md", "");
  assert.deepEqual(store.state.hiddenTasks, []);
  assert.equal(store.state.recent.length, 1);
});

test("a temporary indexing gap hides project data without deleting it, confirmed private data is removed", async () => {
  const { store, plugin, files } = fixture();
  const file = files[0];
  await store.access(file);
  await store.change((s) => {
    s.projects.push({ path: file.path, phase: 2, logs: ["synthetic log"] });
    s.focus = { day: localDay(), path: file.path, text: "action" };
    s.books.push({ path: file.path });
    s.hiddenTasks.push({ path: file.path, ref: { day: localDay(), blockId: "test", fingerprint: "abc" } });
  });
  file.cache = undefined;
  await store.prune();
  const safe = viewData(plugin, store.state);
  assert.deepEqual(safe.hiddenTasks, []);
  assert.deepEqual([safe.focus, safe.books, safe.projects, safe.events, safe.recent], [null, [], [], [], []]);
  file.cache = {};
  assert.equal(viewData(plugin, store.state).hiddenTasks.length, 1);
  assert.equal(viewData(plugin, store.state).projects[0].logs[0], "synthetic log");
  file.cache = { frontmatter: { helm_private: true } };
  await store.prune();
  assert.doesNotMatch(JSON.stringify(plugin.disk), /synthetic log|A\.md/);
});

test("pauses do not consume the focus clock and two leaves cannot count the same completion twice", async () => {
  const s = deskData(null);
  const now = Date.parse("2026-01-01T23:45:00");
  timerAction(s, "start", now);
  timerAction(s, "start", now + 60000);
  assert.equal(s.timer.remaining, SESSION - 60000);
  assert.equal(timerAction(s, "tick", now + SESSION), false);
  timerAction(s, "start", now + SESSION);
  const end = s.timer.end;
  assert.equal(timerAction(s, "tick", end + 12500), true);
  assert.equal(timerAction(s, "tick", end + 12500), false);
  assert.equal(s.events.length, 1);
  assert.equal(s.events[0].at, end);
  assert.equal(localDay(end), "2026-01-02");
  assert.equal(s.timer.remaining, SESSION);
  const { store } = fixture();
  store.state.timer.end = 10;
  await Promise.all([store.tick(), store.tick()]);
  assert.equal(store.state.events.length, 1);
});

test("an unknown home data version is never overwritten by automatic access logging", async () => {
  const { plugin, files } = fixture();
  const unknown = { version: 50, newFields: ["untouched"] };
  plugin.hostData.sunDesk = unknown;
  const store = new DeskStore(plugin);
  await assert.rejects(store.access(files[0]), /Unsupported desk version/);
  assert.equal(plugin.hostData.sunDesk, unknown);
  assert.equal(plugin.disk, undefined);
});

test("the isolated desk stylesheet contains a complete embedded WebP and no remote assets", () => {
  const css = require("node:fs").readFileSync(require.resolve("../build/helm-desk.css"), "utf8");
  const data = Buffer.from(css.match(/--wall-art:\s*url\("data:image\/webp;base64,([^"]+)/)[1], "base64");
  assert.equal(data.subarray(0, 4).toString(), "RIFF");
  assert.equal(data.subarray(8, 12).toString(), "WEBP");
  assert.equal(data.readUInt32LE(4) + 8, data.length);
  assert.doesNotMatch(css, /url\(["']?https?:|@import\b/);
  assert.match(css, /@container desk \(max-width:\s*1220px\)/);
  assert.match(css, /@container desk \(max-width:\s*1000px\)/);
});

