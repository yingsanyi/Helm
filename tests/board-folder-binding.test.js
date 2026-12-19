const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { boundPath, saveBinding } = require("../src/helm-folder-bindings.js");

class TFile {}
class TFolder {}
class Stub {}
const obsidian = {
  TFile, TFolder, Plugin: Stub, PluginSettingTab: Stub, ItemView: Stub, TextFileView: Stub,
  Modal: Stub, FuzzySuggestModal: Stub, Notice: Stub
};

function load(filename, extra = "") {
  const source = fs.readFileSync(require.resolve(filename), "utf8");
  const module = { exports: {} };
  const localRequire = (id) => id === "obsidian" ? obsidian : require(id);
  new Function("module", "require", source + "\n" + extra)(module, localRequire);
  return module.exports;
}
const { default: Board, BoardGalleryView, BoardView } = load("../vendor/helm-board-core.js",
  "Object.assign(module.exports, { BoardGalleryView, BoardView });");
const { HelmGalleryPanel } = load("../src/helm-gallery.js");

async function fixture(settings) {
  const board = new Board();
  const files = new Map();
  const folders = {};
  const prompts = [];
  const writes = [];
  const reads = [];
  const opened = [];
  const addFolder = (path) => files.set(path, Object.assign(new TFolder(), { path, children: [] }));
  function addFile(path, text = "{}") {
    const name = path.split("/").pop();
    const file = Object.assign(new TFile(), {
      path, text, name, extension: name.split(".").pop(), basename: name.replace(/\.[^.]+$/, ""),
      stat: { mtime: 1, ctime: 1 }, parent: files.get(path.slice(0, path.lastIndexOf("/")))
    });
    files.set(path, file);
    return file;
  }
  const folderPath = (id) => files.get(folders[id]) instanceof TFolder ? folders[id] : "";
  board.helmHost = {
    canvasFolderPath: () => folderPath("canvas"),
    cardFolderPath: () => folderPath("cards"),
    async ensureModuleFolder(id) {
      if (folderPath(id)) return folders[id];
      prompts.push(id);
      return null;
    }
  };
  board.loadData = async () => settings;
  board.app = {
    vault: {
      getAbstractFileByPath: (path) => files.get(path),
      getFiles: () => [...files.values()].filter((file) => file instanceof TFile),
      adapter: { exists: async (path) => files.has(path) },
      read: async (file) => { reads.push(file.path); return file.text; },
      cachedRead: async (file) => file.text,
      createFolder: async (path) => { writes.push(path); addFolder(path); },
      create: async (path, text) => { writes.push(path); return addFile(path, text); },
      modify: async (file) => writes.push(file.path),
      process: async (file, edit) => { file.text = edit(file.text); writes.push(file.path); }
    },
    workspace: {
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: (file) => opened.push(file.path) }),
      revealLeaf() {}
    }
  };
  await board.loadSettings();
  const gallery = new BoardGalleryView(null, board);
  const view = new BoardView(null, board);
  gallery.app = view.app = board.app;
  const galleries = [gallery, new HelmGalleryPanel(board.app, board)];
  return { board, galleries, view, files, folders, prompts, reads, writes, opened, addFolder, addFile };
}

test("unbound board commands and restored galleries never read the whole vault or create default folders", async () => {
  const { board, galleries, prompts, reads, writes, opened, addFile, addFolder } = await fixture();
  addFolder("白板");
  addFile("白板/原图.helm");
  assert.equal(board.settings.helm.boardFolder, "");
  await board.openBoardGallery();
  await board.createBoard();
  await board.createGalleryBoard();
  await board.createGalleryBoardIn("过期/分组");
  for (const gallery of galleries) {
    await gallery.loadItems();
    assert.deepEqual(gallery.items, []);
    await gallery.createGroupFolder("", "未绑定");
  }
  assert.deepEqual(prompts, Array(4).fill("canvas"));
  assert.deepEqual(reads, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(opened, []);
  await board.openBoardFile("白板/原图.helm");
  assert.deepEqual(opened, ["白板/原图.helm"]);
});

test("board creation and both galleries follow the current folder and reject stale group actions", async () => {
  const { board, galleries, files, folders, writes, opened, addFile, addFolder } =
    await fixture({ workbench: { boardFolder: "旧画布" }, boardFolder: "旧笔记" });
  assert.equal(board.settings.helm.boardFolder, "旧画布");
  assert.equal(board.helmFolder, "");
  for (const path of ["旧画布", "资料/图", "资料/图/分组"]) addFolder(path);
  addFile("旧画布/旧图.helm");
  addFile("资料/图片/无关.helm");
  folders.canvas = "旧画布";
  for (const gallery of galleries) {
    await gallery.loadItems();
    assert.deepEqual(gallery.items.map((item) => item.title), ["旧图"]);
    gallery.selected.add("旧画布/旧图.helm");
  }
  folders.canvas = "资料/图";
  await board.createBoard();
  await board.createGalleryBoard();
  await board.createGalleryBoardIn("资料/图/分组");
  await board.createGalleryBoardIn("旧画布");
  await board.createGalleryBoardIn("资料/图/../其他");
  assert.deepEqual(writes, ["资料/图/未命名.helm", "资料/图/未命名 1.helm", "资料/图/分组/未命名.helm"]);
  assert.deepEqual(opened, writes);
  for (const gallery of galleries) {
    await gallery.loadItems();
    assert.deepEqual(gallery.items.map((item) => item.file.path), writes);
    assert.equal(gallery.selected.size, 0);
    await gallery.createGroupFolder("旧画布", "过期");
    await gallery.createGroupFolder("资料/图", "..");
  }
  files.delete("资料/图");
  await board.createBoard();
  assert.equal(writes.length, 3);
  assert.ok(files.has("旧画布/旧图.helm"));
});

test("first use writes to the confirmed path and an in-flight operation cannot write after rebinding", async () => {
  const { board, writes, addFolder } = await fixture();
  addFolder("更换");
  const host = board.helmHost;
  Object.assign(host, {
    app: board.app,
    childPlugins: { "helm-board": board },
    settings: { folderBindings: {} },
    persistSettings: async () => {},
    canvasFolderPath: () => boundPath(host, "canvas") || "",
    ensureModuleFolder(id, change) {
      if (change) return saveBinding(host, id, { folder: "更换", create: false });
      return boundPath(host, id) || saveBinding(host, id, { folder: "新建/草图", create: true });
    }
  });
  await board.createBoard();
  assert.equal(board.settings.helm.boardFolder, "新建/草图");
  board.app.vault.adapter.exists = async () => {
    await board.ensureBoardFolder(true);
    return false;
  };
  await board.createBoard();
  assert.equal(board.helmFolder, "更换");
  assert.equal(board.settings.helm.boardFolder, "更换");
  assert.deepEqual(writes, ["新建", "新建/草图", "新建/草图/未命名.helm"]);
});

test("cancelled conversions preserve the original node and new notes use the work folder", async () => {
  const { view, folders, prompts, writes, addFolder, addFile } = await fixture({ boardFolder: "旧笔记" });
  const node = { type: "text", id: "1", text: "保留" };
  view.nodeMap.set(node.id, node);
  await view.convertToCard(node);
  await view.convertToNote(node);
  assert.deepEqual(prompts, ["cards", "work"]);
  assert.deepEqual(writes, []);
  assert.equal(view.nodeMap.get(node.id), node);
  folders.work = "工作/笔记";
  addFolder(folders.work);
  const original = addFile("工作/笔记/未命名.md", "来源：保留");
  view.addFileNode = async (path) => assert.equal(path, "工作/笔记/未命名 1.md");
  await view.applyInsert({ kind: "note" }, {});
  assert.deepEqual(writes, ["工作/笔记/未命名 1.md"]);
  assert.equal(original.text, "来源：保留");
});

test("board card previews reuse old embeds without overwriting unrelated notes", async () => {
  const { view, folders, writes, opened, addFile, addFolder } = await fixture();
  const source = addFile("卡片/2026-12.md");
  addFile("2026-12-one.md", "![[卡片/2026-12#^one]]");
  await view.openCardView({ file: source.path, blockId: "one" });
  addFile("2026-12-two.md", "另一篇笔记");
  await view.openCardView({ file: source.path, blockId: "two" });
  assert.deepEqual(writes, []);
  folders.work = "工作";
  addFolder(folders.work);
  await view.openCardView({ file: source.path, blockId: "two" });
  assert.deepEqual(writes, ["工作/2026-12-two.md"]);
  assert.deepEqual(opened, ["2026-12-one.md", "工作/2026-12-two.md"]);
});

test("text converted on a board appends to the bound monthly card file and preserves earlier entries", async () => {
  const { view, folders, writes, files, addFolder, addFile } = await fixture({ cardFolder: "旧设置" });
  folders.cards = "资料/想法";
  addFolder(folders.cards);
  const original = "## 2020-01-01\n- 09:00 旧条目 ^old\n";
  view.app.vault.getAbstractFileByPath = (path) => files.get(path) || addFile(path, original);
  for (const key of ["detachNodeElement", "paintSelection", "updateHint", "pushHistory", "updateToolbar"]) {
    view[key] = () => {};
  }
  const node = { type: "text", id: "example", text: "新条目" };
  view.nodeMap.set(node.id, node);
  let inserted;
  view.addCardNodeAt = async (file, id) => (inserted = { file, id });
  await view.convertToCard(node);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /^资料\/想法\/\d{4}-\d{2}\.md$/);
  assert.equal(inserted.file, writes[0]);
  const text = files.get(inserted.file).text;
  assert.ok(text.includes("旧条目 ^old"));
  assert.ok(text.includes("新条目 ^" + inserted.id));
});
