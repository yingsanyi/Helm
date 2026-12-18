const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseDiaryBlocks,
  parseDiaryInlineTokens,
  computeSmartEnter,
  formatEditorAction
} = require("../src/helm-journal-editor.js");

test("parseDiaryBlocks classifies headings, tight HR, quotes, tasks, code fences, math, and tables", () => {
  const lines = [
    "# 标题一",
    "##✨ 无空格标题",
    "上一段正文紧贴分隔线",
    "---",
    "> [!tip] 今日启发",
    "> - [x] 复盘完成",
    "> - 普通引用项",
    "- [ ] 未完成待办",
    "  - 嵌套无序项",
    "1. 第一步",
    "```js",
    "const x = 1;",
    "```",
    "$$",
    "E = mc^2",
    "$$",
    "| 日期 | 状态 |",
    "| :--- | ---: |",
    "| 12-17 | 充沛 |"
  ];

  const { lineMeta, mathBlocks, tableBlocks } = parseDiaryBlocks(lines);

  assert.equal(lineMeta[0].type, "heading");
  assert.equal(lineMeta[0].level, 1);
  assert.equal(lineMeta[0].markerTo, 2);

  assert.equal(lineMeta[1].type, "heading");
  assert.equal(lineMeta[1].level, 2);
  assert.equal(lineMeta[1].markerTo, 2);

  assert.equal(lineMeta[2].type, "paragraph");
  assert.equal(lineMeta[3].type, "hr");

  assert.equal(lineMeta[4].type, "quote");
  assert.equal(lineMeta[4].calloutType, "tip");
  assert.equal(lineMeta[4].calloutTitle, "今日启发");

  assert.equal(lineMeta[5].type, "quote");
  assert.equal(lineMeta[5].inner.type, "task");
  assert.equal(lineMeta[5].inner.checked, true);
  assert.equal(lines[5][lineMeta[5].inner.boxPos], "x");

  assert.equal(lineMeta[6].type, "quote");
  assert.equal(lineMeta[6].inner.type, "ul");

  assert.equal(lineMeta[7].type, "task");
  assert.equal(lineMeta[7].checked, false);
  assert.equal(lines[7][lineMeta[7].boxPos], " ");

  assert.equal(lineMeta[8].type, "ul");
  assert.equal(lineMeta[8].depth, 2);

  assert.equal(lineMeta[9].type, "ol");
  assert.equal(lineMeta[10].type, "code-begin");
  assert.equal(lineMeta[10].lang, "js");
  assert.equal(lineMeta[11].type, "code-line");
  assert.equal(lineMeta[12].type, "code-end");

  assert.equal(mathBlocks.length, 1);
  assert.equal(mathBlocks[0].startLine, 13);
  assert.equal(mathBlocks[0].endLine, 15);
  assert.equal(mathBlocks[0].tex, "E = mc^2");

  assert.equal(tableBlocks.length, 1);
  assert.deepEqual(tableBlocks[0].headers, ["日期", "状态"]);
  assert.deepEqual(tableBlocks[0].alignments, ["left", "right"]);
  assert.equal(tableBlocks[0].rows.length, 1);
  assert.deepEqual(tableBlocks[0].rows[0].cells, ["12-17", "充沛"]);
});

test("parseDiaryInlineTokens produces sorted non-overlapping tokens including CJK bold, math, links, and tags", () => {
  const line = "今天**“重点”**与==高亮==，还有`code`、$a^2+b^2$、[笔记](https://example.com)、[[日记|昨日]]与 #成长复盘";
  const tokens = parseDiaryInlineTokens(line, 0);
  const types = tokens.map((t) => t.type);
  assert.deepEqual(types, ["strong", "mark", "code", "math", "link", "wikilink", "tag"]);

  // 保证严格递增且无任何区间重叠（CM6 Decoration.replace 安全前提）
  for (let i = 1; i < tokens.length; i += 1) {
    assert.ok(tokens[i].start >= tokens[i - 1].end, "tokens must not overlap");
  }

  // 避免将货币数字 "$5 到 $10" 误判为行内公式
  const priceTokens = parseDiaryInlineTokens("花了 $5 到 $10 买咖啡", 0);
  assert.equal(priceTokens.some((t) => t.type === "math"), false);
});

test("computeSmartEnter continues lists, tasks, ordered numbers, and quotes, and exits empty items", () => {
  assert.deepEqual(computeSmartEnter("- 写日记", 5), { insert: "\n- " });
  assert.deepEqual(computeSmartEnter("- ", 2), { replaceLine: "" });
  assert.deepEqual(computeSmartEnter("- [x] 读书", 8), { insert: "\n- [ ] " });
  assert.deepEqual(computeSmartEnter("- [ ] ", 6), { replaceLine: "" });
  assert.deepEqual(computeSmartEnter("2. 复盘", 5), { insert: "\n3. " });
  assert.deepEqual(computeSmartEnter("> 一句感悟", 6), { insert: "\n> " });
  assert.deepEqual(computeSmartEnter("> ", 2), { replaceLine: "" });
  assert.equal(computeSmartEnter("- 写日记", 2), null);
});

test("formatEditorAction handles prompt insertion, bold toggle, h2 toggle, math, and stickers", () => {
  const p = formatEditorAction("第一段内容。", 6, 6, "prompt", "✨ 今天最值得记住的一件小事是什么？");
  assert.equal(p.insert, "\n\n## ✨ 今天最值得记住的一件小事是什么？\n");
  assert.equal(p.selStart, p.from + p.insert.length);

  const b1 = formatEditorAction("记录重点", 2, 4, "bold");
  assert.equal(b1.insert, "**重点**");

  const b2 = formatEditorAction("记录**重点**", 2, 8, "bold");
  assert.equal(b2.insert, "重点");

  const hOn = formatEditorAction("小节标题", 2, 2, "h2");
  assert.equal(hOn.insert, "## ");

  const hOff = formatEditorAction("## 小节标题", 4, 4, "h2");
  assert.equal(hOff.insert, "小节标题");

  const mInline = formatEditorAction("公式 x+1", 3, 6, "math");
  assert.equal(mInline.insert, "$x+1$");

  const sticker = formatEditorAction("今天很开心 ", 6, 6, "insert", "🎉 小小里程碑");
  assert.equal(sticker.insert, "🎉 小小里程碑");
});

test("parseDiaryBlocks marks blank lines adjacent to HR and headings immediately after HR while sparing code/math", () => {
  const lines = [
    "上一段技术内容。",
    "",
    "---",
    "",
    "## 二、所属技术领域",
    "本发明涉及在线代码评测。",
    "---",
    "## 三、背景技术",
    "```md",
    "",
    "---",
    "",
    "```",
    "---",
    "",
    "",
    "## 保留多余空行的章节"
  ];

  const { lineMeta } = parseDiaryBlocks(lines);

  assert.equal(lineMeta[1].nearHrBlank, true);
  assert.equal(lineMeta[2].type, "hr");
  assert.equal(lineMeta[3].nearHrBlank, true);
  assert.equal(lineMeta[4].type, "heading");
  assert.equal(lineMeta[4].afterHr, true);

  // 紧贴分隔线的标题也标记 afterHr
  assert.equal(lineMeta[6].type, "hr");
  assert.equal(lineMeta[7].type, "heading");
  assert.equal(lineMeta[7].afterHr, true);

  // 代码块内部空行与 --- 不得误标记
  assert.equal(lineMeta[9].type, "code-line");
  assert.equal(lineMeta[9].nearHrBlank, undefined);
  assert.equal(lineMeta[10].type, "code-line");
  assert.equal(lineMeta[11].type, "code-line");
  assert.equal(lineMeta[11].nearHrBlank, undefined);

  // 双空行仅压缩紧邻 HR 的第一行，尊重刻意多空行
  assert.equal(lineMeta[14].nearHrBlank, true);
  assert.equal(lineMeta[15].nearHrBlank, undefined);
  assert.equal(lineMeta[16].afterHr, undefined);
});
