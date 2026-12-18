const test = require("node:test");
const assert = require("node:assert/strict");
const { openEditorsMatchSource } = require("../src/secure-file-guards.js");

function leaf(path, value) {
  return { view: { file: { path }, editor: { getValue: () => value } } };
}

test("checks every open editor for the source file and ignores unrelated notes", () => {
  assert.equal(openEditorsMatchSource([], "Journal/a.md", "source"), true);
  assert.equal(openEditorsMatchSource([leaf("Journal/b.md", "draft")], "Journal/a.md", "source"), true);
  assert.equal(
    openEditorsMatchSource([leaf("Journal/a.md", "source"), leaf("Journal/a.md", "source")], "Journal/a.md", "source"),
    true
  );
  assert.equal(
    openEditorsMatchSource([leaf("Journal/a.md", "source"), leaf("Journal/a.md", "unsaved")], "Journal/a.md", "source"),
    false
  );
});

test("fails closed when an open source editor cannot be inspected", () => {
  assert.equal(openEditorsMatchSource([{ view: { file: { path: "Journal/a.md" } } }], "Journal/a.md", "source"), false);
  assert.equal(
    openEditorsMatchSource(
      [{ view: { file: { path: "Journal/a.md" }, editor: { getValue: () => { throw new Error("closed"); } } } }],
      "Journal/a.md",
      "source"
    ),
    false
  );
});
