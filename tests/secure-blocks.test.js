const test = require("node:test");
const assert = require("node:assert/strict");
const {
  findEncryptedBlockAtOffset,
  replaceEditorSelection,
  replaceEncryptedBlock,
  scanEncryptedBlocks,
  wrapEncryptedBlock,
  wrapEncryptedSelection
} = require("../src/secure-blocks.js");

const first = 'HELM-ENCRYPTED/1\n{"ciphertext":"first"}';
const second = 'HELM-ENCRYPTED/1\n{"ciphertext":"second"}';

test("scans encrypted fenced blocks without consuming surrounding Markdown", () => {
  const source = "Before\n\n" + wrapEncryptedBlock(first) + "\n\nAfter";
  const blocks = scanEncryptedBlocks(source);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].envelope, first);
  assert.equal(blocks[0].valid, true);
  assert.equal(source.slice(blocks[0].start, blocks[0].end), wrapEncryptedBlock(first));
  assert.match(source.slice(blocks[0].end), /After/);
});

test("finds a block by cursor offset and replaces only its encrypted payload", () => {
  const source = "Heading\n\n" + wrapEncryptedBlock(first) + "\n\nTail";
  const cursor = source.indexOf("ciphertext");
  const block = findEncryptedBlockAtOffset(source, cursor);
  assert.equal(block.envelope, first);
  const updated = replaceEncryptedBlock(source, first, second);
  assert.equal(updated, "Heading\n\n" + wrapEncryptedBlock(second) + "\n\nTail");
  assert.equal(replaceEncryptedBlock(source, "missing", second), null);
});

test("recognizes malformed or unterminated private fences for fail-closed handling", () => {
  const malformed = "```helm-encrypted\nnot an envelope\n```";
  assert.equal(scanEncryptedBlocks(malformed)[0].valid, false);
  const open = "```helm-encrypted\nHELM-ENCRYPTED/1\nsecret";
  assert.equal(scanEncryptedBlocks(open)[0].closed, false);
  assert.equal(findEncryptedBlockAtOffset(open, open.length - 1).valid, false);
});

test("does not replace duplicated ciphertext blocks ambiguously", () => {
  const source = wrapEncryptedBlock(first) + "\n" + wrapEncryptedBlock(first);
  assert.equal(replaceEncryptedBlock(source, first, second), null);
});

test("replaces an editor selection only when both the selection and document are unchanged", () => {
  let selected = "private text";
  let document = "before private text after";
  let replacement = "";
  const editor = {
    getValue: () => document,
    getRange: () => selected,
    replaceRange: (value) => { replacement = value; }
  };
  assert.equal(replaceEditorSelection(editor, {}, {}, "private text", wrapEncryptedBlock(first), document), true);
  assert.equal(replacement, wrapEncryptedBlock(first));

  document = "changed before private text after";
  replacement = "";
  assert.equal(replaceEditorSelection(editor, {}, {}, "private text", wrapEncryptedBlock(first), "before private text after"), false);
  assert.equal(replacement, "");
  assert.equal(replaceEditorSelection(null, {}, {}, "private text", "ciphertext"), false);
  assert.equal(replaceEditorSelection(editor, {}, {}, "private text", null), false);
});

test("formats encrypted selections as standalone fences with the source line endings", () => {
  const inline = "Before secret after";
  const inlineBlock = wrapEncryptedSelection(inline, { line: 0, ch: 7 }, { line: 0, ch: 13 }, first);
  assert.equal(inline.slice(0, 7) + inlineBlock + inline.slice(13), "Before \n" + wrapEncryptedBlock(first) + "\n after");
  assert.equal(scanEncryptedBlocks(inlineBlock)[0].envelope, first);

  const crlf = "Before\r\nsecret\r\nAfter";
  const crlfBlock = wrapEncryptedSelection(crlf, { line: 1, ch: 0 }, { line: 1, ch: 6 }, first);
  assert.equal(crlfBlock, wrapEncryptedBlock(first, "\r\n"));
  assert.equal(scanEncryptedBlocks(crlfBlock)[0].valid, true);
  assert.equal(wrapEncryptedSelection("abc", { line: 2, ch: 0 }, { line: 2, ch: 0 }, first), null);
});

test("ignores encrypted fence examples nested inside ordinary code fences", () => {
  const source = "```markdown\n```helm-encrypted\nexample only\n```\n```\nReal text";
  assert.deepEqual(scanEncryptedBlocks(source), []);
  assert.equal(findEncryptedBlockAtOffset(source, source.indexOf("example only")), null);
});
