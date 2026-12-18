const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const { formatEditorAction } = require("../src/helm-journal-editor.js");

const root = path.join(__dirname, "..");

function loadEmbeddedModule() {
  const originalLoad = Module._load;
  const stub = new Proxy(
    {},
    {
      get(target, prop) {
        if (prop === "default") return stub;
        if (!target[prop]) target[prop] = class Stub {};
        return target[prop];
      }
    }
  );
  Module._load = function (request) {
    if (request === "obsidian") return stub;
    return originalLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve("../src/helm-embedded-markdown.js")];
    return require("../src/helm-embedded-markdown.js");
  } finally {
    Module._load = originalLoad;
  }
}

const embeddedMod = loadEmbeddedModule();

test("extractMarkdownHeadings builds tree TOC while ignoring code fences, math blocks, and Setext dividers", () => {
  const md = [
    "# 总纲",
    "正文一段",
    "---",
    "## 第一章 背景",
    "```python",
    "# 这不是标题",
    "## 也不是标题",
    "```",
    "### 1.1 问题定义",
    "$$",
    "# 公式块内部忽略",
    "$$",
    "##无空格二级标题",
    "#### 细节补充"
  ].join("\n");

  const items = embeddedMod.extractMarkdownHeadings(md, { friendlySyntax: true });
  assert.equal(items.length, 5);
  assert.deepEqual(
    items.map((x) => ({ text: x.text, level: x.level, depth: x.depth, line: x.line, hasChildren: x.hasChildren })),
    [
      { text: "总纲", level: 1, depth: 0, line: 0, hasChildren: true },
      { text: "第一章 背景", level: 2, depth: 1, line: 3, hasChildren: true },
      { text: "1.1 问题定义", level: 3, depth: 2, line: 8, hasChildren: false },
      { text: "无空格二级标题", level: 2, depth: 1, line: 12, hasChildren: true },
      { text: "细节补充", level: 4, depth: 3, line: 13, hasChildren: false }
    ]
  );

  // 关闭友好无空格标题时不识别 ##无空格二级标题
  const strictItems = embeddedMod.extractMarkdownHeadings(md, { friendlySyntax: false });
  assert.equal(strictItems.length, 4);
  assert.ok(!strictItems.some((x) => x.text === "无空格二级标题"));
});

test("sanitizeNoteBasename, countContentChars, and extractInlineTags handle edge cases cleanly", () => {
  assert.equal(embeddedMod.sanitizeNoteBasename("  专利/交底:书?*2026  "), "专利 交底 书 2026");
  assert.equal(embeddedMod.countContentChars("Hello 世界\n  123"), 10);

  const tags = embeddedMod.extractInlineTags(
    [
      "今天整理了 #灵感 和 #论文/方法，忽略 `#行内代码标签`。",
      "```md",
      "#代码块内忽略",
      "```",
      "再加一个 #灵感 重复不计"
    ].join("\n"),
    ["工作台"]
  );
  assert.deepEqual(tags, ["工作台", "灵感", "论文/方法"]);
});

test("formatEditorAction supports general writing headings, strike, inline-code, ordered list, codeblock, and table", () => {
  const h1 = formatEditorAction("标题文本", 0, 0, "h1");
  assert.equal(h1.insert, "# ");

  const switchToH3 = formatEditorAction("## 原二级标题", 4, 4, "h3");
  assert.equal(switchToH3.insert, "### 原二级标题");

  const strike = formatEditorAction("旧内容", 0, 3, "strike");
  assert.equal(strike.insert, "~~旧内容~~");

  const code = formatEditorAction("foo", 0, 3, "inline-code");
  assert.equal(code.insert, "`foo`");

  const ordered = formatEditorAction("第一项\n第二项", 0, 7, "ordered");
  assert.equal(ordered.insert, "1. 第一项\n2. 第二项");

  const block = formatEditorAction("let a = 1;", 0, 10, "codeblock");
  assert.equal(block.insert, "```\nlet a = 1;\n```");

  const tbl = formatEditorAction("", 0, 0, "table");
  assert.match(tbl.insert, /\| 列 1 \| 列 2 \| 列 3 \|/);
});

test("built styles.css and dist/main.js include embedded Markdown workspace and shared TOC sidebar", () => {
  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const mainBundle = fs.readFileSync(path.join(root, "dist/main.js"), "utf8");

  assert.match(styles, /\.helm-emb-app\b/);
  assert.match(styles, /\.helm-emb-toc\b/);
  assert.match(styles, /\.helm-emb-toc\.is-collapsed\b/);
  assert.match(styles, /\.helm-emb-toc button\.helm-emb-toc-link[\s\S]*justify-content:\s*flex-start !important/);
  assert.match(styles, /\.helm-emb-toc \.helm-emb-toc-label\b/);
  assert.match(styles, /\.helm-journal-stage\b/);
  assert.match(styles, /\.helm-emb-reader hr\b/);
  assert.match(styles, /\.helm-je-blank-near-hr\b/);
  assert.match(styles, /\.helm-je-after-hr\b/);
  assert.match(styles, /\.helm-cm-blank-near-hr\b/);
  assert.match(styles, /\.helm-cm-after-hr\b/);
  assert.match(mainBundle, /helm-emb-topbar/);
  assert.match(mainBundle, /helm-journal-stage/);
  assert.match(mainBundle, /createEmbeddedTocSidebar/);

  const mainSrc = fs.readFileSync(path.join(root, "src/main.js"), "utf8");
  const createFn = mainSrc.slice(mainSrc.indexOf("async createNoteInFolder("), mainSrc.indexOf("renderCanvas(el)"));
  assert.match(createFn, /this\.openEmbeddedNote\(file/);
  assert.doesNotMatch(createFn, /getLeaf\(["']tab["']\)\.openFile/);
});
