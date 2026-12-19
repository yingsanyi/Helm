const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

global.window = global.window || {};
global.document = global.document || {};
const classes = new Proxy({}, {
  get(target, key) {
    if (!(key in target)) target[key] = class Stub {};
    return target[key];
  }
});
const sourcePath = path.join(__dirname, "../vendor/helm-notes-core.js");
const moduleValue = { exports: {} };
const factory = new Function("module", "exports", "require", "__filename", "__dirname", fs.readFileSync(sourcePath, "utf8"));
factory(moduleValue, moduleValue.exports, (id) => {
  if (id === "obsidian") return classes;
  if (id === "../src/privacy-boundary.js") return require("../src/privacy-boundary.js");
  if (id === "../src/llm-models.js") return require("../src/llm-models.js");
  throw new Error("unexpected require: " + id);
}, sourcePath, path.dirname(sourcePath));

test("normal card reads retain private cards while AI suggestion reads filter them", async () => {
  const plugin = Object.create(moduleValue.exports.prototype);
  const file = { name: "2026-12.md", path: "Cards/2026-12.md" };
  plugin.settings = { strictCardId: true };
  plugin.helmHost = { cardFolderPath: () => "Cards" };
  plugin.listCardFiles = () => [file];
  plugin.app = {
    vault: {
      getAbstractFileByPath: (path) => path === file.path ? file : null,
      cachedRead: async () => "## 2026-12-16\n- 09:00 private card #secret ^card-1"
    },
    metadataCache: { getFileCache: () => ({ frontmatter: { helm_private: true } }) },
    plugins: { plugins: { helm: { settings: { privacy: { excludedFolders: [] } } } } },
    workspace: { getLeavesOfType: () => [] }
  };

  const cards = await plugin.readAllCards();
  assert.equal(cards.length, 1);
  assert.match(cards[0].body, /private card/);
  assert.deepEqual(plugin.filterPrivateCards(cards), []);
  assert.deepEqual(await plugin.cardsForSuggest(), []);
});
