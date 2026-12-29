/* =====================================================================
   Helm · 友好 Markdown 常规语法增强引擎
   解决 Obsidian / CommonMark 日常阅读与写作中的典型割裂问题：
   1. 紧贴正文写 --- 直接渲染为分隔线（无需大空行、不把上一段误变为二级标题）
   2. 修复中文全角标点包裹 **加粗** / ~~删除线~~ / ==高亮== 渲染失效
   3. 支持学术高频行内语法：^上标^、~下标~、++下划线++
   4. 支持 ##无空格标题 容错渲染（避开单 # 标签）
   5. 提供按需调用的「规范化 Markdown 语法」纯文本转换器
   ===================================================================== */

const HR_DASH_RE = /^\s*-{3,}\s*$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const MATH_FENCE_RE = /^\s*\$\$\s*$/;
const ATX_HEADING_RE = /^\s*#{1,6}\s+/;
const LOOSE_HEADING_RE = /^(\s*)(#{2,6})([^\s#].*)$/;
const BLOCK_PREFIX_RE = /^\s*(?:>|[-*+]\s+|\d+[.)]\s+|\|)/;
const HR_ANY_RE = /^\s*(?:[-*_]\s*){3,}$/;

function findFrontmatterEnd(lines) {
  if (!lines.length || !/^---\s*$/.test(lines[0])) return -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^(?:---|\.\.\.)\s*$/.test(lines[i])) return i;
  }
  return -1;
}

function isPlainParagraphLine(line) {
  if (!line || !line.trim()) return false;
  if (ATX_HEADING_RE.test(line)) return false;
  if (LOOSE_HEADING_RE.test(line)) return false;
  if (BLOCK_PREFIX_RE.test(line)) return false;
  if (HR_ANY_RE.test(line)) return false;
  if (FENCE_RE.test(line)) return false;
  if (MATH_FENCE_RE.test(line)) return false;
  return true;
}

/**
 * 线性扫描全文行结构：
 * - 精准排除 YAML Frontmatter、围栏代码块、块级公式 $$...$$
 * - 识别被 CommonMark 误判为 Setext H2 的「正文紧贴 ---」
 * - 识别 2~6 个 # 漏打空格的 ##标题
 */
function stripQuoteMarkers(line) {
  const raw = String(line || "");
  const m = raw.match(/^(\s*(?:>\s*)+)/);
  if (!m) return { quoteDepth: 0, quoteLen: 0, body: raw };
  const quoteDepth = (m[1].match(/>/g) || []).length;
  return { quoteDepth, quoteLen: m[1].length, body: raw.slice(m[1].length) };
}

function detectQuotedList(body, quoteLen) {
  const taskMatch = body.match(/^(\s*)([-*+])\s+\[([ xX])\]\s+/);
  if (taskMatch) {
    const indentSpaces = taskMatch[1].replace(/\t/g, "  ").length;
    const markerFrom = quoteLen + taskMatch[1].length;
    return {
      listType: "task",
      listDepth: Math.min(4, 1 + Math.floor(indentSpaces / 2)),
      markerFrom,
      markerTo: markerFrom + 1
    };
  }
  const ulMatch = body.match(/^(\s*)([-*+])\s+/);
  if (ulMatch) {
    const indentSpaces = ulMatch[1].replace(/\t/g, "  ").length;
    const markerFrom = quoteLen + ulMatch[1].length;
    return {
      listType: "ul",
      listDepth: Math.min(4, 1 + Math.floor(indentSpaces / 2)),
      markerFrom,
      markerTo: markerFrom + 1
    };
  }
  const olMatch = body.match(/^(\s*)(\d+[.)])\s+/);
  if (olMatch) {
    const indentSpaces = olMatch[1].replace(/\t/g, "  ").length;
    const markerFrom = quoteLen + olMatch[1].length;
    return {
      listType: "ol",
      listDepth: Math.min(4, 1 + Math.floor(indentSpaces / 2)),
      markerFrom,
      markerTo: markerFrom + olMatch[2].length
    };
  }
  return null;
}

function analyzeMarkdownLines(lines) {
  const safeLines = Array.isArray(lines) ? lines : String(lines || "").split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(safeLines);
  const lineKinds = new Array(safeLines.length).fill("normal");
  const setextDividers = [];
  const looseHeadings = [];
  const quoteLineMeta = new Map();

  let inFence = null; // { char, len, quoteDepth }
  let inMath = null; // { quoteDepth }
  let quoteRun = []; // [{ line, quoteDepth, quoteLen, body }]

  const flushQuoteRun = () => {
    if (!quoteRun.length) return;
    const isCallout = /^\[!/.test(quoteRun[0].body.trim());
    if (!isCallout) {
      for (let r = 0; r < quoteRun.length; r += 1) {
        const entry = quoteRun[r];
        const kind = lineKinds[entry.line];
        const listInfo = kind === "normal" ? detectQuotedList(entry.body, entry.quoteLen) : null;
        quoteLineMeta.set(entry.line, {
          quoteDepth: Math.min(3, entry.quoteDepth),
          quoteLen: entry.quoteLen,
          isFirst: r === 0,
          isLast: r === quoteRun.length - 1,
          listType: listInfo ? listInfo.listType : null,
          listDepth: listInfo ? listInfo.listDepth : 0,
          markerFrom: listInfo ? listInfo.markerFrom : 0,
          markerTo: listInfo ? listInfo.markerTo : 0
        });
      }
    }
    quoteRun = [];
  };

  for (let i = 0; i < safeLines.length; i += 1) {
    const line = safeLines[i];
    if (i <= fmEnd) {
      lineKinds[i] = "frontmatter";
      continue;
    }

    const { quoteDepth, quoteLen, body } = stripQuoteMarkers(line);

    // 若块级代码/公式开在引用块内，退出引用层时自动结束，避免误吞后续正文
    if (inFence && inFence.quoteDepth > 0 && quoteDepth < inFence.quoteDepth) {
      inFence = null;
    }
    if (inMath && inMath.quoteDepth > 0 && quoteDepth < inMath.quoteDepth) {
      inMath = null;
    }

    const insideTopLevelRawBlock =
      (inFence && inFence.quoteDepth === 0) || (inMath && inMath.quoteDepth === 0);

    if (!insideTopLevelRawBlock && quoteDepth > 0) {
      quoteRun.push({ line: i, quoteDepth, quoteLen, body });
    } else {
      flushQuoteRun();
    }

    if (inFence) {
      lineKinds[i] = "code";
      const closeMatch = body.match(FENCE_RE);
      if (
        closeMatch &&
        closeMatch[1][0] === inFence.char &&
        closeMatch[1].length >= inFence.len &&
        body.trim().slice(closeMatch[1].length).trim() === ""
      ) {
        inFence = null;
      }
      continue;
    }

    const fenceMatch = body.match(FENCE_RE);
    if (fenceMatch) {
      lineKinds[i] = "code";
      inFence = { char: fenceMatch[1][0], len: fenceMatch[1].length, quoteDepth };
      continue;
    }

    if (MATH_FENCE_RE.test(body)) {
      lineKinds[i] = "math";
      inMath = inMath ? null : { quoteDepth };
      continue;
    }
    if (inMath) {
      lineKinds[i] = "math";
      continue;
    }

    // 检测紧贴上一段正文出现的 ---（包含引用块内的 > 段落 / > ---）
    if (HR_DASH_RE.test(body) && i > 0 && lineKinds[i - 1] === "normal") {
      const prevInfo = stripQuoteMarkers(safeLines[i - 1]);
      if (prevInfo.quoteDepth === quoteDepth && isPlainParagraphLine(prevInfo.body) && !/^\[!/.test(prevInfo.body.trim())) {
        const bodyLines = [];
        let k = i - 1;
        while (k >= 0 && lineKinds[k] === "normal") {
          const infoK = stripQuoteMarkers(safeLines[k]);
          if (infoK.quoteDepth !== quoteDepth || !isPlainParagraphLine(infoK.body) || /^\[!/.test(infoK.body.trim())) break;
          bodyLines.unshift(k);
          k -= 1;
        }
        if (bodyLines.length) {
          lineKinds[i] = "setext-hr";
          setextDividers.push({ hrLine: i, bodyLines });
          continue;
        }
      }
    }

    // 检测 ##标题（2~6 个 # 紧跟非空白字符，支持正文与引用块内，绝不误伤单 # 标签）
    const looseMatch = body.match(LOOSE_HEADING_RE);
    if (looseMatch) {
      looseHeadings.push({
        line: i,
        indent: quoteLen + looseMatch[1].length,
        level: looseMatch[2].length,
        text: looseMatch[3]
      });
    }
  }

  flushQuoteRun();
  return { fmEnd, lineKinds, setextDividers, looseHeadings, quoteLineMeta };
}

const UNICODE_PUNCT_RE = /[\p{P}\p{S}]/u;
const NON_SPACE_PUNCT_RE = /[^\s\p{P}\p{S}]/u;

/**
 * 判断某个 ** / ~~ / == 区间是否触发了 CommonMark 中日韩标点边界失效规则：
 * - 左定界符前紧贴文字、后紧贴标点（如：对标**《指南》**）
 * - 右定界符前紧贴标点、后紧贴文字（如：**机密。**在国家）
 * 仅对这类 Obsidian 原生解析失败的区间做 Live Preview 补救，绝不与原生已解析区间冲突。
 */
function needsCjkDelimiterFix(src, start, end, delimLen) {
  const before = start > 0 ? src[start - 1] : "";
  const firstInner = src[start + delimLen] || "";
  const lastInner = src[end - delimLen - 1] || "";
  const after = end < src.length ? src[end] : "";
  const leftBroken = Boolean(before && NON_SPACE_PUNCT_RE.test(before) && firstInner && UNICODE_PUNCT_RE.test(firstInner));
  const rightBroken = Boolean(lastInner && UNICODE_PUNCT_RE.test(lastInner) && after && NON_SPACE_PUNCT_RE.test(after));
  return leftBroken || rightBroken;
}

/**
 * 解析一段纯文本中未被 CommonMark 渲染的友好行内语法：
 * - **加粗** / ~~删除线~~ / ==高亮==（修复中文全角标点导致的失效）
 * - ++下划线++ / ^上标^ / ~下标~（避开代码块、数学公式 $...$、脚注 [^1] 与含空格波浪号）
 */
function parseFriendlyInline(text) {
  const src = String(text || "");
  if (!src) return [];

  // 先标记需跳过的受保护区间：行内代码 `...` 与行内公式 $...$
  const protectedRanges = [];
  const skipRe = /`[^`]+`|\$(?:[^\s$\n]|[^\s$\n][^$\n]*?[^\s$\n])\$/g;
  let m;
  while ((m = skipRe.exec(src)) !== null) {
    protectedRanges.push([m.index, m.index + m[0].length]);
  }
  const isProtected = (pos, end) =>
    protectedRanges.some(([s, e]) => pos < e && end > s);

  const tokenRe =
    /\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*|~~([^\n~](?:[^\n]*?[^\n~])?)~~|==([^\n=](?:[^\n]*?[^\n=])?)==|\+\+([^\n+](?:[^\n]*?[^\n+])?)\+\+|\^([^\s^\n]{1,28})\^|~([^\s~\n]{1,28})~(?!~)/g;

  const matches = [];
  while ((m = tokenRe.exec(src)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (m[5] !== undefined && start > 0 && src[start - 1] === "[") {
      tokenRe.lastIndex = start + 1;
      continue;
    }
    if (m[6] !== undefined && start > 0 && src[start - 1] === "~") {
      tokenRe.lastIndex = start + 1;
      continue;
    }
    if (isProtected(start, end)) continue;

    let type = null;
    let content = "";
    let delimLen = 2;
    if (m[1] !== undefined) {
      type = "strong";
      content = m[1];
      delimLen = 2;
    } else if (m[2] !== undefined) {
      type = "del";
      content = m[2];
      delimLen = 2;
    } else if (m[3] !== undefined) {
      type = "mark";
      content = m[3];
      delimLen = 2;
    } else if (m[4] !== undefined) {
      type = "u";
      content = m[4];
      delimLen = 2;
    } else if (m[5] !== undefined) {
      type = "sup";
      content = m[5];
      delimLen = 1;
    } else if (m[6] !== undefined) {
      type = "sub";
      content = m[6];
      delimLen = 1;
    }
    if (type && content.length > 0) {
      matches.push({ type, content, start, end, delimLen });
    }
  }

  if (!matches.length) return [{ type: "text", content: src, start: 0, end: src.length }];

  const segments = [];
  let cursor = 0;
  for (const hit of matches) {
    if (hit.start > cursor) {
      segments.push({ type: "text", content: src.slice(cursor, hit.start), start: cursor, end: hit.start });
    }
    segments.push(hit);
    cursor = hit.end;
  }
  if (cursor < src.length) {
    segments.push({ type: "text", content: src.slice(cursor), start: cursor, end: src.length });
  }
  return segments;
}

/**
 * 判断阅读视图的某个区块源码是否属于「正文紧贴 ---」误触发的 Setext H2。
 */
function isSetextDashHeadingSection(sectionLines, lineStart) {
  if (!Array.isArray(sectionLines) || sectionLines.length < 2) return false;
  const trimmed = sectionLines
    .map((l) => stripQuoteMarkers(l).body)
    .filter((l) => l.trim().length > 0);
  if (trimmed.length < 2) return false;
  if (lineStart === 0 && /^---\s*$/.test(trimmed[0])) return false;
  if (ATX_HEADING_RE.test(trimmed[0])) return false;
  return HR_DASH_RE.test(trimmed[trimmed.length - 1]);
}

/**
 * 按需一键规范化整篇文档源码，使其在所有标准 CommonMark 工具中表现一致：
 * - 正文紧贴的 --- 前自动补一个空行，彻底消除 Setext H2 歧义
 * - 2~6 个 # 漏空格的 ##标题 自动补空格为 ## 标题
 * - 绝不改动 YAML Frontmatter、围栏代码块与 $$ 公式块
 */
function normalizeMarkdownSource(source) {
  const eol = String(source || "").includes("\r\n") ? "\r\n" : "\n";
  const lines = String(source || "").split(/\r?\n/);
  const { setextDividers, looseHeadings } = analyzeMarkdownLines(lines);
  const hrLineSet = new Set(setextDividers.map((d) => d.hrLine));
  const looseMap = new Map(looseHeadings.map((h) => [h.line, h]));

  let fixes = 0;
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (hrLineSet.has(i)) {
      const qInfo = stripQuoteMarkers(lines[i]);
      out.push(qInfo.quoteLen > 0 ? lines[i].slice(0, qInfo.quoteLen).trimEnd() : "");
      out.push(lines[i]);
      fixes += 1;
      continue;
    }
    const loose = looseMap.get(i);
    if (loose) {
      out.push(lines[i].slice(0, loose.indent) + "#".repeat(loose.level) + " " + loose.text);
      fixes += 1;
      continue;
    }
    out.push(lines[i]);
  }

  return { text: out.join(eol), fixes };
}

/* ---------------- Reading View PostProcessor ---------------- */

const SKIP_INLINE_TAGS = new Set(["CODE", "PRE", "A", "SCRIPT", "STYLE", "SVG", "KBD", "MJX-CONTAINER"]);
const QUICK_INLINE_RE = /\*\*|~~|==|\+\+|\^|~/;

function shouldSkipInlineElement(el) {
  if (!el || el.nodeType !== 1) return false;
  if (SKIP_INLINE_TAGS.has(el.tagName)) return true;
  const cls = el.classList;
  if (cls && (cls.contains("math") || cls.contains("cm-math") || cls.contains("MathJax"))) return true;
  return false;
}

function enhanceInlineDom(rootEl) {
  const doc = rootEl.ownerDocument || document;
  const textNodes = [];
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      if (node.nodeValue && QUICK_INLINE_RE.test(node.nodeValue)) {
        textNodes.push(node);
      }
      return;
    }
    if (node.nodeType === 1) {
      if (shouldSkipInlineElement(node)) return;
      for (let child = node.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
    }
  };
  walk(rootEl);

  for (const textNode of textNodes) {
    const raw = textNode.nodeValue || "";
    const segments = parseFriendlyInline(raw);
    if (segments.length === 1 && segments[0].type === "text") continue;
    const frag = doc.createDocumentFragment();
    for (const seg of segments) {
      if (seg.type === "text") {
        frag.appendChild(doc.createTextNode(seg.content));
      } else {
        const tagEl = doc.createElement(seg.type);
        tagEl.className = "helm-md-inline-" + seg.type;
        tagEl.textContent = seg.content;
        frag.appendChild(tagEl);
      }
    }
    if (textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
  }
}

function createReadingPostProcessor(plugin) {
  return (el, ctx) => {
    if (!plugin || !plugin.isFriendlySyntaxEnabled || !plugin.isFriendlySyntaxEnabled()) return;
    if (!el || typeof el.querySelectorAll !== "function") return;
    const doc = el.ownerDocument || document;

    // 1) 修复阅读视图中「正文紧贴 ---」被误解析为 Setext H2 的问题
    const h2List = el.querySelectorAll("h2");
    if (h2List.length && ctx && typeof ctx.getSectionInfo === "function") {
      const info = ctx.getSectionInfo(el);
      if (info && typeof info.text === "string") {
        const secLines = info.text.split(/\r?\n/).slice(info.lineStart, info.lineEnd + 1);
        if (isSetextDashHeadingSection(secLines, info.lineStart)) {
          h2List.forEach((h2) => {
            const p = doc.createElement("p");
            p.className = "helm-setext-body";
            while (h2.firstChild) {
              const child = h2.firstChild;
              if (child.nodeType === 1 && child.classList && child.classList.contains("heading-collapse-indicator")) {
                h2.removeChild(child);
              } else {
                p.appendChild(child);
              }
            }
            const hr = doc.createElement("hr");
            hr.className = "helm-friendly-hr";
            if (h2.parentNode) {
              h2.parentNode.insertBefore(p, h2);
              h2.parentNode.insertBefore(hr, h2);
              h2.parentNode.removeChild(h2);
            }
          });
        }
      }
    }

    // 2) 容错渲染 ##无空格标题（2~6 个 #，同时支持引用块与注释框内部）
    const paragraphs = el.querySelectorAll("p");
    paragraphs.forEach((p) => {
      if (p.closest("pre, code")) return;
      const first = p.firstChild;
      if (!first || first.nodeType !== 3) return;
      const rawFirst = first.nodeValue || "";
      const match = rawFirst.match(/^(\s*)(#{2,6})([^\s#\n])/);
      if (!match || rawFirst.includes("\n")) return;
      const level = match[2].length;
      first.nodeValue = rawFirst.slice(match[1].length + level);
      const heading = doc.createElement("h" + level);
      heading.className = "helm-loose-heading";
      while (p.firstChild) heading.appendChild(p.firstChild);
      if (p.parentNode) p.parentNode.replaceChild(heading, p);
    });

    // 3) 修复中文全角标点 **加粗** / ~~删除线~~ / ==高亮== 与 ^上标^ / ~下标~ / ++下划线++
    enhanceInlineDom(el);
  };
}

/* ---------------- Live Preview CodeMirror 6 Extension ---------------- */

function loadCodeMirrorModules() {
  try {
    const view = require("@codemirror/view");
    const state = require("@codemirror/state");
    if (view && state && view.ViewPlugin && view.Decoration && view.WidgetType && state.RangeSetBuilder) {
      return { view, state };
    }
  } catch (e) {
    /* ignore */
  }
  return null;
}

function createLivePreviewExtension(plugin) {
  const cm = loadCodeMirrorModules();
  if (!cm) return null;

  const { ViewPlugin, Decoration, WidgetType } = cm.view;
  const { RangeSetBuilder } = cm.state;

  class HelmHrWidget extends WidgetType {
    toDOM() {
      const wrap = document.createElement("span");
      wrap.className = "helm-cm-hr-widget";
      wrap.setAttribute("aria-hidden", "true");
      wrap.appendChild(document.createElement("hr"));
      return wrap;
    }
    ignoreEvent() {
      return false;
    }
  }

  const hrWidget = new HelmHrWidget();

  function liveMode(view) {
    const style = plugin?.currentMarkdownStyle?.() ?? "both";
    if (style !== "both" || !view.dom?.closest?.(".is-live-preview")) return "native";
    return plugin?.isFriendlySyntaxEnabled?.() ? "friendly" : "styled";
  }

  function selectionIntersects(state, from, to) {
    for (const range of state.selection.ranges) {
      if (range.from <= to && range.to >= from) return true;
    }
    return false;
  }

  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.cachedDoc = null;
        this.cachedAnalysis = null;
        this.mode = liveMode(view);
        this.decorations = this.build(view);
      }

      update(update) {
        // 切换为仅阅读或关闭时，立即撤下已打开编辑器的装饰，不等待下一次输入。
        const mode = liveMode(update.view);
        if (mode !== this.mode || update.docChanged || update.selectionSet || update.viewportChanged) {
          this.mode = mode;
          this.decorations = this.build(update.view);
        }
      }

      getAnalysis(doc) {
        if (this.cachedDoc !== doc || !this.cachedAnalysis) {
          const lines = [];
          for (let i = 1; i <= doc.lines; i += 1) {
            lines.push(doc.line(i).text);
          }
          this.cachedDoc = doc;
          this.cachedAnalysis = analyzeMarkdownLines(lines);
        }
        return this.cachedAnalysis;
      }

      build(view) {
        const builder = new RangeSetBuilder();
        if (this.mode === "native") return builder.finish();
        const friendlyEnabled = this.mode === "friendly";

        const doc = view.state.doc;
        const analysis = this.getAnalysis(doc);
        const setextBodySet = new Set();
        const setextHrSet = new Set();
        for (const item of analysis.setextDividers) {
          setextHrSet.add(item.hrLine);
          for (const b of item.bodyLines) setextBodySet.add(b);
        }
        const looseMap = new Map(analysis.looseHeadings.map((h) => [h.line, h]));
        const isNormalHrIdx = (i) => {
          if (i < 0 || i >= doc.lines) return false;
          const t = doc.line(i + 1).text;
          if (/^\s*>/.test(t)) return false;
          if (setextHrSet.has(i)) return true;
          if (analysis.lineKinds[i] !== "normal") return false;
          return HR_ANY_RE.test(t);
        };
        const isBlankNormalIdx = (i) => {
          if (i < 0 || i >= doc.lines) return false;
          if (analysis.lineKinds[i] !== "normal") return false;
          return !doc.line(i + 1).text.trim();
        };

        const pending = [];
        const seenLines = new Set();
        for (const { from, to } of view.visibleRanges) {
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(to).number;
          for (let lineNum = startLine; lineNum <= endLine; lineNum += 1) {
            if (seenLines.has(lineNum)) continue;
            seenLines.add(lineNum);
            const idx = lineNum - 1;
            const line = doc.line(lineNum);
            const kind = analysis.lineKinds[idx];

            // 0) 连续引用块保底装饰：彻底修复 Obsidian 实时预览下引用内列表/公式/代码导致引用块断开
            const qMeta = analysis.quoteLineMeta.get(idx);
            if (qMeta) {
              const classes = ["helm-cm-quote", "helm-cm-quote-d" + qMeta.quoteDepth];
              if (qMeta.isFirst) classes.push("helm-cm-quote-first");
              if (qMeta.isLast) classes.push("helm-cm-quote-last");
              if (qMeta.listType) {
                classes.push("helm-cm-quote-list", "helm-cm-quote-list-" + qMeta.listType, "helm-cm-quote-list-d" + qMeta.listDepth);
              }
              pending.push({
                from: line.from,
                to: line.from,
                order: 0,
                deco: Decoration.line({ class: classes.join(" ") })
              });
              // 若 Obsidian 未将引用内无序/有序标记转成圆点，用无冲突 mark 补齐圆点与序号样式
              if (qMeta.listType === "ul" && qMeta.markerTo > qMeta.markerFrom) {
                const mFrom = line.from + qMeta.markerFrom;
                const mTo = line.from + qMeta.markerTo;
                if (!selectionIntersects(view.state, line.from, Math.min(line.to, mTo + 1))) {
                  pending.push({
                    from: mFrom,
                    to: mTo,
                    order: 1,
                    deco: Decoration.mark({ class: "helm-cm-qbullet-raw" })
                  });
                }
              } else if (qMeta.listType === "ol" && qMeta.markerTo > qMeta.markerFrom) {
                pending.push({
                  from: line.from + qMeta.markerFrom,
                  to: line.from + qMeta.markerTo,
                  order: 1,
                  deco: Decoration.mark({ class: "helm-cm-qnum-raw" })
                });
              }
            }

            // 0.5) 分隔线前后空行压缩与分隔线后首个标题紧凑留白（同时支持标准 --- 与紧贴 ---）
            if (kind === "normal" && !line.text.trim()) {
              if (!selectionIntersects(view.state, line.from, line.to) && (isNormalHrIdx(idx - 1) || isNormalHrIdx(idx + 1))) {
                pending.push({
                  from: line.from,
                  to: line.from,
                  order: 0,
                  deco: Decoration.line({ class: "helm-cm-blank-near-hr" })
                });
              }
            } else if (
              kind === "normal" &&
              (ATX_HEADING_RE.test(line.text) || (friendlyEnabled && looseMap.has(idx))) &&
              (isNormalHrIdx(idx - 1) || (isBlankNormalIdx(idx - 1) && isNormalHrIdx(idx - 2)))
            ) {
              pending.push({
                from: line.from,
                to: line.from,
                order: 0,
                deco: Decoration.line({ class: "helm-cm-after-hr" })
              });
            }

            if (!friendlyEnabled) continue;

            // 1) Setext --- 正文行恢复普通段落样式
            if (setextBodySet.has(idx)) {
              pending.push({
                from: line.from,
                to: line.from,
                order: 0,
                deco: Decoration.line({ class: "helm-cm-setext-body" })
              });
            }

            // 2) Setext --- 分隔线：光标移开时渲染为干净分割线，光标移入时显示源码 ---
            if (setextHrSet.has(idx)) {
              const active = selectionIntersects(view.state, line.from, line.to);
              if (active) {
                pending.push({
                  from: line.from,
                  to: line.from,
                  order: 0,
                  deco: Decoration.line({ class: "helm-cm-setext-hr-raw" })
                });
              } else {
                pending.push({
                  from: line.from,
                  to: line.from,
                  order: 0,
                  deco: Decoration.line({ class: "helm-cm-setext-hr-line" })
                });
                if (line.to > line.from) {
                  pending.push({
                    from: line.from,
                    to: line.to,
                    order: 1,
                    deco: Decoration.replace({ widget: hrWidget })
                  });
                }
              }
              continue;
            }

            if (kind === "frontmatter" || kind === "code" || kind === "math") continue;

            // 3) ##无空格标题实时渲染
            const loose = looseMap.get(idx);
            if (loose) {
              const active = selectionIntersects(view.state, line.from, line.to);
              pending.push({
                from: line.from,
                to: line.from,
                order: 0,
                deco: Decoration.line({ class: "helm-cm-loose-h helm-cm-loose-h" + loose.level })
              });
              const hashStart = line.from + loose.indent;
              const hashEnd = hashStart + loose.level;
              if (active) {
                pending.push({
                  from: hashStart,
                  to: hashEnd,
                  order: 1,
                  deco: Decoration.mark({ class: "helm-cm-loose-hash" })
                });
              } else {
                pending.push({
                  from: hashStart,
                  to: hashEnd,
                  order: 1,
                  deco: Decoration.replace({})
                });
              }
            }

            // 4) 行内中文标点加粗/删除线/高亮 & 上标/下标/下划线
            if (QUICK_INLINE_RE.test(line.text)) {
              const segments = parseFriendlyInline(line.text);
              for (const seg of segments) {
                if (seg.type === "text") continue;
                // 原生已支持的 strong / del / mark 仅补救 CommonMark 标点边界失效场景，避免重复替换冲突
                if (
                  (seg.type === "strong" || seg.type === "del" || seg.type === "mark") &&
                  !needsCjkDelimiterFix(line.text, seg.start, seg.end, seg.delimLen)
                ) {
                  continue;
                }
                const absStart = line.from + seg.start;
                const absEnd = line.from + seg.end;
                if (selectionIntersects(view.state, absStart, absEnd)) continue;
                const innerStart = absStart + seg.delimLen;
                const innerEnd = absEnd - seg.delimLen;
                if (innerEnd <= innerStart) continue;
                pending.push({ from: absStart, to: innerStart, order: 1, deco: Decoration.replace({}) });
                pending.push({
                  from: innerStart,
                  to: innerEnd,
                  order: 1,
                  deco: Decoration.mark({ class: "helm-cm-inline-" + seg.type })
                });
                pending.push({ from: innerEnd, to: absEnd, order: 1, deco: Decoration.replace({}) });
              }
            }
          }
        }

        pending.sort((a, b) => (a.from !== b.from ? a.from - b.from : a.order !== b.order ? a.order - b.order : a.to - b.to));
        for (const item of pending) {
          builder.add(item.from, item.to, item.deco);
        }
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );
}

module.exports = {
  analyzeMarkdownLines,
  needsCjkDelimiterFix,
  parseFriendlyInline,
  isSetextDashHeadingSection,
  normalizeMarkdownSource,
  enhanceInlineDom,
  createReadingPostProcessor,
  createLivePreviewExtension
};
