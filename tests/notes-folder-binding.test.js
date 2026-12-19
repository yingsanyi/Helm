const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { saveBinding, boundPath } = require("../src/helm-folder-bindings.js");

class TFile {}
class TFolder {}
class Stub {}
const noop = () => {};
const moment = () => ({
  format: (style) => ({ "YYYY-MM": "2026-12", "YYYY-MM-DD": "2026-12-18", "HH:mm": "09:30" })[style]
});
const obsidian = {
  TFile, TFolder, moment, addIcon: noop, Notice: Stub, Plugin: Stub, ItemView: Stub,
  Modal: Stub, SuggestModal: Stub, PluginSettingTab: Stub
};
const core = { exports: {} };
const source = fs.readFileSync(require.resolve("../vendor/helm-notes-core.js"), "utf8");
new Function("module", "require", "document", source)(core, () => obsidian, {});

async function fixture(settings = null) {
  const notes = new core.exports();
  const files = new Map();
  const prompts = [];
  const writes = [];
  const opened = [];
  const commands = {};
  const addFolder = (path) => files.set(path, Object.assign(new TFolder(), { path, children: [] }));
  const addFile = (path, text) => {
    const name = path.split("/").pop();
    const file = Object.assign(new TFile(), { name, path, text });
    files.set(path, file);
    files.get(path.slice(0, path.lastIndexOf("/"))).children.push(file);
    return file;
  };
  const host = {
    folder: "",
    choice: null,
    cardFolderPath: () => files.has(host.folder) ? host.folder : "",
    async ensureModuleFolder(id, change) {
      prompts.push([id, change]);
      if (host.choice) host.folder = host.choice;
      return host.choice;
    }
  };
  Object.assign(notes, {
    helmHost: host,
    loadData: async () => settings,
    addCommand: (command) => { commands[command.id] = command.callback; },
    registerView: noop, addRibbonIcon: noop, addSettingTab: noop, registerEvent: noop, registerDomEvent: noop,
    currentEditor: () => ({ getSelection: () => "selected" }),
    app: {
      workspace: {
        on: noop, onLayoutReady: noop, getLeavesOfType: () => [],
        getLeaf: () => ({ openFile: (file) => opened.push(file.path) })
      },
      vault: {
        on: noop,
        getAbstractFileByPath: (path) => files.get(path),
        cachedRead: async (file) => file.text,
        createFolder: (path) => writes.push(["mkdir", path]),
        create: async (path, text) => { writes.push(["create", path]); return addFile(path, text); },
        process: async (file, mutate) => { writes.push(["process", file.path]); file.text = mutate(file.text); }
      }
    }
  });
  await notes.onload();
  return { notes, host, files, prompts, writes, opened, commands, addFolder, addFile };
}

test("unbound cards stay idle on startup and cancelled commands never write to the vault", async () => {
  const { notes, prompts, writes, opened, commands, addFolder, addFile } = await fixture();
  addFolder("00-Inbox/速记");
  addFile("00-Inbox/速记/2026-12.md", "## 2026-12-18\n- 09:30 old ^a");
  assert.equal(notes.settings.folderPath, "");
  assert.equal(notes.monthPath(moment()), "");
  assert.deepEqual(await notes.readAllCards(), []);
  await notes.warmCards();
  assert.deepEqual(prompts, []);
  for (const command of ["quick-capture", "open-cards", "insert-card", "capture-selection"]) {
    await commands[command]();
  }
  await notes.openCurrentMonthFile();
  assert.equal(await notes.appendCard("draft"), false);
  assert.deepEqual(prompts, Array(6).fill(["cards", false]));
  assert.deepEqual(opened, []);
  assert.deepEqual(writes, []);
});

test("first capture waits for binding and only creates a monthly file at the selected path", async () => {
  const { notes, host, files, prompts, writes, opened, addFolder } = await fixture();
  addFolder("Notes/Ideas");
  host.choice = "Notes/Ideas";
  assert.equal(await notes.appendCard("text"), true);
  await notes.openCurrentMonthFile();
  assert.deepEqual(prompts, [["cards", false]]);
  assert.deepEqual(opened, ["Notes/Ideas/2026-12.md"]);
  assert.deepEqual(writes, [["create", opened[0]], ["process", opened[0]]]);
  assert.equal((await notes.readAllCards())[0].body, "text");
  await notes.warmCards();
  addFolder("Other");
  host.choice = "Other";
  await notes.folderMenuItems()[0].onClick();
  assert.deepEqual(prompts[1], ["cards", true]);
  assert.deepEqual(notes.suggestCards(""), []);
  assert.deepEqual(await notes.readAllCards(), []);
  files.delete("Other");
  host.choice = null;
  assert.equal(await notes.appendCard("cancel"), false);
  assert.equal(writes.length, 2);
});

test("the empty view offers a binding action without opening a picker during rendering", async () => {
  const { notes, host, prompts, writes, addFolder } = await fixture();
  addFolder("Ideas");
  host.choice = "Ideas";
  const button = {};
  assert.equal(notes.renderFolderPrompt({ createDiv: noop, createEl: () => button }), true);
  assert.deepEqual(prompts, []);
  await button.onclick();
  assert.deepEqual(prompts, [["cards", false]]);
  assert.equal(notes.renderFolderPrompt({}), false);
  assert.deepEqual(writes, []);
});

test("only an explicit creation choice makes folders and a rejected switch keeps the existing binding", async () => {
  const { notes, host, writes, addFolder, addFile } = await fixture();
  Object.assign(host, {
    app: notes.app,
    childPlugins: { "helm-notes": notes },
    settings: { folderBindings: {} },
    persistSettings: async () => {},
    cardFolderPath: () => boundPath(host, "cards") || "",
    ensureModuleFolder: (key) => saveBinding(host, key, { folder: "My/Ideas", create: true })
  });
  notes.app.vault.createFolder = (path) => { writes.push(["mkdir", path]); addFolder(path); };
  assert.equal(await notes.appendCard("first"), true);
  assert.equal(notes.settings.folderPath, "My/Ideas");
  assert.deepEqual(writes, [
    ["mkdir", "My"], ["mkdir", "My/Ideas"], ["create", "My/Ideas/2026-12.md"], ["process", "My/Ideas/2026-12.md"]
  ]);
  addFolder("Archive");
  addFile("Archive/2026-12.md", "# General note");
  await assert.rejects(saveBinding(host, "cards", { folder: "Archive", create: false }), /2026-12.md/);
  assert.equal(host.cardFolderPath(), "My/Ideas");
  assert.equal((await notes.readAllCards())[0].body, "first");
});

test("changing folder while a month is loading discards cards from the previous folder", async () => {
  const { notes, host, addFolder, addFile } = await fixture();
  addFolder("Old");
  addFolder("New");
  addFile("Old/2026-12.md", "## 2026-12-18\n- 09:30 old ^a");
  host.folder = "Old";
  const reading = notes.readAllCards();
  host.folder = "New";
  assert.deepEqual(await reading, []);
});

test("stale trash, orphan and nested paths never create files outside the current card folder", async () => {
  const entry = { uid: "old", filePath: "Old/2026-11.md", date: "2026-11-01" };
  const { notes, host, addFolder, writes } = await fixture({ folderPath: "Old", trash: [entry] });
  addFolder("New");
  host.folder = "New";
  await notes.restoreTrash("old");
  assert.equal(notes.settings.trash.length, 1);
  assert.equal(await notes.restoreOrphan(entry), false);
  assert.equal(await notes.deleteOrphan(entry), false);
  for (const path of ["2026-12.md", "New/Sub/2026-12.md", "New/../2026-12.md", "New/other.md"]) {
    await assert.rejects(notes.ensureFileAt(path));
  }
  assert.deepEqual(writes, []);
});

test("legacy paths remain usable while invalid monthly files prevent new bindings", async () => {
  const { notes, host, addFolder, addFile } = await fixture({ filePath: "Legacy/2026-12.md" });
  addFolder("Legacy");
  assert.equal(notes.settings.folderPath, "Legacy");
  host.folder = notes.settings.folderPath;
  addFile("Legacy/2026-12.md", "## 2026-12-18\n- 09:30 old ^a");
  assert.equal((await notes.readAllCards())[0].body, "old");
  assert.equal((await notes.validateFolderTarget("Legacy")).ok, true);
  addFile("Legacy/2026-11.md", "# General note");
  assert.equal((await notes.validateFolderTarget("Legacy")).ok, false);
  notes.app.vault.cachedRead = async () => { throw new Error("unreadable"); };
  assert.equal((await notes.validateFolderTarget("Legacy")).ok, false);
});
