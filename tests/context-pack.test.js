const test = require("node:test");
const assert = require("node:assert/strict");
const { buildContextPack, isSafeMarkdownFile, linkedMarkdownFiles, markdownFilesInFolder } = require("../src/context-pack.js");

function makeApp(files, caches, bodies, resolvedLinks = {}) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return {
    vault: {
      getAbstractFileByPath: (path) => byPath.get(path) || null,
      getMarkdownFiles: () => files.filter((file) => file.extension === "md"),
      cachedRead: async (file) => {
        if (!(file.path in bodies)) throw new Error("missing");
        return bodies[file.path];
      }
    },
    metadataCache: {
      getFileCache: (file) => caches[file.path] || null,
      resolvedLinks
    }
  };
}

test("collects the current note, outgoing links, and backlinks without duplicates", () => {
  const files = [
    { path: "Work/current.md", extension: "md" },
    { path: "Work/next.md", extension: "md" },
    { path: "Journal/ref.md", extension: "md" }
  ];
  const app = makeApp(files, {
    "Work/current.md": {},
    "Work/next.md": {},
    "Journal/ref.md": {}
  }, {}, { "Journal/ref.md": { "Work/current.md": 1 } });
  assert.deepEqual(linkedMarkdownFiles(app, files[0]).map((file) => file.path), ["Work/current.md", "Journal/ref.md"]);
});

test("filters a folder by exact path prefix", () => {
  const files = [
    { path: "Work/a.md", extension: "md" },
    { path: "Work/Sub/b.md", extension: "md" },
    { path: "Workshop/c.md", extension: "md" }
  ];
  const app = makeApp(files, {}, {});
  assert.deepEqual(markdownFilesInFolder(app, "Work").map((file) => file.path), ["Work/a.md", "Work/Sub/b.md"]);
});

test("includes every nested Markdown note when the selected folder is the vault root", () => {
  const files = [
    { path: "A.md", extension: "md" },
    { path: "Journal/2026/entry.md", extension: "md" },
    { path: "Journal-Archive/entry.md", extension: "md" },
    { path: "assets/photo.png", extension: "png" }
  ];
  const app = makeApp(files, {}, {});
  assert.deepEqual(markdownFilesInFolder(app, "").map((file) => file.path), [
    "A.md",
    "Journal-Archive/entry.md",
    "Journal/2026/entry.md"
  ]);
});

test("fails closed for missing metadata, private notes, encrypted files, and excluded folders", () => {
  const files = [
    { path: "Work/normal.md", extension: "md" },
    { path: "Journal/private.md", extension: "md" },
    { path: "Work/unindexed.md", extension: "md" },
    { path: "Journal/locked.md.helm-enc", extension: "helm-enc" }
  ];
  const app = makeApp(files, {
    "Work/normal.md": { frontmatter: {} },
    "Journal/private.md": { frontmatter: { helm_private: true } }
  }, {});
  assert.equal(isSafeMarkdownFile(app, files[0]), true);
  assert.equal(isSafeMarkdownFile(app, files[1]), false);
  assert.equal(isSafeMarkdownFile(app, files[2]), false);
  assert.equal(isSafeMarkdownFile(app, files[0], ["Work"]), false);
  assert.equal(isSafeMarkdownFile(app, files[3]), false);
});

test("builds a local context preview with frontmatter and encrypted blocks removed", async () => {
  const file = { path: "Work/brief.md", extension: "md" };
  const app = makeApp([file], { [file.path]: { frontmatter: {} } }, {
    [file.path]: "---\r\ntitle: hidden\r\n---\r\nVisible\r\n\r\n```helm-encrypted\r\nHELM-ENCRYPTED/1\r\n{\"ciphertext\":\"secret\"}\r\n```\r\nEnd"
  });
  const pack = await buildContextPack(app, [file]);
  assert.equal(pack.sections.length, 1);
  assert.match(pack.markdown, /Visible/);
  assert.match(pack.markdown, /End/);
  assert.doesNotMatch(pack.markdown, /hidden|ciphertext|secret|helm-encrypted/);
});
