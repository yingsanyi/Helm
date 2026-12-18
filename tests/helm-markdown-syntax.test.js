const test = require("node:test");
const assert = require("node:assert/strict");

const {
  analyzeMarkdownLines,
  needsCjkDelimiterFix,
  parseFriendlyInline,
  isSetextDashHeadingSection,
  normalizeMarkdownSource
} = require("../src/helm-markdown-syntax.js");

test("analyzeMarkdownLines detects Setext --- dividers while protecting frontmatter, code fences, math, and tables", () => {
  const doc = [
    "---",
    "title: 技术交底书",
    "status: draft",
    "---",
    "第一段正文紧贴分隔线",
    "---",
    "第二段正文",
    "```md",
    "代码块里的内容",
    "---",
    "```",
    "$$",
    "a + b",
    "---",
    "$$",
    "| 列1 | 列2 |",
    "| --- | --- |",
    "##无空格二级标题",
    "#普通标签不算标题",
    "",
    "多行段落第一行",
    "多行段落第二行",
    "---"
  ];

  const res = analyzeMarkdownLines(doc);
  assert.equal(res.fmEnd, 3);
  assert.deepEqual(res.setextDividers, [
    { hrLine: 5, bodyLines: [4] },
    { hrLine: 22, bodyLines: [20, 21] }
  ]);
  assert.deepEqual(res.looseHeadings, [
    { line: 17, indent: 0, level: 2, text: "无空格二级标题" }
  ]);
});

test("needsCjkDelimiterFix targets only CommonMark CJK punctuation edge failures", () => {
  const s1 = "严格对标**《专利审查指南》**相关规则";
  assert.equal(needsCjkDelimiterFix(s1, s1.indexOf("**"), s1.lastIndexOf("**") + 2, 2), true);

  const s2 = "**内部机密。**在国家知识产权局下发前";
  assert.equal(needsCjkDelimiterFix(s2, 0, s2.indexOf("**", 2) + 2, 2), true);

  const s3 = "这是**普通加粗**文字";
  assert.equal(needsCjkDelimiterFix(s3, s3.indexOf("**"), s3.lastIndexOf("**") + 2, 2), false);
});

test("parseFriendlyInline handles CJK bold/del/mark and academic sup/sub/underline safely", () => {
  const segs = parseFriendlyInline("严格对标**《专利审查指南》**与++重点条款++，分子式 H~2~O 与 10^-3^");
  const types = segs.filter((s) => s.type !== "text").map((s) => [s.type, s.content]);
  assert.deepEqual(types, [
    ["strong", "《专利审查指南》"],
    ["u", "重点条款"],
    ["sub", "2"],
    ["sup", "-3"]
  ]);

  // Does not corrupt footnotes [^1], spaced approximation ~10ms 到 ~20ms, inline code, or inline math
  const safe = parseFriendlyInline("参见[^1]，耗时约 ~10ms 到 ~20ms，代码 `H~2~O` 与公式 $x^2 + y^2$");
  assert.equal(safe.every((s) => s.type === "text"), true);
});

test("isSetextDashHeadingSection distinguishes Setext --- from ATX ## and YAML frontmatter", () => {
  assert.equal(isSetextDashHeadingSection(["上一段正文", "---"], 10), true);
  assert.equal(isSetextDashHeadingSection(["## 正式二级标题", "---"], 10), false);
  assert.equal(isSetextDashHeadingSection(["---", "title: x", "---"], 0), false);
});

test("normalizeMarkdownSource fixes tight --- and spaceless ## headings without touching code blocks or frontmatter", () => {
  const raw = [
    "---",
    "title: 测试",
    "---",
    "段落一",
    "---",
    "##实验结果",
    "```",
    "代码块正文",
    "---",
    "##代码块注释",
    "```"
  ].join("\n");

  const { text, fixes } = normalizeMarkdownSource(raw);
  assert.equal(fixes, 2);
  assert.equal(
    text,
    [
      "---",
      "title: 测试",
      "---",
      "段落一",
      "",
      "---",
      "## 实验结果",
      "```",
      "代码块正文",
      "---",
      "##代码块注释",
      "```"
    ].join("\n")
  );
});

test("analyzeMarkdownLines and normalizeMarkdownSource protect math/code inside quotes and support quoted ---", () => {
  const doc = [
    "> [!note] 公式说明",
    "> $$",
    "> a~i~ + b^2^ = c",
    "> ---",
    "> $$",
    "> ```js",
    "> const x = 1;",
    "> ---",
    "> ```",
    "> 引用内段落",
    "> ---",
    "> ##引用内无空格标题"
  ];
  const res = analyzeMarkdownLines(doc);
  assert.equal(res.lineKinds[2], "math");
  assert.equal(res.lineKinds[3], "math");
  assert.equal(res.lineKinds[6], "code");
  assert.equal(res.lineKinds[7], "code");
  assert.deepEqual(res.setextDividers, [{ hrLine: 10, bodyLines: [9] }]);
  assert.deepEqual(res.looseHeadings, [{ line: 11, indent: 2, level: 2, text: "引用内无空格标题" }]);

  const norm = normalizeMarkdownSource(doc.join("\n"));
  assert.equal(norm.fixes, 2);
  assert.match(norm.text, /> 引用内段落\n>\n> ---\n> ## 引用内无空格标题/);
});

test("analyzeMarkdownLines builds continuous quoteLineMeta for quoted lists while skipping callouts", () => {
  const doc = [
    "> **备选名称（供代理师检索微调）**：",
    "> - `一种面向在线判题系统的隐藏测例防泄露流式拦截`",
    "> - `基于多源隐藏指纹拦截与故障探针沙箱双验`",
    "",
    "> [!note] Callout 保持原生卡片",
    "> - 内部列表"
  ];
  const { quoteLineMeta } = analyzeMarkdownLines(doc);
  assert.equal(quoteLineMeta.size, 3);
  assert.equal(quoteLineMeta.get(0).isFirst, true);
  assert.equal(quoteLineMeta.get(0).isLast, false);
  assert.equal(quoteLineMeta.get(0).listType, null);

  assert.equal(quoteLineMeta.get(1).isFirst, false);
  assert.equal(quoteLineMeta.get(1).isLast, false);
  assert.equal(quoteLineMeta.get(1).listType, "ul");
  assert.equal(quoteLineMeta.get(1).listDepth, 1);
  assert.equal(doc[1].slice(quoteLineMeta.get(1).markerFrom, quoteLineMeta.get(1).markerTo), "-");

  assert.equal(quoteLineMeta.get(2).isFirst, false);
  assert.equal(quoteLineMeta.get(2).isLast, true);
  assert.equal(quoteLineMeta.get(2).listType, "ul");
  assert.equal(quoteLineMeta.has(4), false);
  assert.equal(quoteLineMeta.has(5), false);
});
