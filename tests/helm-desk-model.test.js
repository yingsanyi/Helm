const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DeskStore,
  localDay,
  deskData,
  packRows,
  defaultLayout,
  normalizeLayout,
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

test("desk layout clamps sizes, preserves order and gives the main card exactly one seat", () => {
  const input = [
    { id: 3, size: "L" },
    { id: 1, size: "S" },
    { id: 4, size: "M" }
  ];
  const layout = normalizeLayout(input);
  assert.deepEqual(layout, [{ id: 1, size: "M" }, input[0], input[2]]);
  for (const damaged of [null, [...input, input[1]], [{ id: 2, size: "X" }], [{ id: 7, size: "L" }]]) {
    assert.deepEqual(normalizeLayout(damaged), defaultLayout());
  }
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
      [1, 3, 4]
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
  remap(store.state, "A.md", "C.md");
  assert.deepEqual(
    store.state.recent.map((r) => r.path),
    ["C.md", "B.md"]
  );
  assert.ok(store.state.events.every((e) => e.path !== "A.md"));
  remap(store.state, "C.md", "");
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
  });
  file.cache = undefined;
  await store.prune();
  const safe = viewData(plugin, store.state);
  assert.deepEqual([safe.focus, safe.books, safe.projects, safe.events, safe.recent], [null, [], [], [], []]);
  file.cache = {};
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

