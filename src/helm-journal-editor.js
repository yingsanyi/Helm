/* =====================================================================
   Helm · 拾光沉浸式即时渲染编辑器（CodeMirror 6 Live Preview + 源码切换）
   特性：
   1. 纯函数 Markdown 块级/行内解析器（零 DOM 依赖，可完整单元测试）
   2. 即时渲染（Live Preview）：标题、粗体/斜体/高亮/删除线/下划线/上下标、
      引用块（连续不断裂）、待办复选框（可直接点击勾选）、有序/无序列表、
      分割线（含紧贴正文 ---）、代码块、三线表格、LaTeX 行内/块级公式、图片与标签
   3. 一键无闪烁切换「即时渲染 ↔ Markdown 源码」（保留光标与撤销历史）
   4. 智能回车续行（列表 / 待办 / 有序递增 / 引用）与快捷键（Ctrl+B/I/E/S）
   5. 环境无 CM6 时自动回退到原生 textarea，保证任何环境下可用
   ===================================================================== */

const { analyzeMarkdownLines } = require("./helm-markdown-syntax.js");

const HR_LINE_RE = /^\s*(?:[-*_]\s*){3,}$/;
const ATX_HEADING_RE = /^(\s*)(#{1,6})([ \t]+)(.*)$/;
const LOOSE_HEADING_RE = /^(\s*)(#{2,6})([^\s#].*)$/;
const FENCE_OPEN_RE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function splitTableRow(line) {
  let s = String(line || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((cell) => cell.trim());
}

function parseTableAlignments(sepLine) {
  return splitTableRow(sepLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(":");
    const right = t.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

function looksLikeTableRow(line) {
  const t = String(line || "").trim();
  if (!t || !t.includes("|")) return false;
  if (/^\s*(?:```|~~~|>)/.test(t)) return false;
  return true;
}

/**
 * 解析整篇日记正文的块级结构，供 CM6 Live Preview 装饰器与源码高亮复用。
 */
function parseDiaryBlocks(lines) {
  const safeLines = Array.isArray(lines) ? lines : String(lines || "").split(/\r?\n/);
  const baseAnalysis = analyzeMarkdownLines(safeLines);
  const setextHrSet = new Set(baseAnalysis.setextDividers.map((d) => d.hrLine));

  const lineMeta = new Array(safeLines.length).fill(null);
  const mathBlocks = [];
  const tableBlocks = [];

  let i = 0;
  let inFence = null; // { char, len, startLine, lang }

  while (i < safeLines.length) {
    const raw = safeLines[i];
    const trimmed = raw.trim();

    // 1) 围栏代码块
    if (inFence) {
      const closeRe = new RegExp("^\\s*" + inFence.char + "{" + inFence.len + ",}\\s*$");
      if (closeRe.test(raw)) {
        lineMeta[i] = { type: "code-end", lang: inFence.lang };
        inFence = null;
      } else {
        lineMeta[i] = { type: "code-line", lang: inFence.lang };
      }
      i += 1;
      continue;
    }

    const fenceOpen = raw.match(FENCE_OPEN_RE);
    if (fenceOpen) {
      const marker = fenceOpen[2];
      const lang = fenceOpen[3].trim().split(/\s+/)[0] || "";
      inFence = { char: marker[0], len: marker.length, startLine: i, lang };
      lineMeta[i] = { type: "code-begin", lang, indent: fenceOpen[1].length };
      i += 1;
      continue;
    }

    // 2) 块级公式 $$ ... $$（单行或多行）
    const singleMath = raw.match(/^\s*\$\$(.+?)\$\$\s*$/);
    if (singleMath && singleMath[1].trim()) {
      mathBlocks.push({
        startLine: i,
        endLine: i,
        tex: singleMath[1].trim()
      });
      lineMeta[i] = { type: "math-block", blockIndex: mathBlocks.length - 1 };
      i += 1;
      continue;
    }

    if (/^\s*\$\$\s*$/.test(raw)) {
      let end = -1;
      for (let j = i + 1; j < safeLines.length; j += 1) {
        if (/^\s*\$\$\s*$/.test(safeLines[j])) {
          end = j;
          break;
        }
      }
      if (end > i) {
        const tex = safeLines.slice(i + 1, end).join("\n").trim();
        const blockIndex = mathBlocks.length;
        mathBlocks.push({ startLine: i, endLine: end, tex });
        for (let k = i; k <= end; k += 1) {
          lineMeta[k] = { type: "math-block", blockIndex };
        }
        i = end + 1;
        continue;
      }
    }

    // 3) Markdown 表格（表头 + 分隔行 + 数据行）
    if (i + 1 < safeLines.length && looksLikeTableRow(raw) && TABLE_SEP_RE.test(safeLines[i + 1])) {
      const headers = splitTableRow(raw);
      const alignments = parseTableAlignments(safeLines[i + 1]);
      const rows = [];
      let end = i + 1;
      while (end + 1 < safeLines.length && looksLikeTableRow(safeLines[end + 1]) && !HR_LINE_RE.test(safeLines[end + 1])) {
        end += 1;
        rows.push({ line: end, cells: splitTableRow(safeLines[end]) });
      }
      const blockIndex = tableBlocks.length;
      tableBlocks.push({
        startLine: i,
        endLine: end,
        headers,
        alignments,
        rows
      });
      for (let k = i; k <= end; k += 1) {
        lineMeta[k] = { type: "table", blockIndex };
      }
      i = end + 1;
      continue;
    }

    // 4) 引用块 / Callout（允许内部包含列表、标题、分割线）
    const qMatch = raw.match(/^(\s*(?:>\s*)+)(.*)$/);
    if (qMatch) {
      const quotePrefix = qMatch[1];
      const quoteDepth = Math.min(3, (quotePrefix.match(/>/g) || []).length);
      const quoteLen = quotePrefix.length;
      const inner = qMatch[2];
      const qMeta = baseAnalysis.quoteLineMeta.get(i);
      const calloutMatch = inner.trim().match(/^\[!([A-Za-z0-9_-]+)\]([+-])?\s*(.*)$/);
      const innerInfo = classifyPlainLine(inner, quoteLen);
      lineMeta[i] = {
        type: "quote",
        quoteDepth,
        quoteLen,
        isFirst: qMeta ? qMeta.isFirst : (i === 0 || !/^(\s*(?:>\s*)+)/.test(safeLines[i - 1])),
        isLast: qMeta ? qMeta.isLast : (i === safeLines.length - 1 || !/^(\s*(?:>\s*)+)/.test(safeLines[i + 1])),
        calloutType: calloutMatch ? calloutMatch[1].toLowerCase() : "",
        calloutTitle: calloutMatch ? (calloutMatch[3] || calloutMatch[1]) : "",
        inner: calloutMatch ? null : innerInfo
      };
      i += 1;
      continue;
    }

    // 5) 分割线（含紧贴正文的 ---）
    if (setextHrSet.has(i) || HR_LINE_RE.test(trimmed)) {
      lineMeta[i] = { type: "hr" };
      i += 1;
      continue;
    }

    // 6) 普通行：标题 / 待办 / 无序列表 / 有序列表 / 段落
    lineMeta[i] = classifyPlainLine(raw, 0);
    i += 1;
  }

  // 后处理：标记紧邻分隔线的语法空行与分隔线后首个标题，消除分隔线前后空间失衡
  const isHrLine = (idx) => idx >= 0 && idx < lineMeta.length && lineMeta[idx] && lineMeta[idx].type === "hr";
  const isBlankPlain = (idx) =>
    idx >= 0 &&
    idx < lineMeta.length &&
    lineMeta[idx] &&
    lineMeta[idx].type === "paragraph" &&
    !String(safeLines[idx] || "").trim();

  for (let idx = 0; idx < lineMeta.length; idx += 1) {
    const meta = lineMeta[idx];
    if (!meta) continue;
    if (isBlankPlain(idx) && (isHrLine(idx - 1) || isHrLine(idx + 1))) {
      meta.nearHrBlank = true;
      continue;
    }
    if (
      meta.type === "heading" &&
      (isHrLine(idx - 1) || (isBlankPlain(idx - 1) && isHrLine(idx - 2)))
    ) {
      meta.afterHr = true;
    }
  }

  return { lineMeta, mathBlocks, tableBlocks };
}

function classifyPlainLine(text, baseOffset) {
  const raw = String(text || "");

  // ATX 标题：# 标题
  const atx = raw.match(ATX_HEADING_RE);
  if (atx) {
    const level = atx[2].length;
    const markerFrom = baseOffset + atx[1].length;
    const markerTo = markerFrom + level + atx[3].length;
    return { type: "heading", level, markerFrom, markerTo, contentStart: markerTo };
  }

  // 友好容错：##无空格标题（2~6 个 #，避开单 # 标签）
  const loose = raw.match(LOOSE_HEADING_RE);
  if (loose) {
    const level = loose[2].length;
    const markerFrom = baseOffset + loose[1].length;
    const markerTo = markerFrom + level;
    return { type: "heading", level, markerFrom, markerTo, contentStart: markerTo };
  }

  // 待办复选框：- [ ] / - [x]
  const task = raw.match(/^(\s*)([-*+]\s+\[([ xX])\]\s+)(.*)$/);
  if (task) {
    const indentSpaces = task[1].replace(/\t/g, "  ").length;
    const depth = Math.min(4, 1 + Math.floor(indentSpaces / 2));
    const markerFrom = baseOffset + task[1].length;
    const markerTo = markerFrom + task[2].length;
    const boxPos = markerFrom + task[2].indexOf("[") + 1;
    return {
      type: "task",
      depth,
      checked: task[3].toLowerCase() === "x",
      markerFrom,
      markerTo,
      boxPos,
      contentStart: markerTo
    };
  }

  // 无序列表：- / * / +
  const ul = raw.match(/^(\s*)([-*+])(\s+)(.*)$/);
  if (ul) {
    const indentSpaces = ul[1].replace(/\t/g, "  ").length;
    const depth = Math.min(4, 1 + Math.floor(indentSpaces / 2));
    const markerFrom = baseOffset + ul[1].length;
    const markerTo = markerFrom + 1; // 仅替换符号，保留后方空格确保光标自然
    return {
      type: "ul",
      depth,
      markerFrom,
      markerTo,
      contentStart: markerFrom + 1 + ul[3].length
    };
  }

  // 有序列表：1. / 1)
  const ol = raw.match(/^(\s*)(\d+[.)])(\s+)(.*)$/);
  if (ol) {
    const indentSpaces = ol[1].replace(/\t/g, "  ").length;
    const depth = Math.min(4, 1 + Math.floor(indentSpaces / 2));
    const markerFrom = baseOffset + ol[1].length;
    const markerTo = markerFrom + ol[2].length;
    return {
      type: "ol",
      depth,
      markerFrom,
      markerTo,
      contentStart: markerTo + ol[3].length
    };
  }

  return { type: "paragraph", contentStart: baseOffset };
}

/**
 * 单遍无重叠扫描行内 Markdown 语法，保证所有 token 区间有序且互不重叠，
 * 可安全交给 CM6 Decoration.replace / Decoration.mark。
 */
function parseDiaryInlineTokens(text, startOffset = 0) {
  const s = String(text || "");
  const tokens = [];
  let i = Math.max(0, startOffset);
  const n = s.length;

  while (i < n) {
    const ch = s[i];

    // 转义字符
    if (ch === "\\" && i + 1 < n) {
      i += 2;
      continue;
    }

    // 1) 行内代码 `code`
    if (ch === "`") {
      let tickLen = 1;
      while (i + tickLen < n && s[i + tickLen] === "`") tickLen += 1;
      const closeDelim = "`".repeat(tickLen);
      const closeIdx = s.indexOf(closeDelim, i + tickLen);
      if (closeIdx > i + tickLen) {
        tokens.push({
          type: "code",
          start: i,
          end: closeIdx + tickLen,
          innerStart: i + tickLen,
          innerEnd: closeIdx,
          content: s.slice(i + tickLen, closeIdx)
        });
        i = closeIdx + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }

    // 2) 行内公式 $...$（避开 $$ 和货币数字如 $100）
    if (ch === "$" && s[i + 1] !== "$" && s[i + 1] !== " " && i + 2 < n) {
      let j = i + 1;
      let closeIdx = -1;
      while (j < n) {
        if (s[j] === "\\") {
          j += 2;
          continue;
        }
        if (s[j] === "$" && s[j - 1] !== " " && s[j + 1] !== "$") {
          closeIdx = j;
          break;
        }
        j += 1;
      }
      if (closeIdx > i + 1) {
        const tex = s.slice(i + 1, closeIdx);
        // 避免误匹配 "$5 到 $10" 这种纯数字价格
        if (!/^\d+(?:[.,]\d+)?\s/.test(tex) && tex.trim().length > 0) {
          tokens.push({
            type: "math",
            start: i,
            end: closeIdx + 1,
            innerStart: i + 1,
            innerEnd: closeIdx,
            content: tex
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 3) 图片嵌入 ![[file]] 或 ![alt](url)
    if (ch === "!" && s[i + 1] === "[" && s[i + 2] === "[") {
      const endWiki = s.indexOf("]]", i + 3);
      if (endWiki > i + 3) {
        const rawTarget = s.slice(i + 3, endWiki);
        const [target, alt] = rawTarget.split("|");
        tokens.push({
          type: "image-wiki",
          start: i,
          end: endWiki + 2,
          target: (target || "").trim(),
          alt: (alt || target || "").trim()
        });
        i = endWiki + 2;
        continue;
      }
    }
    if (ch === "!" && s[i + 1] === "[") {
      const m = s.slice(i).match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
      if (m) {
        tokens.push({
          type: "image",
          start: i,
          end: i + m[0].length,
          alt: m[1],
          url: m[2]
        });
        i += m[0].length;
        continue;
      }
    }

    // 4) 双链 [[target]] 或 [[target|alias]]
    if (ch === "[" && s[i + 1] === "[") {
      const endWiki = s.indexOf("]]", i + 2);
      if (endWiki > i + 2) {
        const inner = s.slice(i + 2, endWiki);
        const pipeIdx = inner.indexOf("|");
        const labelStart = pipeIdx >= 0 ? i + 2 + pipeIdx + 1 : i + 2;
        tokens.push({
          type: "wikilink",
          start: i,
          end: endWiki + 2,
          innerStart: labelStart,
          innerEnd: endWiki,
          target: (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim(),
          label: (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner).trim()
        });
        i = endWiki + 2;
        continue;
      }
    }

    // 5) 标准链接 [label](url)
    if (ch === "[") {
      const m = s.slice(i).match(/^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
      if (m) {
        tokens.push({
          type: "link",
          start: i,
          end: i + m[0].length,
          innerStart: i + 1,
          innerEnd: i + 1 + m[1].length,
          label: m[1],
          url: m[2]
        });
        i += m[0].length;
        continue;
      }
    }

    // 6) 三星粗斜体 ***text***
    if (s.startsWith("***", i) && s[i + 3] && !/\s/.test(s[i + 3])) {
      const closeIdx = s.indexOf("***", i + 3);
      if (closeIdx > i + 3 && !/\s/.test(s[closeIdx - 1])) {
        tokens.push({
          type: "strong-em",
          start: i,
          end: closeIdx + 3,
          innerStart: i + 3,
          innerEnd: closeIdx
        });
        i = closeIdx + 3;
        continue;
      }
    }

    // 7) 双符样式：**加粗** / ==高亮== / ~~删除线~~ / ++下划线++
    const twoChar = s.slice(i, i + 2);
    const twoMap = { "**": "strong", "==": "mark", "~~": "del", "++": "u" };
    if (twoMap[twoChar] && s[i + 2] && !/\s/.test(s[i + 2])) {
      const closeIdx = s.indexOf(twoChar, i + 2);
      if (closeIdx > i + 2 && !/\s/.test(s[closeIdx - 1])) {
        tokens.push({
          type: twoMap[twoChar],
          start: i,
          end: closeIdx + 2,
          innerStart: i + 2,
          innerEnd: closeIdx
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // 8) 单星斜体 *text*
    if (ch === "*" && s[i + 1] !== "*" && s[i + 1] && !/\s/.test(s[i + 1])) {
      let closeIdx = -1;
      for (let j = i + 1; j < n; j += 1) {
        if (s[j] === "*" && s[j - 1] !== "\\" && s[j - 1] !== "*" && s[j + 1] !== "*") {
          if (!/\s/.test(s[j - 1])) {
            closeIdx = j;
            break;
          }
        }
      }
      if (closeIdx > i + 1) {
        tokens.push({
          type: "em",
          start: i,
          end: closeIdx + 1,
          innerStart: i + 1,
          innerEnd: closeIdx
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // 9) 上标 ^text^ 与下标 ~text~（不含空格）
    if ((ch === "^" || ch === "~") && s[i + 1] !== ch && s[i + 1] && !/\s/.test(s[i + 1])) {
      const closeIdx = s.indexOf(ch, i + 1);
      if (closeIdx > i + 1 && closeIdx - i <= 24) {
        const inner = s.slice(i + 1, closeIdx);
        if (!/\s/.test(inner)) {
          tokens.push({
            type: ch === "^" ? "sup" : "sub",
            start: i,
            end: closeIdx + 1,
            innerStart: i + 1,
            innerEnd: closeIdx
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 10) 行内标签 #标签（前面为空或空白/中文标点，排除纯数字）
    if (ch === "#" && (i === startOffset || /[\s，。；、]/.test(s[i - 1]))) {
      const m = s.slice(i).match(/^#([^\s#`[\](){}<>,.;:!?，。；：！？]+)/);
      if (m && !/^\d+$/.test(m[1])) {
        tokens.push({
          type: "tag",
          start: i,
          end: i + m[0].length,
          innerStart: i,
          innerEnd: i + m[0].length
        });
        i += m[0].length;
        continue;
      }
    }

    i += 1;
  }

  return tokens;
}

/**
 * 智能回车续行计算（纯函数）：
 * - 列表/待办/有序/引用行有内容 -> 自动延续下一行前缀（有序自动 +1）
 * - 空的列表/待办/引用行按回车 -> 清除当前行前缀并退出列表
 */
function computeSmartEnter(lineText, cursorCol) {
  const line = String(lineText || "");
  if (cursorCol < line.length) return null; // 行中回车走默认换行

  // 1) 待办
  let m = line.match(/^(\s*(?:>\s*)*)(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/);
  if (m) {
    if (!m[4].trim()) return { replaceLine: m[1] ? "" : "" };
    return { insert: "\n" + m[1] + m[2] + m[3] + " [ ] " };
  }

  // 2) 无序列表
  m = line.match(/^(\s*(?:>\s*)*)(\s*)([-*+])\s+(.*)$/);
  if (m) {
    if (!m[4].trim()) return { replaceLine: "" };
    return { insert: "\n" + m[1] + m[2] + m[3] + " " };
  }

  // 3) 有序列表
  m = line.match(/^(\s*(?:>\s*)*)(\s*)(\d+)([.)])\s+(.*)$/);
  if (m) {
    if (!m[5].trim()) return { replaceLine: "" };
    const nextNum = Number(m[3]) + 1;
    return { insert: "\n" + m[1] + m[2] + nextNum + m[4] + " " };
  }

  // 4) 纯引用块
  m = line.match(/^(\s*(?:>\s*)+)(.*)$/);
  if (m) {
    if (!m[2].trim()) return { replaceLine: "" };
    const prefix = m[1].endsWith(" ") ? m[1] : m[1] + " ";
    return { insert: "\n" + prefix };
  }

  return null;
}

/**
 * 统一格式转换纯函数：兼容 CM6 与 textarea，返回 { from, to, insert, selStart, selEnd }。
 */
function formatEditorAction(docText, start, end, action, payload) {
  const val = String(docText || "");
  const s = Math.max(0, Math.min(val.length, Number(start) || 0));
  const e = Math.max(s, Math.min(val.length, Number(end) || s));
  const sel = val.slice(s, e);

  if (action === "insert") {
    const token = String(payload || "");
    return { from: s, to: e, insert: token, selStart: s + token.length, selEnd: s + token.length };
  }

  if (action === "prompt") {
    const q = String(payload || "").trim();
    const before = val.slice(0, e);
    const lead = before.trim()
      ? (before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n")
      : "";
    const block = lead + "## " + q + "\n";
    return { from: e, to: e, insert: block, selStart: e + block.length, selEnd: e + block.length };
  }

  if (action === "timestamp") {
    const now = payload instanceof Date ? payload : new Date();
    const hm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n\n" : "";
    const stamp = prefix + "### " + hm + "\n";
    return { from: s, to: e, insert: stamp, selStart: s + stamp.length, selEnd: s + stamp.length };
  }

  if (action === "h1" || action === "h2" || action === "h3") {
    const hashes = action === "h1" ? "#" : (action === "h3" ? "###" : "##");
    const lineStart = val.lastIndexOf("\n", s - 1) + 1;
    const lineEndIdx = val.indexOf("\n", lineStart);
    const lineEnd = lineEndIdx < 0 ? val.length : lineEndIdx;
    const curLine = val.slice(lineStart, lineEnd);
    const exactRe = new RegExp("^(\\s*)" + hashes + "\\s+");
    if (exactRe.test(curLine)) {
      const stripped = curLine.replace(exactRe, "$1");
      const delta = curLine.length - stripped.length;
      return { from: lineStart, to: lineEnd, insert: stripped, selStart: Math.max(lineStart, s - delta), selEnd: Math.max(lineStart, e - delta) };
    }
    const anyHeading = /^(\s*)#{1,6}\s+/.exec(curLine);
    if (anyHeading) {
      const replaced = curLine.replace(/^(\s*)#{1,6}\s+/, "$1" + hashes + " ");
      const delta = replaced.length - curLine.length;
      return { from: lineStart, to: lineEnd, insert: replaced, selStart: Math.max(lineStart, s + delta), selEnd: Math.max(lineStart, e + delta) };
    }
    const prefix = hashes + " ";
    return { from: lineStart, to: lineStart, insert: prefix, selStart: s + prefix.length, selEnd: e + prefix.length };
  }

  if (action === "strike") {
    if (sel.startsWith("~~") && sel.endsWith("~~") && sel.length > 4) {
      const inner = sel.slice(2, -2);
      return { from: s, to: e, insert: inner, selStart: s, selEnd: s + inner.length };
    }
    const body = sel || "删除线";
    return { from: s, to: e, insert: "~~" + body + "~~", selStart: s + 2, selEnd: s + 2 + body.length };
  }

  if (action === "inline-code") {
    if (sel.startsWith("`") && sel.endsWith("`") && sel.length > 2) {
      const inner = sel.slice(1, -1);
      return { from: s, to: e, insert: inner, selStart: s, selEnd: s + inner.length };
    }
    const body = sel || "code";
    return { from: s, to: e, insert: "`" + body + "`", selStart: s + 1, selEnd: s + 1 + body.length };
  }

  if (action === "ordered") {
    const lines = (sel || "条目内容").split("\n").map((l, idx) => (idx + 1) + ". " + l).join("\n");
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n" : "";
    return { from: s, to: e, insert: prefix + lines, selStart: s + prefix.length + 3, selEnd: s + prefix.length + lines.length };
  }

  if (action === "codeblock") {
    const body = sel || "// code";
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n" : "";
    const block = prefix + "```\n" + body + "\n```";
    return { from: s, to: e, insert: block, selStart: s + prefix.length + 4, selEnd: s + prefix.length + 4 + body.length };
  }

  if (action === "table") {
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n\n" : "";
    const block = prefix + "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n";
    return { from: s, to: e, insert: block, selStart: s + prefix.length + 2, selEnd: s + prefix.length + 5 };
  }

  if (action === "bold") {
    if (sel.startsWith("**") && sel.endsWith("**") && sel.length > 4) {
      const inner = sel.slice(2, -2);
      return { from: s, to: e, insert: inner, selStart: s, selEnd: s + inner.length };
    }
    const body = sel || "重点记录";
    return { from: s, to: e, insert: "**" + body + "**", selStart: s + 2, selEnd: s + 2 + body.length };
  }

  if (action === "italic") {
    if (sel.startsWith("*") && sel.endsWith("*") && sel.length > 2) {
      const inner = sel.slice(1, -1);
      return { from: s, to: e, insert: inner, selStart: s, selEnd: s + inner.length };
    }
    const body = sel || "思绪";
    return { from: s, to: e, insert: "*" + body + "*", selStart: s + 1, selEnd: s + 1 + body.length };
  }

  if (action === "highlight") {
    if (sel.startsWith("==") && sel.endsWith("==") && sel.length > 4) {
      const inner = sel.slice(2, -2);
      return { from: s, to: e, insert: inner, selStart: s, selEnd: s + inner.length };
    }
    const body = sel || "闪光时刻";
    return { from: s, to: e, insert: "==" + body + "==", selStart: s + 2, selEnd: s + 2 + body.length };
  }

  if (action === "quote") {
    const lines = (sel || "写下此刻的感悟…").split("\n").map((l) => "> " + l).join("\n");
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n" : "";
    return { from: s, to: e, insert: prefix + lines, selStart: s + prefix.length + 2, selEnd: s + prefix.length + lines.length };
  }

  if (action === "bullet") {
    const lines = (sel || "记一件小事").split("\n").map((l) => "- " + l).join("\n");
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n" : "";
    return { from: s, to: e, insert: prefix + lines, selStart: s + prefix.length + 2, selEnd: s + prefix.length + lines.length };
  }

  if (action === "task") {
    const lines = (sel || "明日想做的事").split("\n").map((l) => "- [ ] " + l).join("\n");
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n" : "";
    return { from: s, to: e, insert: prefix + lines, selStart: s + prefix.length + 6, selEnd: s + prefix.length + lines.length };
  }

  if (action === "math") {
    if (sel && !sel.includes("\n")) {
      return { from: s, to: e, insert: "$" + sel + "$", selStart: s + 1, selEnd: s + 1 + sel.length };
    }
    const eq = sel || "E = mc^2";
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n" : "";
    const block = prefix + "$$\n" + eq + "\n$$";
    return { from: s, to: e, insert: block, selStart: s + prefix.length + 3, selEnd: s + prefix.length + 3 + eq.length };
  }

  if (action === "hr") {
    const prefix = s > 0 && val[s - 1] !== "\n" ? "\n\n" : "";
    const block = prefix + "---\n";
    return { from: s, to: e, insert: block, selStart: s + block.length, selEnd: s + block.length };
  }

  return null;
}

/* ---------------- CodeMirror 6 即时渲染编辑器实现 ---------------- */

function loadRuntimeModules() {
  let cmView = null;
  let cmState = null;
  let cmCommands = null;
  let obs = null;
  try { cmView = require("@codemirror/view"); } catch (e) { /* ignore */ }
  try { cmState = require("@codemirror/state"); } catch (e) { /* ignore */ }
  try { cmCommands = require("@codemirror/commands"); } catch (e) { /* ignore */ }
  try { obs = require("obsidian"); } catch (e) { /* ignore */ }
  if (!cmView || !cmState || !cmView.EditorView || !cmState.EditorState || !cmView.Decoration || !cmState.StateField) {
    return null;
  }
  return { cmView, cmState, cmCommands, obs };
}

function renderCellInline(container, text) {
  const tokens = parseDiaryInlineTokens(text, 0);
  let cursor = 0;
  for (const tok of tokens) {
    if (tok.start > cursor) {
      container.appendChild(document.createTextNode(text.slice(cursor, tok.start)));
    }
    if (tok.type === "code") {
      const code = document.createElement("code");
      code.textContent = tok.content;
      container.appendChild(code);
    } else if (tok.type === "strong" || tok.type === "strong-em") {
      const strong = document.createElement("strong");
      strong.textContent = text.slice(tok.innerStart, tok.innerEnd);
      container.appendChild(strong);
    } else if (tok.type === "em") {
      const em = document.createElement("em");
      em.textContent = text.slice(tok.innerStart, tok.innerEnd);
      container.appendChild(em);
    } else if (tok.type === "mark") {
      const mark = document.createElement("mark");
      mark.textContent = text.slice(tok.innerStart, tok.innerEnd);
      container.appendChild(mark);
    } else if (tok.type === "del") {
      const del = document.createElement("del");
      del.textContent = text.slice(tok.innerStart, tok.innerEnd);
      container.appendChild(del);
    } else if (tok.type === "link" || tok.type === "wikilink") {
      const span = document.createElement("span");
      span.className = "helm-je-link";
      span.textContent = tok.label || text.slice(tok.innerStart, tok.innerEnd);
      container.appendChild(span);
    } else {
      container.appendChild(document.createTextNode(text.slice(tok.start, tok.end)));
    }
    cursor = tok.end;
  }
  if (cursor < text.length) {
    container.appendChild(document.createTextNode(text.slice(cursor)));
  }
}

function mountMathInto(el, tex, displayMode, obs) {
  el.textContent = "";
  const tryRender = () => {
    if (!obs || typeof obs.renderMath !== "function") return false;
    try {
      const node = obs.renderMath(tex, displayMode);
      if (node) {
        el.textContent = "";
        el.appendChild(node);
        if (typeof obs.finishRenderMath === "function") {
          void Promise.resolve(obs.finishRenderMath()).catch(() => {});
        }
        return true;
      }
    } catch (e) {
      /* ignore */
    }
    return false;
  };
  if (tryRender()) return;
  const fallback = document.createElement("span");
  fallback.className = "helm-je-math-fallback";
  fallback.textContent = tex;
  el.appendChild(fallback);
  if (obs && typeof obs.loadMathJax === "function") {
    void Promise.resolve(obs.loadMathJax()).then(() => {
      if (el.isConnected) tryRender();
    }).catch(() => {});
  }
}

function resolveVaultImageSrc(app, sourcePath, target) {
  const t = String(target || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t) || /^data:image\//i.test(t)) return t;
  if (!app || !app.vault) return "";
  let file = null;
  if (app.metadataCache && typeof app.metadataCache.getFirstLinkpathDest === "function") {
    file = app.metadataCache.getFirstLinkpathDest(t, sourcePath || "");
  }
  if (!file && typeof app.vault.getAbstractFileByPath === "function") {
    file = app.vault.getAbstractFileByPath(t);
  }
  if (file && typeof app.vault.getResourcePath === "function") {
    return app.vault.getResourcePath(file);
  }
  return "";
}

// 只对尚未填写正文的日记定位到标题下一行，不挪动已有笔记的内容。
function initialAnchor(text, startAfterTitle) {
  return startAfterTitle && /^#[ \t]+[^\n]+\n\s*$/.test(text) ? text.indexOf("\n") + 1 : 0;
}

// 外部修改只替换发生变化的范围，让两个编辑器都能保留其余位置的选区。
function externalChange(current, nextText) {
  const next = String(nextText || "").replace(/\r\n?/g, "\n");
  if (current === next) return null;
  let from = 0;
  let to = current.length;
  let end = next.length;
  while (from < to && from < end && current[from] === next[from]) from++;
  while (to > from && end > from && current[to - 1] === next[end - 1]) {
    to--;
    end--;
  }
  return { from, to, insert: next.slice(from, end) };
}

// 拼音组合由输入法掌管。CodeMirror 可能在 compositionend 后才处理最后一次 DOM
// 变更，因此让它先完成同步，再恢复装饰并提交正文。切页后不再回调旧编辑器。
function trackComposition(input, onCommit) {
  const target = input.editContext || input;
  let active = false;
  let disposed = false;
  const start = () => { active = true; };
  const end = () => {
    if (!active) return;
    active = false;
    queueMicrotask(() => {
      if (!disposed && !active) onCommit();
    });
  };
  target.addEventListener("compositionstart", start, true);
  target.addEventListener("compositionupdate", start, true);
  target.addEventListener("compositionend", end);
  input.addEventListener("blur", end);
  return {
    isActive: () => active,
    destroy() {
      disposed = true;
      target.removeEventListener("compositionstart", start, true);
      target.removeEventListener("compositionupdate", start, true);
      target.removeEventListener("compositionend", end);
      input.removeEventListener("blur", end);
    }
  };
}

function createJournalEditor(options) {
  const {
    parent,
    value,
    placeholderText,
    sourceMode,
    app,
    sourcePath,
    onChange,
    onSave,
    onToggleSource,
    onEscape,
    onActivity,
    onCursorLineChange,
    scrollContainer
  } = options || {};

  const rt = loadRuntimeModules();
  if (!rt) {
    return createFallbackTextareaEditor(options);
  }

  const { cmView, cmState, cmCommands, obs } = rt;
  const { EditorView, Decoration, WidgetType, keymap, placeholder } = cmView;
  const { EditorState, StateEffect, StateField, Prec } = cmState;

  const setSourceModeEffect = StateEffect.define();
  const refreshAfterComposition = StateEffect.define();
  let composition;

  class HrWidget extends WidgetType {
    toDOM() {
      const wrap = document.createElement("span");
      wrap.className = "helm-je-hr-widget";
      wrap.setAttribute("aria-hidden", "true");
      wrap.appendChild(document.createElement("hr"));
      return wrap;
    }
    ignoreEvent() { return false; }
  }

  class BulletWidget extends WidgetType {
    toDOM() {
      const dot = document.createElement("span");
      dot.className = "helm-je-bullet";
      dot.textContent = "•";
      dot.setAttribute("aria-hidden", "true");
      return dot;
    }
    ignoreEvent() { return false; }
  }

  class CheckboxWidget extends WidgetType {
    constructor(checked, boxPos) {
      super();
      this.checked = checked;
      this.boxPos = boxPos;
    }
    eq(other) {
      return other.checked === this.checked && other.boxPos === this.boxPos;
    }
    toDOM(view) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "helm-je-checkbox";
      input.checked = this.checked;
      input.setAttribute("aria-label", this.checked ? "已完成待办" : "未完成待办");
      input.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const nextChar = this.checked ? " " : "x";
        view.dispatch({
          changes: { from: this.boxPos, to: this.boxPos + 1, insert: nextChar }
        });
      });
      return input;
    }
    ignoreEvent() { return true; }
  }

  class CodeLangWidget extends WidgetType {
    constructor(lang) {
      super();
      this.lang = lang || "code";
    }
    eq(other) { return other.lang === this.lang; }
    toDOM() {
      const badge = document.createElement("span");
      badge.className = "helm-je-code-lang";
      badge.textContent = this.lang;
      return badge;
    }
    ignoreEvent() { return false; }
  }

  class CalloutHeaderWidget extends WidgetType {
    constructor(calloutType, title) {
      super();
      this.calloutType = calloutType;
      this.title = title;
    }
    eq(other) { return other.calloutType === this.calloutType && other.title === this.title; }
    toDOM() {
      const head = document.createElement("span");
      head.className = "helm-je-callout-head";
      const iconMap = { note: "📝", tip: "💡", info: "ℹ️", warning: "⚠️", quote: "💬", success: "✅", question: "❓", todo: "☑️" };
      const icon = iconMap[this.calloutType] || "📌";
      head.textContent = icon + " " + this.title;
      return head;
    }
    ignoreEvent() { return false; }
  }

  class InlineMathWidget extends WidgetType {
    constructor(tex, pos) {
      super();
      this.tex = tex;
      this.pos = pos;
    }
    eq(other) { return other.tex === this.tex; }
    toDOM(view) {
      const span = document.createElement("span");
      span.className = "helm-je-math-inline";
      mountMathInto(span, this.tex, false, obs);
      span.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.pos + 1 }, scrollIntoView: true });
        view.focus();
      });
      return span;
    }
    ignoreEvent() { return true; }
  }

  class BlockMathWidget extends WidgetType {
    constructor(tex, editPos) {
      super();
      this.tex = tex;
      this.editPos = editPos;
    }
    eq(other) { return other.tex === this.tex && other.editPos === this.editPos; }
    toDOM(view) {
      const box = document.createElement("div");
      box.className = "helm-je-math-block";
      box.title = "点击编辑公式";
      mountMathInto(box, this.tex, true, obs);
      box.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.editPos }, scrollIntoView: true });
        view.focus();
      });
      return box;
    }
    ignoreEvent() { return true; }
  }

  class TableWidget extends WidgetType {
    constructor(tableData, startPos, rowPositions) {
      super();
      this.tableData = tableData;
      this.startPos = startPos;
      this.rowPositions = rowPositions;
      this.sig = JSON.stringify(tableData.headers) + "|" + JSON.stringify(tableData.rows);
    }
    eq(other) { return other.sig === this.sig && other.startPos === this.startPos; }
    toDOM(view) {
      const wrap = document.createElement("div");
      wrap.className = "helm-je-table-wrap";
      wrap.title = "点击表格任意行进入编辑";
      const table = document.createElement("table");
      table.className = "helm-je-table";

      const thead = document.createElement("thead");
      const htr = document.createElement("tr");
      this.tableData.headers.forEach((cell, idx) => {
        const th = document.createElement("th");
        const align = this.tableData.alignments[idx];
        if (align && align !== "left") th.style.textAlign = align;
        renderCellInline(th, cell);
        htr.appendChild(th);
      });
      htr.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.startPos }, scrollIntoView: true });
        view.focus();
      });
      thead.appendChild(htr);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");
      this.tableData.rows.forEach((row, rIdx) => {
        const tr = document.createElement("tr");
        const colCount = Math.max(this.tableData.headers.length, row.cells.length);
        for (let c = 0; c < colCount; c += 1) {
          const td = document.createElement("td");
          const align = this.tableData.alignments[c];
          if (align && align !== "left") td.style.textAlign = align;
          renderCellInline(td, row.cells[c] || "");
          tr.appendChild(td);
        }
        const targetPos = this.rowPositions[rIdx] ?? this.startPos;
        tr.addEventListener("mousedown", (e) => {
          e.preventDefault();
          view.dispatch({ selection: { anchor: targetPos }, scrollIntoView: true });
          view.focus();
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      return wrap;
    }
    ignoreEvent() { return true; }
  }

  class ImageWidget extends WidgetType {
    constructor(src, alt, pos) {
      super();
      this.src = src;
      this.alt = alt;
      this.pos = pos;
    }
    eq(other) { return other.src === this.src && other.alt === this.alt; }
    toDOM(view) {
      const wrap = document.createElement("span");
      wrap.className = "helm-je-img-wrap";
      if (this.src) {
        const img = document.createElement("img");
        img.className = "helm-je-img";
        img.src = this.src;
        img.alt = this.alt || "";
        wrap.appendChild(img);
      } else {
        const chip = document.createElement("span");
        chip.className = "helm-je-img-missing";
        chip.textContent = "🖼️ " + (this.alt || "图片");
        wrap.appendChild(chip);
      }
      wrap.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.pos }, scrollIntoView: true });
        view.focus();
      });
      return wrap;
    }
    ignoreEvent() { return true; }
  }

  const hrWidget = new HrWidget();
  const bulletWidget = new BulletWidget();

  function selectionTouches(state, from, to) {
    for (const r of state.selection.ranges) {
      if (r.from <= to && r.to >= from) return true;
    }
    return false;
  }

  const sourceModeField = StateField.define({
    create() { return Boolean(sourceMode); },
    update(val, tr) {
      for (const ef of tr.effects) {
        if (ef.is(setSourceModeEffect)) return Boolean(ef.value);
      }
      return val;
    }
  });

  function buildDecorations(state) {
    const doc = state.doc;
    const isSource = state.field(sourceModeField);
    const lines = [];
    for (let ln = 1; ln <= doc.lines; ln += 1) lines.push(doc.line(ln).text);
    const { lineMeta, mathBlocks, tableBlocks } = parseDiaryBlocks(lines);
    const ranges = [];

    const addLine = (pos, cls) => ranges.push(Decoration.line({ class: cls }).range(pos));
    const addMark = (from, to, cls) => {
      if (to > from) ranges.push(Decoration.mark({ class: cls }).range(from, to));
    };
    const addReplace = (from, to, spec) => {
      if (to >= from) ranges.push(Decoration.replace(spec).range(from, to));
    };

    const decorateInline = (line, startCol) => {
      const tokens = parseDiaryInlineTokens(line.text, startCol);
      for (const tok of tokens) {
        const absStart = line.from + tok.start;
        const absEnd = line.from + tok.end;
        const active = isSource || selectionTouches(state, absStart, absEnd);

        if (tok.type === "code") {
          const iStart = line.from + tok.innerStart;
          const iEnd = line.from + tok.innerEnd;
          if (active) {
            addMark(absStart, iStart, "helm-je-fmt");
            addMark(iStart, iEnd, "helm-je-inline-code");
            addMark(iEnd, absEnd, "helm-je-fmt");
          } else {
            addReplace(absStart, iStart, {});
            addMark(iStart, iEnd, "helm-je-inline-code");
            addReplace(iEnd, absEnd, {});
          }
          continue;
        }

        if (tok.type === "math") {
          if (active) {
            addMark(absStart, absStart + 1, "helm-je-fmt");
            addMark(absStart + 1, absEnd - 1, "helm-je-math-src");
            addMark(absEnd - 1, absEnd, "helm-je-fmt");
          } else {
            addReplace(absStart, absEnd, { widget: new InlineMathWidget(tok.content, absStart) });
          }
          continue;
        }

        if (tok.type === "image" || tok.type === "image-wiki") {
          if (active) {
            addMark(absStart, absEnd, "helm-je-fmt");
          } else {
            const rawUrl = tok.type === "image" ? tok.url : tok.target;
            const src = resolveVaultImageSrc(app, sourcePath, rawUrl);
            addReplace(absStart, absEnd, { widget: new ImageWidget(src, tok.alt, absStart) });
          }
          continue;
        }

        if (tok.type === "link" || tok.type === "wikilink") {
          const iStart = line.from + tok.innerStart;
          const iEnd = line.from + tok.innerEnd;
          if (active) {
            addMark(absStart, iStart, "helm-je-fmt");
            addMark(iStart, iEnd, "helm-je-link");
            addMark(iEnd, absEnd, "helm-je-fmt");
          } else {
            addReplace(absStart, iStart, {});
            addMark(iStart, iEnd, "helm-je-link");
            addReplace(iEnd, absEnd, {});
          }
          continue;
        }

        if (tok.type === "tag") {
          addMark(absStart, absEnd, "helm-je-tag");
          continue;
        }

        // 样式成对标记：strong / em / strong-em / mark / del / u / sup / sub
        const iStart = line.from + tok.innerStart;
        const iEnd = line.from + tok.innerEnd;
        const clsMap = {
          strong: "helm-je-strong",
          em: "helm-je-em",
          "strong-em": "helm-je-strong helm-je-em",
          mark: "helm-je-mark",
          del: "helm-je-del",
          u: "helm-je-u",
          sup: "helm-je-sup",
          sub: "helm-je-sub"
        };
        const cls = clsMap[tok.type];
        if (!cls) continue;
        if (active) {
          addMark(absStart, iStart, "helm-je-fmt");
          addMark(iStart, iEnd, cls);
          addMark(iEnd, absEnd, "helm-je-fmt");
        } else {
          addReplace(absStart, iStart, {});
          addMark(iStart, iEnd, cls);
          addReplace(iEnd, absEnd, {});
        }
      }
    };

    const decoratePlainMeta = (line, meta) => {
      if (!meta) return;
      if (meta.type === "heading") {
        addLine(line.from, "helm-je-h helm-je-h" + meta.level + (!isSource && meta.afterHr ? " helm-je-after-hr" : ""));
        const mFrom = line.from + meta.markerFrom;
        const mTo = line.from + meta.markerTo;
        if (isSource || selectionTouches(state, line.from, line.to)) {
          addMark(mFrom, mTo, "helm-je-fmt");
        } else if (mTo > mFrom) {
          addReplace(mFrom, mTo, {});
        }
        decorateInline(line, meta.contentStart);
        return;
      }

      if (meta.type === "task") {
        addLine(line.from, "helm-je-list helm-je-list-d" + meta.depth + (meta.checked ? " is-checked" : ""));
        const mFrom = line.from + meta.markerFrom;
        const mTo = line.from + meta.markerTo;
        const bodyFrom = line.from + meta.contentStart;
        if (isSource || selectionTouches(state, mFrom, mTo)) {
          addMark(mFrom, mTo, "helm-je-fmt");
        } else {
          addReplace(mFrom, mTo, { widget: new CheckboxWidget(meta.checked, line.from + meta.boxPos) });
        }
        if (meta.checked && line.to > bodyFrom) {
          addMark(bodyFrom, line.to, "helm-je-task-done");
        }
        decorateInline(line, meta.contentStart);
        return;
      }

      if (meta.type === "ul") {
        addLine(line.from, "helm-je-list helm-je-list-d" + meta.depth);
        const mFrom = line.from + meta.markerFrom;
        const mTo = line.from + meta.markerTo;
        if (isSource || selectionTouches(state, mFrom, Math.min(line.to, mTo + 1))) {
          addMark(mFrom, mTo, "helm-je-fmt");
        } else {
          addReplace(mFrom, mTo, { widget: bulletWidget });
        }
        decorateInline(line, meta.contentStart);
        return;
      }

      if (meta.type === "ol") {
        addLine(line.from, "helm-je-list helm-je-list-d" + meta.depth);
        addMark(line.from + meta.markerFrom, line.from + meta.markerTo, "helm-je-ol-num");
        decorateInline(line, meta.contentStart);
        return;
      }

      decorateInline(line, meta.contentStart || 0);
    };

    const handledMathBlocks = new Set();
    const handledTableBlocks = new Set();

    for (let idx = 0; idx < safeLinesLen(doc); idx += 1) {
      const line = doc.line(idx + 1);
      const meta = lineMeta[idx];
      if (!meta) continue;

      // 块级公式 $$...$$
      if (meta.type === "math-block") {
        const blk = mathBlocks[meta.blockIndex];
        if (handledMathBlocks.has(meta.blockIndex)) continue;
        const bFrom = doc.line(blk.startLine + 1).from;
        const bTo = doc.line(blk.endLine + 1).to;
        if (!isSource && blk.tex && !selectionTouches(state, bFrom, bTo)) {
          handledMathBlocks.add(meta.blockIndex);
          const editLine = blk.endLine > blk.startLine ? doc.line(blk.startLine + 2) : doc.line(blk.startLine + 1);
          addReplace(bFrom, bTo, {
            widget: new BlockMathWidget(blk.tex, editLine.from),
            block: true
          });
          continue;
        }
        // 光标位于公式内或源码模式：高亮围栏
        addLine(line.from, "helm-je-math-line");
        if (/^\s*\$\$\s*$/.test(line.text)) addMark(line.from, line.to, "helm-je-fmt");
        continue;
      }

      // Markdown 表格
      if (meta.type === "table") {
        const tbl = tableBlocks[meta.blockIndex];
        if (handledTableBlocks.has(meta.blockIndex)) continue;
        const tFrom = doc.line(tbl.startLine + 1).from;
        const tTo = doc.line(tbl.endLine + 1).to;
        if (!isSource && !selectionTouches(state, tFrom, tTo)) {
          handledTableBlocks.add(meta.blockIndex);
          const rowPositions = tbl.rows.map((r) => doc.line(r.line + 1).from);
          addReplace(tFrom, tTo, {
            widget: new TableWidget(tbl, tFrom, rowPositions),
            block: true
          });
          continue;
        }
        addLine(line.from, "helm-je-table-src");
        continue;
      }

      // 围栏代码块
      if (meta.type === "code-begin") {
        addLine(line.from, "helm-je-code-line helm-je-code-begin");
        if (!isSource && !selectionTouches(state, line.from, line.to) && line.to > line.from) {
          addReplace(line.from, line.to, { widget: new CodeLangWidget(meta.lang) });
        } else {
          addMark(line.from, line.to, "helm-je-fmt");
        }
        continue;
      }
      if (meta.type === "code-line") {
        addLine(line.from, "helm-je-code-line");
        continue;
      }
      if (meta.type === "code-end") {
        addLine(line.from, "helm-je-code-line helm-je-code-end" + (!isSource && !selectionTouches(state, line.from, line.to) ? " is-dim" : ""));
        addMark(line.from, line.to, "helm-je-fmt");
        continue;
      }

      // 分割线
      if (meta.type === "hr") {
        if (!isSource && !selectionTouches(state, line.from, line.to) && line.to > line.from) {
          addLine(line.from, "helm-je-hr-line");
          addReplace(line.from, line.to, { widget: hrWidget });
        } else {
          addLine(line.from, "helm-je-hr-raw");
          addMark(line.from, line.to, "helm-je-fmt");
        }
        continue;
      }

      // 引用块 / Callout
      if (meta.type === "quote") {
        const cls = ["helm-je-quote", "helm-je-quote-d" + meta.quoteDepth];
        if (meta.isFirst) cls.push("helm-je-quote-first");
        if (meta.isLast) cls.push("helm-je-quote-last");
        if (meta.calloutType) cls.push("helm-je-callout-title");
        addLine(line.from, cls.join(" "));

        const qTo = line.from + meta.quoteLen;
        if (meta.calloutType) {
          if (!isSource && !selectionTouches(state, line.from, line.to)) {
            addReplace(line.from, line.to, { widget: new CalloutHeaderWidget(meta.calloutType, meta.calloutTitle) });
          } else {
            addMark(line.from, qTo, "helm-je-fmt");
          }
          continue;
        }

        if (isSource || selectionTouches(state, line.from, qTo)) {
          addMark(line.from, qTo, "helm-je-fmt");
        } else if (qTo > line.from) {
          addReplace(line.from, qTo, {});
        }
        decoratePlainMeta(line, meta.inner);
        continue;
      }

      // 分隔线紧邻的语法空行：即时渲染态压缩高度，光标落入时自动恢复便于输入
      if (!isSource && meta.nearHrBlank && !selectionTouches(state, line.from, line.to)) {
        addLine(line.from, "helm-je-blank-near-hr");
        continue;
      }

      // 常规行：标题 / 待办 / 列表 / 段落
      decoratePlainMeta(line, meta);
    }

    return Decoration.set(ranges, true);
  }

  function safeLinesLen(doc) {
    return doc ? doc.lines : 0;
  }

  const liveDecorationsField = StateField.define({
    create(state) { return buildDecorations(state); },
    update(deco, tr) {
      if (composition?.isActive()) return deco.map(tr.changes);
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setSourceModeEffect) || e.is(refreshAfterComposition))) {
        return buildDecorations(tr.state);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f)
  });

  let suppressChange = false;
  let currentSourceMode = Boolean(sourceMode);
  const initialText = String(value || "").replace(/\r\n?/g, "\n");
  let publishedText = initialText;
  const publish = (doc) => {
    const next = doc.toString();
    if (next === publishedText) return;
    publishedText = next;
    if (!suppressChange && typeof onChange === "function") onChange(next);
  };

  const runActionOnView = (view, action, payload) => {
    const sel = view.state.selection.main;
    const text = view.state.doc.toString();
    const res = formatEditorAction(text, sel.from, sel.to, action, payload);
    if (!res) return false;
    view.dispatch({
      changes: { from: res.from, to: res.to, insert: res.insert },
      selection: { anchor: res.selStart, head: res.selEnd },
      scrollIntoView: true
    });
    view.focus();
    return true;
  };

  const smartKeymap = Prec.high(keymap.of([
    {
      key: "Enter",
      run(view) {
        if (composition?.isActive() || view.composing) return false;
        const sel = view.state.selection.main;
        if (!sel.empty) return false;
        const line = view.state.doc.lineAt(sel.from);
        const col = sel.from - line.from;
        const plan = computeSmartEnter(line.text, col);
        if (!plan) return false;
        if (typeof plan.replaceLine === "string") {
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: plan.replaceLine },
            selection: { anchor: line.from + plan.replaceLine.length },
            scrollIntoView: true
          });
          return true;
        }
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: plan.insert },
          selection: { anchor: sel.from + plan.insert.length },
          scrollIntoView: true
        });
        return true;
      }
    },
    {
      key: "Tab",
      run(view) {
        if (composition?.isActive() || view.composing) return false;
        const sel = view.state.selection.main;
        const line = view.state.doc.lineAt(sel.from);
        if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line.text)) {
          view.dispatch({
            changes: { from: line.from, to: line.from, insert: "  " },
            selection: { anchor: sel.from + 2, head: sel.to + 2 }
          });
          return true;
        }
        return false;
      }
    },
    {
      key: "Shift-Tab",
      run(view) {
        if (composition?.isActive() || view.composing) return false;
        const sel = view.state.selection.main;
        const line = view.state.doc.lineAt(sel.from);
        const m = line.text.match(/^( {1,2}|\t)/);
        if (m) {
          const cut = m[1].length;
          view.dispatch({
            changes: { from: line.from, to: line.from + cut, insert: "" },
            selection: { anchor: Math.max(line.from, sel.from - cut), head: Math.max(line.from, sel.to - cut) }
          });
          return true;
        }
        return false;
      }
    },
    {
      key: "Mod-b",
      run(view) { return runActionOnView(view, "bold"); }
    },
    {
      key: "Mod-i",
      run(view) { return runActionOnView(view, "italic"); }
    },
    {
      key: "Mod-s",
      run() {
        if (typeof onSave === "function") onSave();
        return true;
      }
    },
    {
      key: "Mod-e",
      run() {
        if (typeof onToggleSource === "function") onToggleSource();
        return true;
      }
    },
    {
      key: "Escape",
      run() {
        if (composition?.isActive()) return false;
        if (typeof onEscape === "function") return Boolean(onEscape());
        return false;
      }
    }
  ]));

  const extensions = [
    sourceModeField,
    liveDecorationsField,
    EditorView.lineWrapping,
    smartKeymap,
    EditorView.updateListener.of((update) => {
      if (update.docChanged || update.selectionSet) {
        if (!suppressChange && typeof onActivity === "function") onActivity();
        if (composition?.isActive()) return;
        if (typeof onCursorLineChange === "function") {
          try {
            const lineNo = update.state.doc.lineAt(update.state.selection.main.head).number - 1;
            onCursorLineChange(lineNo);
          } catch (e) { /* ignore */ }
        }
      }
      if (update.docChanged) publish(update.state.doc);
    })
  ];

  if (placeholder && placeholderText) {
    extensions.push(placeholder(placeholderText));
  }
  if (cmCommands) {
    if (typeof cmCommands.history === "function") extensions.push(cmCommands.history());
    if (Array.isArray(cmCommands.historyKeymap)) extensions.push(keymap.of(cmCommands.historyKeymap));
    if (Array.isArray(cmCommands.defaultKeymap)) extensions.push(keymap.of(cmCommands.defaultKeymap));
  }

  const host = document.createElement("div");
  host.className = "helm-je-host" + (currentSourceMode ? " is-source-mode" : " is-live-mode");
  parent.appendChild(host);

  const view = new EditorView({
    state: EditorState.create({
      doc: initialText,
      selection: { anchor: initialAnchor(initialText, options.startAfterTitle) },
      extensions
    }),
    // The writing surface is projected through a slot. Its focus and selection
    // still belong to the light DOM, not the desk's surrounding shadow root.
    root: host.getRootNode(),
    parent: host
  });
  composition = trackComposition(view.contentDOM, () => {
    view.dispatch({ effects: refreshAfterComposition.of(null) });
    publish(view.state.doc);
  });

  return {
    isCodeMirror: true,
    isComposing: composition.isActive,
    el: host,
    getValue() {
      return view.state.doc.toString();
    },
    setValue(nextText) {
      if (composition.isActive()) return;
      const changes = externalChange(view.state.doc.toString(), nextText);
      if (!changes) return;
      suppressChange = true;
      try {
        view.dispatch({ changes });
      } finally {
        suppressChange = false;
      }
    },
    setSourceMode(flag) {
      currentSourceMode = Boolean(flag);
      host.classList.toggle("is-source-mode", currentSourceMode);
      host.classList.toggle("is-live-mode", !currentSourceMode);
      view.dispatch({ effects: setSourceModeEffect.of(currentSourceMode) });
    },
    getSourceMode() {
      return currentSourceMode;
    },
    applyFormat(action, payload) {
      return runActionOnView(view, action, payload);
    },
    insertText(token) {
      return runActionOnView(view, "insert", token);
    },
    insertPrompt(question) {
      return runActionOnView(view, "prompt", question);
    },
    focus() {
      view.focus();
    },
    scrollToLine(lineZeroBased) {
      const total = view.state.doc.lines || 1;
      const lineNum = Math.max(1, Math.min(total, (Number(lineZeroBased) || 0) + 1));
      const line = view.state.doc.line(lineNum);
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 28 })
      });
      view.focus();
      const scroller = scrollContainer || host.closest(".helm-journal-canvas, .helm-emb-canvas");
      if (scroller && typeof view.coordsAtPos === "function") {
        window.requestAnimationFrame(() => {
          try {
            const coords = view.coordsAtPos(line.from);
            const scRect = scroller.getBoundingClientRect();
            if (coords && scRect) {
              const targetTop = scroller.scrollTop + (coords.top - scRect.top) - 28;
              scroller.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
            }
          } catch (e) { /* ignore */ }
        });
      }
    },
    destroy() {
      composition.destroy();
      try { view.destroy(); } catch (e) { /* ignore */ }
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  };
}

function createFallbackTextareaEditor(options) {
  const {
    parent,
    value,
    placeholderText,
    sourceMode,
    onChange,
    onSave,
    onToggleSource,
    onEscape,
    onActivity,
    onCursorLineChange
  } = options || {};

  let currentSourceMode = Boolean(sourceMode);
  const ta = document.createElement("textarea");
  ta.className = "helm-journal-textarea";
  ta.placeholder = placeholderText || "";
  ta.spellcheck = false;
  ta.value = String(value || "");
  parent.appendChild(ta);
  ta.selectionStart = ta.selectionEnd = initialAnchor(ta.value, options.startAfterTitle);
  let publishedText = ta.value;
  const publish = () => {
    if (ta.value === publishedText) return;
    publishedText = ta.value;
    if (typeof onChange === "function") onChange(ta.value);
  };
  const composition = trackComposition(ta, publish);

  const runAction = (action, payload) => {
    const res = formatEditorAction(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0, action, payload);
    if (!res) return false;
    ta.value = ta.value.slice(0, res.from) + res.insert + ta.value.slice(res.to);
    ta.focus();
    ta.selectionStart = res.selStart;
    ta.selectionEnd = res.selEnd;
    publish();
    return true;
  };

  ta.addEventListener("input", (event) => {
    if (typeof onActivity === "function") onActivity();
    if (!composition.isActive() && !event.isComposing) publish();
  });
  ta.addEventListener("keydown", (event) => {
    if (composition.isActive() || event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (typeof onSave === "function") onSave();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e") {
      event.preventDefault();
      if (typeof onToggleSource === "function") onToggleSource();
    } else if (event.key === "Escape" && typeof onEscape === "function") {
      onEscape();
    }
  });

  return {
    isCodeMirror: false,
    isComposing: composition.isActive,
    el: ta,
    getValue() { return ta.value; },
    setValue(nextText) {
      if (composition.isActive()) return;
      const changes = externalChange(ta.value, nextText);
      if (!changes) return;
      ta.setRangeText(changes.insert, changes.from, changes.to, "preserve");
      publishedText = ta.value;
    },
    setSourceMode(flag) { currentSourceMode = Boolean(flag); },
    getSourceMode() { return currentSourceMode; },
    applyFormat(action, payload) { return runAction(action, payload); },
    insertText(token) { return runAction("insert", token); },
    insertPrompt(question) { return runAction("prompt", question); },
    focus() { ta.focus(); },
    scrollToLine(lineZeroBased) {
      const lines = ta.value.split("\n");
      const target = Math.max(0, Math.min(lines.length - 1, Number(lineZeroBased) || 0));
      let offset = 0;
      for (let i = 0; i < target; i += 1) offset += lines[i].length + 1;
      ta.focus();
      ta.selectionStart = offset;
      ta.selectionEnd = offset;
      if (typeof onCursorLineChange === "function") onCursorLineChange(target);
      const ratio = lines.length > 1 ? target / (lines.length - 1) : 0;
      ta.scrollTop = Math.round(ratio * Math.max(0, ta.scrollHeight - ta.clientHeight));
    },
    destroy() {
      composition.destroy();
      if (ta.parentNode) ta.parentNode.removeChild(ta);
    }
  };
}

module.exports = {
  parseDiaryBlocks,
  parseDiaryInlineTokens,
  computeSmartEnter,
  formatEditorAction,
  createJournalEditor
};
