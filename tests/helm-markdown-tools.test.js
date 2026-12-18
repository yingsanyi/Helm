const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FORMAT_GROUPS,
  applyMarkdownFormat,
  normalizeTocHeadings,
  computeVisibleTocIndices,
  findActiveHeadingIndex
} = require("../src/helm-markdown-tools.js");

function createMockEditor(initialText, from = { line: 0, ch: 0 }, to = from) {
  let lines = initialText.split("\n");
  let selFrom = { ...from };
  let selTo = { ...to };

  const cmp = (a, b) => (a.line !== b.line ? a.line - b.line : a.ch - b.ch);
  const ordered = () => (cmp(selFrom, selTo) <= 0 ? [selFrom, selTo] : [selTo, selFrom]);

  return {
    getValue: () => lines.join("\n"),
    getLine: (n) => lines[n] ?? "",
    getCursor: (which) => {
      const [a, b] = ordered();
      if (which === "from") return { ...a };
      if (which === "to") return { ...b };
      return { ...b };
    },
    getSelection: () => {
      const [a, b] = ordered();
      if (a.line === b.line) return (lines[a.line] || "").slice(a.ch, b.ch);
      const out = [(lines[a.line] || "").slice(a.ch)];
      for (let i = a.line + 1; i < b.line; i += 1) out.push(lines[i] || "");
      out.push((lines[b.line] || "").slice(0, b.ch));
      return out.join("\n");
    },
    replaceRange: (text, a, b) => {
      const before = (lines[a.line] || "").slice(0, a.ch);
      const after = (lines[b.line] || "").slice(b.ch);
      const replacement = (before + text + after).split("\n");
      lines.splice(a.line, b.line - a.line + 1, ...replacement);
    },
    setSelection: (a, b) => {
      selFrom = { ...a };
      selTo = { ...b };
    },
    setCursor: (pos) => {
      selFrom = { ...pos };
      selTo = { ...pos };
    }
  };
}

test("quick format groups expose headings, inline styles, lists, and academic blocks", () => {
  const ids = FORMAT_GROUPS.flatMap((g) => g.items.map((item) => item.id));
  for (const required of ["h1", "h2", "h3", "bold", "italic", "strike", "highlight", "inline-code", "quote", "bullet", "ordered", "task", "codeblock", "math", "table", "callout", "link", "hr"]) {
    assert.ok(ids.includes(required), `missing quick format action: ${required}`);
  }
});

test("inline formatting wraps, unwraps, and inserts placeholder cleanly", () => {
  const ed = createMockEditor("研究方法与结论", { line: 0, ch: 0 }, { line: 0, ch: 4 });
  assert.equal(applyMarkdownFormat(ed, "bold"), true);
  assert.equal(ed.getValue(), "**研究方法**与结论");
  assert.equal(ed.getSelection(), "研究方法");

  // Re-applying bold toggles it back off
  assert.equal(applyMarkdownFormat(ed, "bold"), true);
  assert.equal(ed.getValue(), "研究方法与结论");
  assert.equal(ed.getSelection(), "研究方法");

  // Empty selection inserts placeholder and selects it
  const edEmpty = createMockEditor("正文：", { line: 0, ch: 3 });
  assert.equal(applyMarkdownFormat(edEmpty, "inline-code"), true);
  assert.equal(edEmpty.getValue(), "正文：`code`");
  assert.equal(edEmpty.getSelection(), "code");
});

test("heading and list line prefixes switch cleanly without stacking prefixes", () => {
  const ed = createMockEditor("引言");
  applyMarkdownFormat(ed, "h2");
  assert.equal(ed.getValue(), "## 引言");

  // Switching H2 -> H3 replaces rather than stacking
  applyMarkdownFormat(ed, "h3");
  assert.equal(ed.getValue(), "### 引言");

  // Clicking H3 again removes heading prefix
  applyMarkdownFormat(ed, "h3");
  assert.equal(ed.getValue(), "引言");

  // Multi-line ordered list numbering and toggle-off
  const multi = createMockEditor("第一项\n第二项\n第三项", { line: 0, ch: 0 }, { line: 2, ch: 3 });
  applyMarkdownFormat(multi, "ordered");
  assert.equal(multi.getValue(), "1. 第一项\n2. 第二项\n3. 第三项");
  applyMarkdownFormat(multi, "ordered");
  assert.equal(multi.getValue(), "第一项\n第二项\n第三项");
});

test("academic block inserts handle math, table, callout, and URL links", () => {
  // Single-line selection -> inline math
  const edInlineMath = createMockEditor("alpha + beta", { line: 0, ch: 0 }, { line: 0, ch: 12 });
  applyMarkdownFormat(edInlineMath, "math");
  assert.equal(edInlineMath.getValue(), "$alpha + beta$");

  // Empty selection -> display math block
  const edBlockMath = createMockEditor("");
  applyMarkdownFormat(edBlockMath, "math");
  assert.match(edBlockMath.getValue(), /^\$\$\n.+\n\$\$$/);

  // Table scaffold
  const edTable = createMockEditor("");
  applyMarkdownFormat(edTable, "table");
  assert.match(edTable.getValue(), /\| 指标 \| 方法 A \| 方法 B \|/);

  // URL selection -> link with label selected
  const edLink = createMockEditor("https://example.org/paper", { line: 0, ch: 0 }, { line: 0, ch: 25 });
  applyMarkdownFormat(edLink, "link");
  assert.equal(edLink.getValue(), "[参考文献](https://example.org/paper)");
  assert.equal(edLink.getSelection(), "参考文献");
});

test("normalizeTocHeadings normalizes relative depth and strips markdown noise", () => {
  const raw = [
    { heading: "**一、背景**", level: 2, position: { start: { line: 3 } } },
    { heading: "1.1 [[相关工作|文献综述]]", level: 3, position: { start: { line: 12 } } },
    { heading: "`核心算法`", level: 4, position: { start: { line: 25 } } }
  ];
  const toc = normalizeTocHeadings(raw);
  assert.equal(toc.length, 3);
  assert.deepEqual(toc.map((x) => x.text), ["一、背景", "1.1 文献综述", "核心算法"]);
  assert.deepEqual(toc.map((x) => x.depth), [0, 1, 2]);
  assert.equal(findActiveHeadingIndex(toc, 0), 0);
  assert.equal(findActiveHeadingIndex(toc, 14), 1);
  assert.equal(findActiveHeadingIndex(toc, 40), 2);
  assert.deepEqual(toc.map((x) => x.hasChildren), [true, true, false]);
  assert.deepEqual(toc.map((x) => x.parentIndex), [-1, 0, 1]);

  // Collapsing parent hides its descendants while keeping siblings visible
  const collapsed = new Set([toc[0].key]);
  assert.deepEqual(computeVisibleTocIndices(toc, collapsed), [0]);
  const collapsedChild = new Set([toc[1].key]);
  assert.deepEqual(computeVisibleTocIndices(toc, collapsedChild), [0, 1]);

  // Setext --- pseudo-headings (multi-line level 2) are filtered out of TOC by default
  const withSetext = [
    { heading: "一、正式章节", level: 2, position: { start: { line: 2 }, end: { line: 2 } } },
    { heading: "紧贴分隔线的普通段落", level: 2, position: { start: { line: 5 }, end: { line: 6 } } }
  ];
  assert.deepEqual(normalizeTocHeadings(withSetext).map((x) => x.text), ["一、正式章节"]);
  assert.deepEqual(normalizeTocHeadings(withSetext, { skipSetextDash: false }).map((x) => x.text), ["一、正式章节", "紧贴分隔线的普通段落"]);
});

test("undo and redo actions delegate to editor history", () => {
  let undone = 0;
  let redone = 0;
  const ed = { undo: () => { undone += 1; }, redo: () => { redone += 1; } };
  assert.equal(applyMarkdownFormat(ed, "undo"), true);
  assert.equal(applyMarkdownFormat(ed, "redo"), true);
  assert.equal(undone, 1);
  assert.equal(redone, 1);
});

test("toolbar lists, headings, math, codeblock, table, and hr preserve quote/callout prefixes", () => {
  // Unordered & ordered lists inside quote
  const edList = createMockEditor("> 要点一\n> 要点二", { line: 0, ch: 0 }, { line: 1, ch: 5 });
  applyMarkdownFormat(edList, "bullet");
  assert.equal(edList.getValue(), "> - 要点一\n> - 要点二");
  applyMarkdownFormat(edList, "ordered");
  assert.equal(edList.getValue(), "> 1. 要点一\n> 2. 要点二");
  applyMarkdownFormat(edList, "task");
  assert.equal(edList.getValue(), "> - [ ] 要点一\n> - [ ] 要点二");
  applyMarkdownFormat(edList, "task");
  assert.equal(edList.getValue(), "> 要点一\n> 要点二");

  // Heading inside quote
  const edHead = createMockEditor("> 推导步骤", { line: 0, ch: 4 });
  applyMarkdownFormat(edHead, "h3");
  assert.equal(edHead.getValue(), "> ### 推导步骤");

  // Display math inside quote (cursor after text)
  const edMath = createMockEditor("> 约束条件：", { line: 0, ch: 7 });
  applyMarkdownFormat(edMath, "math");
  assert.equal(edMath.getValue(), "> 约束条件：\n> $$\n> E = mc^2\n> $$");
  assert.equal(edMath.getSelection(), "E = mc^2");

  // Inline math inside quote (single-line selection)
  const edInlineMath = createMockEditor("> 满足 x + y = 1", { line: 0, ch: 5 }, { line: 0, ch: 14 });
  applyMarkdownFormat(edInlineMath, "math");
  assert.equal(edInlineMath.getValue(), "> 满足 $x + y = 1$");

  // Code block inside quote
  const edCode = createMockEditor("> ", { line: 0, ch: 2 });
  applyMarkdownFormat(edCode, "codeblock");
  assert.equal(edCode.getValue(), "> ```\n> \n> ```");

  // Table inside quote
  const edTable = createMockEditor("> ", { line: 0, ch: 2 });
  applyMarkdownFormat(edTable, "table");
  assert.equal(
    edTable.getValue(),
    "> | 指标 | 方法 A | 方法 B |\n> | --- | --- | --- |\n> | 准确率 | 94.2% | 96.8% |\n> | 耗时 | 18 ms | 12 ms |"
  );

  // HR inside quote keeps quote unbroken
  const edHr = createMockEditor("> 上半部分", { line: 0, ch: 6 });
  applyMarkdownFormat(edHr, "hr");
  assert.equal(edHr.getValue(), "> 上半部分\n>\n> ---\n> ");
});
