const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const classes = new Proxy({}, {
  get(target, key) {
    if (!(key in target)) target[key] = class Stub {};
    return target[key];
  }
});
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === "obsidian") return classes;
  return originalLoad.apply(this, arguments);
};
let HelmAiTag;
try {
  HelmAiTag = require("../src/helm-ai-tag.js");
} finally {
  Module._load = originalLoad;
}

function makePanel() {
  const files = new Map([
    ["Work/normal.md", { path: "Work/normal.md" }],
    ["Journal/private.md", { path: "Journal/private.md" }],
    ["Work/encrypted.md.helm-enc", { path: "Work/encrypted.md.helm-enc" }]
  ]);
  const metadata = {
    "Work/normal.md": { frontmatter: {} },
    "Journal/private.md": { frontmatter: { helm_private: true } },
    "Work/encrypted.md.helm-enc": { frontmatter: {} }
  };
  return {
    app: {
      vault: { getAbstractFileByPath: (path) => files.get(path) || null },
      metadataCache: { getFileCache: (file) => metadata[file.path] || null },
      plugins: {
        plugins: {
          helm: { settings: { privacy: { excludedFolders: ["Restricted"] } } }
        }
      }
    }
  };
}

test("AI card requests fail closed for private, unindexed, excluded, and encrypted sources", () => {
  const panel = makePanel();
  const normal = HelmAiTag.safeCardForAi(panel, {
    filePath: "Work/normal.md",
    body: "Visible\n\n```helm-encrypted\nHELM-ENCRYPTED/1\n{\"ciphertext\":\"hidden-payload\"}\n```"
  });
  assert.match(normal.body, /Visible/);
  assert.doesNotMatch(normal.body, /hidden-payload|helm-encrypted/);

  for (const filePath of [
    "Journal/private.md",
    "Work/not-indexed.md",
    "Restricted/secret.md",
    "Work/encrypted.md.helm-enc"
  ]) {
    assert.throws(
      () => HelmAiTag.safeCardForAi(panel, { filePath, body: "must never be sent" }),
      /隐私保护|元数据尚未就绪/
    );
  }

  const safe = HelmAiTag.cardsSafeForAi(panel, [
    { filePath: "Work/normal.md", body: "ordinary" },
    { filePath: "Journal/private.md", body: "private-card" },
    { filePath: "Work/not-indexed.md", body: "unindexed-card" }
  ]);
  assert.deepEqual(safe.map((card) => card.body), ["ordinary"]);
});

test("historical AI examples exclude sources that are private or no longer indexed", () => {
  const panel = makePanel();
  const lines = HelmAiTag.fewShotLines({
    cases: [
      { p: "Work/normal.md", s: "public-sample", t: "写作" },
      { p: "Journal/private.md", s: "private-history", t: "日记" },
      { p: "Work/not-indexed.md", s: "unindexed-history", t: "未知" },
      { p: "Work/encrypted.md.helm-enc", s: "encrypted-history", t: "秘密" }
    ]
  }, panel);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /public-sample/);
  assert.doesNotMatch(lines.join("\n"), /private-history|unindexed-history|encrypted-history/);
});
