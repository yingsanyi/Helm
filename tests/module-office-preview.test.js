const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

function methodBody(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing method marker ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing method boundary ${endMarker}`);
  return source.slice(start, end);
}

test("module page creates its office preview host after clearing old content", () => {
  const render = methodBody("  render() {", "  renderNav(root) {");
  const renderModule = methodBody("  renderModule(el, mod) {", "  // 在模块里新建笔记");

  assert.match(render, /const activeModule = this\.moduleById\(this\.active\);/);
  assert.match(render, /if \(this\.active !== "journal" && !activeModule\) this\.renderOfficePreviewSlot\(scroll\);/);
  assert.match(renderModule, /el\.empty\(\);\s*el\.addClass\("cl-md-scroll"\);\s*this\.renderOfficePreviewSlot\(el\);\s*const page = el\.createDiv/);
});
