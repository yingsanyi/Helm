const test = require("node:test");
const assert = require("node:assert/strict");
const { isAiExcludedPath, isAiExcludedSource, stripEncryptedBlocks, stripFrontmatter } = require("../src/privacy-boundary.js");

test("excludes encrypted files, private frontmatter, and configured folders", () => {
  assert.equal(isAiExcludedPath("Journal/diary.md.helm-enc", {}), true);
  assert.equal(isAiExcludedPath("Journal/photo.png.helm-file-enc", {}), true);
  assert.equal(isAiExcludedPath("Journal/private.helm-workspace", {}), true);
  assert.equal(isAiExcludedPath("Journal/diary.md", { helm_private: true }), true);
  assert.equal(isAiExcludedPath("Journal/diary.md", { helm_ai: false }), true);
  assert.equal(isAiExcludedPath("Journal/diary.md", {}, ["Journal"]), true);
  assert.equal(isAiExcludedPath("Journal/diary.md", {}, ["Journal/Private"]), false);
  assert.equal(isAiExcludedPath("Work/plan.md", {}, ["Journal"]), false);
});

test("matches configured folders by path segment without case sensitivity", () => {
  assert.equal(isAiExcludedPath("journal/sub/note.md", {}, ["Journal"]), true);
  assert.equal(isAiExcludedPath("Journalism/note.md", {}, ["Journal"]), false);
  assert.equal(isAiExcludedPath("Journal\\sub\\note.md", {}, ["Journal"]), true);
});

test("treats missing source metadata as private for AI requests", () => {
  assert.equal(isAiExcludedSource("Work/note.md", {}, [], false), true);
  assert.equal(isAiExcludedSource("Work/note.md", {}, [], true), false);
});

test("removes encrypted blocks from AI context and preserves surrounding Markdown", () => {
  const envelope = 'HELM-ENCRYPTED/1\n{"ciphertext":"secret"}';
  const markdown = "Before\n\n```helm-encrypted\n" + envelope + "\n```\n\nAfter";
  const filtered = stripEncryptedBlocks(markdown);
  assert.match(filtered, /Before/);
  assert.match(filtered, /After/);
  assert.match(filtered, /加密内容已从 AI 上下文中排除/);
  assert.doesNotMatch(filtered, /ciphertext|secret|helm-encrypted/);
});

test("fails closed on an unterminated encrypted block and supports CRLF tilde fences", () => {
  assert.equal(stripEncryptedBlocks("Open\n~~~HeLm-EnCrYpTeD\r\nprivate\r\n~~~~~\r\nClose"), "Open\n[加密内容已从 AI 上下文中排除]\r\nClose");
  assert.equal(stripEncryptedBlocks("Open\n```helm-encrypted\nprivate\nmore private"), "Open\n[加密内容已从 AI 上下文中排除]\n");
});

test("preserves ordinary code examples that contain an encrypted fence", () => {
  const example = "```markdown\n```helm-encrypted\nexample only\n```\n```";
  assert.equal(stripEncryptedBlocks(example), example);
});

test("strips YAML frontmatter with LF and CRLF without consuming an unclosed header", () => {
  assert.equal(stripFrontmatter("---\ntitle: private\n---\nBody"), "Body");
  assert.equal(stripFrontmatter("---\r\ntitle: private\r\n---\r\nBody"), "Body");
  assert.equal(stripFrontmatter("---\ntitle: private\nBody"), "---\ntitle: private\nBody");
});


test("social revisions remain hidden from ordinary model inputs before binding or indexing", () => {
  const { isSocialRevision, isAiExcludedPath } = require("../src/privacy-boundary.js");
  const path = "资料/工作/运营记录/hs-session-123.md";
  assert.equal(isSocialRevision(path), true);
  assert.equal(isSocialRevision(path.replaceAll("/", "\\")), true);
  assert.equal(isAiExcludedPath(path, {}), true);
  assert.equal(isAiExcludedPath("挪出的副本.md", { helm_social: 1 }), true);
  assert.equal(isAiExcludedPath("运营记录/学习手记.md", {}), false);
  assert.equal(isAiExcludedPath("日记/hs-card.md", {}), false);
});
