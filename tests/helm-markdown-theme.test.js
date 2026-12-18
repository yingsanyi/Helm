const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { createLivePreviewExtension } = require("../src/helm-markdown-syntax.js");
const { HelmMarkdownChrome } = require("../src/helm-markdown-tools.js");

test("native Markdown, embedded notes and journals share the current desk palette", () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, "..", "build", name), "utf8");
  const markdown = read("helm-markdown.css");
  const embedded = read("helm-embedded-markdown.css");
  for (const stylesheet of [markdown, embedded]) {
    assert.doesNotMatch(stylesheet, /data-helm-theme="(?:fresh|tech|default)"/);
    assert.doesNotMatch(stylesheet, /--(?:hj|hmd)-(?:paper|text|accent):\s*#/);
  }
  for (const [key, token] of [["paper", "paper"], ["text", "ink"], ["accent", "accent"], ["faint", "muted"]]) {
    assert.ok(markdown.includes("--hmd-" + key + ": var(--helm-" + token));
    assert.ok(embedded.includes("--hj-" + key + ": var(--hmd-" + key + ")"));
  }
  assert.match(embedded, /body\[data-helm-theme\] :is\(\.helm-emb-app, \.helm-journal-app\)/);
  assert.match(markdown, /--background-primary:\s*var\(--hmd-paper\)/);
  assert.match(markdown, /--link-color:\s*var\(--hmd-accent\)/);
  assert.doesNotMatch(markdown, /^body(?!\[data-helm-md-style="both"\]).*\.markdown-source-view/m);
});

function mockLivePreview(plugin) {
  class RangeSetBuilder {
    constructor() {
      this.items = [];
    }
    add(from, to, deco) {
      this.items.push({ from, to, deco });
    }
    finish() {
      return this.items;
    }
  }
  const original = Module._load;
  Module._load = function (request) {
    if (request === "@codemirror/state") return { RangeSetBuilder };
    if (request === "@codemirror/view") return {
      ViewPlugin: { fromClass: (cls) => cls },
      WidgetType: class {},
      Decoration: { line: (x) => x, mark: (x) => x, replace: (x) => x }
    };
    return original.apply(this, arguments);
  };
  try {
    return createLivePreviewExtension(plugin);
  } finally {
    Module._load = original;
  }
}

test("changing Markdown scope clears live decorations immediately and preserves the reader toolbar", () => {
  let style = "both", live = true, friendly = true;
  const plugin = {
    currentMarkdownStyle: () => style,
    isFriendlySyntaxEnabled: () => friendly && style !== "off"
  };
  const chrome = new HelmMarkdownChrome(plugin, {});
  const decorate = (mode) => chrome.shouldDecorateLeaf({ view: { getMode: () => mode, getViewType: () => "markdown" } });
  const line = { text: "##无空格标题", number: 1, from: 0, to: 7 };
  const view = {
    dom: { closest: () => live },
    state: { doc: { lines: 1, line: () => line, lineAt: () => line }, selection: { ranges: [] } },
    visibleRanges: [{ from: 0, to: line.to }]
  };
  const Preview = mockLivePreview(plugin);
  const preview = new Preview(view);
  assert.ok(preview.decorations.length > 0);
  for (const mode of ["reading", "off", "both"]) {
    style = mode;
    preview.update({ view });
    assert.equal(preview.decorations.length > 0, mode === "both");
    assert.equal(decorate("source"), mode === "both");
    assert.equal(decorate("preview"), mode !== "off");
  }
  friendly = false;
  preview.update({ view });
  assert.deepEqual(preview.decorations, []);
  friendly = true;
  live = false;
  preview.update({ view });
  assert.deepEqual(preview.decorations, []);
});
