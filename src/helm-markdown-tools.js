/* =====================================================================
   Helm · Markdown 简约学术工作区（可滚动树形左侧目录 + 极简快速格式栏）
   包含两部分：
   1. 纯函数格式编辑引擎与树形目录结构标准化（便于单元测试）
   2. HelmMarkdownChrome：为 Obsidian Markdown 视图无侵入挂载左侧目录与格式栏
   ===================================================================== */

const { setInlineStyles } = require("./dom-utils.js");
const {
  DIARY_MOODS,
  DIARY_WEATHERS,
  DIARY_STICKER_GROUPS,
  findDiaryMood,
  findDiaryWeather,
  formatDateKey,
  formatDisplayDate,
  inferDateKeyFromName,
  parseDateKey
} = require("./helm-journal-data.js");

const FORMAT_GROUPS = [
  {
    id: "headings",
    items: [
      { id: "h1", label: "H1", title: "一级标题 (# )" },
      { id: "h2", label: "H2", title: "二级标题 (## )" },
      { id: "h3", label: "H3", title: "三级标题 (### )" }
    ]
  },
  {
    id: "inline",
    items: [
      { id: "bold", icon: "bold", label: "B", title: "加粗 (**文字**)" },
      { id: "italic", icon: "italic", label: "I", title: "斜体 (*文字*)" },
      { id: "strike", icon: "strikethrough", label: "S", title: "删除线 (~~文字~~)" },
      { id: "highlight", icon: "highlighter", label: "标", title: "高亮标记 (==文字==)" },
      { id: "inline-code", icon: "code", label: "</>", title: "行内代码 (`code`)" }
    ]
  },
  {
    id: "lists",
    items: [
      { id: "bullet", icon: "list", label: "列", title: "无序列表 (- )" },
      { id: "ordered", icon: "list-ordered", label: "序", title: "有序列表 (1. )" },
      { id: "task", icon: "check-square", label: "待", title: "待办清单 (- [ ] )" },
      { id: "table", icon: "table", label: "表", title: "插入学术三线表格" }
    ]
  },
  {
    id: "blocks",
    items: [
      { id: "quote", icon: "quote", label: "引", title: "引用块 (> )" },
      { id: "codeblock", icon: "square-code", label: "块", title: "代码块 (```)" },
      { id: "math", label: "∑", title: "数学公式 ($...$ / $$...$$)" },
      { id: "callout", icon: "bookmark", label: "注", title: "插入注释块 (Callout)" },
      { id: "link", icon: "link", label: "链", title: "插入链接 ([文字](url))" },
      { id: "hr", icon: "minus", label: "—", title: "插入分隔线 (---)" }
    ]
  },
  {
    id: "history",
    items: [
      { id: "undo", icon: "undo-2", label: "撤", title: "撤销 (Ctrl+Z)" },
      { id: "redo", icon: "redo-2", label: "重", title: "重做 (Ctrl+Y)" }
    ]
  }
];

function comparePos(a, b) {
  if (a.line !== b.line) return a.line - b.line;
  return a.ch - b.ch;
}

function getOrderedSelection(editor) {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  return comparePos(from, to) <= 0 ? { from, to } : { from: to, to: from };
}

function applyInlineFormat(editor, prefix, suffix, placeholder) {
  const { from, to } = getOrderedSelection(editor);
  const selected = editor.getSelection();
  const pLen = prefix.length;
  const sLen = suffix.length;

  // 情况 1：选区本身已经包含前后缀 -> 取消格式
  if (selected.length >= pLen + sLen && selected.startsWith(prefix) && selected.endsWith(suffix)) {
    const inner = selected.slice(pLen, selected.length - sLen);
    editor.replaceRange(inner, from, to);
    const lines = inner.split("\n");
    const endPos = lines.length === 1
      ? { line: from.line, ch: from.ch + inner.length }
      : { line: from.line + lines.length - 1, ch: lines[lines.length - 1].length };
    editor.setSelection(from, endPos);
    return true;
  }

  // 情况 2：同一行内选区外侧紧贴前后缀 -> 取消格式
  if (from.line === to.line && from.ch >= pLen) {
    const lineText = editor.getLine(from.line);
    const before = lineText.slice(from.ch - pLen, from.ch);
    const after = lineText.slice(to.ch, to.ch + sLen);
    if (before === prefix && after === suffix) {
      editor.replaceRange(
        selected,
        { line: from.line, ch: from.ch - pLen },
        { line: to.line, ch: to.ch + sLen }
      );
      editor.setSelection(
        { line: from.line, ch: from.ch - pLen },
        { line: from.line, ch: from.ch - pLen + selected.length }
      );
      return true;
    }
  }

  // 情况 3：有选区 -> 包裹并保持内部文字选中
  if (selected.length > 0) {
    const wrapped = prefix + selected + suffix;
    editor.replaceRange(wrapped, from, to);
    const lines = selected.split("\n");
    const newFrom = { line: from.line, ch: from.ch + pLen };
    const newTo = lines.length === 1
      ? { line: from.line, ch: from.ch + pLen + selected.length }
      : { line: from.line + lines.length - 1, ch: lines[lines.length - 1].length };
    editor.setSelection(newFrom, newTo);
    return true;
  }

  // 情况 4：无选区 -> 插入占位词并选中方便直接输入
  const text = placeholder || "";
  editor.replaceRange(prefix + text + suffix, from, from);
  editor.setSelection(
    { line: from.line, ch: from.ch + pLen },
    { line: from.line, ch: from.ch + pLen + text.length }
  );
  return true;
}

function splitQuotePrefix(line) {
  const raw = String(line || "");
  const m = raw.match(/^(\s*(?:>\s*)+)(.*)$/);
  if (!m) return { quote: "", rawQuoteLen: 0, body: raw };
  const q = m[1].endsWith(" ") ? m[1] : m[1] + " ";
  return { quote: q, rawQuoteLen: m[1].length, body: m[2] };
}

function applyLinePrefix(editor, kind) {
  const { from, to } = getOrderedSelection(editor);
  const startLine = from.line;
  const endLine = to.line > from.line && to.ch === 0 ? to.line - 1 : to.line;
  const rawLines = [];
  for (let i = startLine; i <= endLine; i += 1) {
    rawLines.push(editor.getLine(i));
  }

  const headingLevels = { h1: 1, h2: 2, h3: 3 };
  let nextLines;

  if (kind === "quote") {
    const re = /^(\s*)>\s?/;
    const allMatch = rawLines.every((l) => !l.trim() || re.test(l));
    nextLines = rawLines.map((l) => {
      if (!l.trim()) return allMatch ? l : "> ";
      return allMatch ? l.replace(re, "$1") : l.replace(/^(\s*)/, "$1> ");
    });
  } else {
    // 保留引用块/注释框（> / > >）前缀，让标题、无序列表、有序列表、待办清单在注释内无缝生效
    const parsed = rawLines.map(splitQuotePrefix);
    const nonEmptyBodies = parsed.filter((p) => p.body.trim().length > 0);
    const hasContent = nonEmptyBodies.length > 0;

    if (headingLevels[kind]) {
      const targetPrefix = "#".repeat(headingLevels[kind]) + " ";
      const exactRe = new RegExp("^(\\s*)#{" + headingLevels[kind] + "}\\s+");
      const anyHeadingRe = /^(\s*)#{1,6}\s+/;
      const allMatch = hasContent && nonEmptyBodies.every((p) => exactRe.test(p.body));
      nextLines = parsed.map(({ quote, body }) => {
        if (!body.trim()) return quote ? quote + targetPrefix : body;
        if (allMatch) return quote + body.replace(exactRe, "$1");
        if (anyHeadingRe.test(body)) return quote + body.replace(anyHeadingRe, "$1" + targetPrefix);
        const indent = (body.match(/^\s*/) || [""])[0];
        return quote + indent + targetPrefix + body.slice(indent.length);
      });
    } else if (kind === "bullet") {
      const re = /^(\s*)[-*+]\s+/;
      const allMatch = hasContent && nonEmptyBodies.every((p) => re.test(p.body));
      nextLines = parsed.map(({ quote, body }) => {
        if (!body.trim()) return allMatch ? quote : quote + "- ";
        if (allMatch) return quote + body.replace(re, "$1");
        const stripped = body.replace(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|\d+\.\s+)/, "$1");
        return quote + stripped.replace(/^(\s*)/, "$1- ");
      });
    } else if (kind === "ordered") {
      const re = /^(\s*)\d+\.\s+/;
      const allMatch = hasContent && nonEmptyBodies.every((p) => re.test(p.body));
      let n = 1;
      nextLines = parsed.map(({ quote, body }) => {
        if (!body.trim()) return allMatch ? quote : (quote ? quote + n++ + ". " : body);
        if (allMatch) return quote + body.replace(re, "$1");
        const stripped = body.replace(/^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?)/, "$1");
        const out = quote + stripped.replace(/^(\s*)/, "$1" + n + ". ");
        n += 1;
        return out;
      });
    } else if (kind === "task") {
      const re = /^(\s*)[-*+]\s+\[[ xX]\]\s+/;
      const allMatch = hasContent && nonEmptyBodies.every((p) => re.test(p.body));
      nextLines = parsed.map(({ quote, body }) => {
        if (!body.trim()) return allMatch ? quote : quote + "- [ ] ";
        if (allMatch) return quote + body.replace(re, "$1");
        const stripped = body.replace(/^(\s*)(?:[-*+]\s+|\d+\.\s+)/, "$1");
        return quote + stripped.replace(/^(\s*)/, "$1- [ ] ");
      });
    } else {
      return false;
    }
  }

  const lastOrig = editor.getLine(endLine);
  editor.replaceRange(
    nextLines.join("\n"),
    { line: startLine, ch: 0 },
    { line: endLine, ch: lastOrig.length }
  );
  const lastNext = nextLines[nextLines.length - 1];
  if (startLine === endLine) {
    editor.setCursor({ line: endLine, ch: lastNext.length });
  } else {
    editor.setSelection({ line: startLine, ch: 0 }, { line: endLine, ch: lastNext.length });
  }
  return true;
}

function applyBlockInsert(editor, kind) {
  const { from, to } = getOrderedSelection(editor);
  const selected = editor.getSelection();
  const curLine = editor.getLine(from.line);
  const { quote: qPrefix, rawQuoteLen } = splitQuotePrefix(curLine);
  const inQuote = qPrefix.length > 0;
  const hasLeadingText = inQuote ? from.ch > rawQuoteLen && curLine.slice(rawQuoteLen, from.ch).trim().length > 0 : from.ch > 0;
  const quoteLines = (arr) => arr.map((l) => qPrefix + l).join("\n");
  const cleanSelectedLines = () =>
    selected.split("\n").map((l) => (inQuote ? splitQuotePrefix(l).body : l));

  if (kind === "codeblock") {
    if (selected) {
      const body = cleanSelectedLines();
      const lead = hasLeadingText ? "\n" + qPrefix : (inQuote && from.ch === 0 ? qPrefix : "");
      const block = lead + "```\n" + quoteLines(body) + "\n" + qPrefix + "```";
      editor.replaceRange(block, from, to);
      const fenceLine = from.line + (hasLeadingText ? 1 : 0);
      editor.setCursor({ line: fenceLine, ch: (hasLeadingText ? qPrefix.length : from.ch + (inQuote && from.ch === 0 ? qPrefix.length : 0)) + 3 });
    } else {
      const lead = hasLeadingText ? "\n" + qPrefix : (inQuote && from.ch < rawQuoteLen ? "" : "");
      const startPrefix = inQuote && from.ch === 0 ? qPrefix : lead;
      const block = startPrefix + "```\n" + qPrefix + "\n" + qPrefix + "```";
      editor.replaceRange(block, from, from);
      const codeLine = from.line + (hasLeadingText ? 2 : 1);
      editor.setCursor({ line: codeLine, ch: qPrefix.length });
    }
    return true;
  }

  if (kind === "math") {
    if (selected && !selected.includes("\n")) {
      return applyInlineFormat(editor, "$", "$", "x");
    }
    if (selected) {
      const body = cleanSelectedLines();
      const lead = hasLeadingText ? "\n" + qPrefix : (inQuote && from.ch === 0 ? qPrefix : "");
      const block = lead + "$$\n" + quoteLines(body) + "\n" + qPrefix + "$$";
      editor.replaceRange(block, from, to);
      editor.setCursor({ line: from.line + (hasLeadingText ? 2 : 1), ch: qPrefix.length });
    } else {
      const eq = "E = mc^2";
      const lead = hasLeadingText ? "\n" + qPrefix : (inQuote && from.ch === 0 ? qPrefix : "");
      const block = lead + "$$\n" + qPrefix + eq + "\n" + qPrefix + "$$";
      editor.replaceRange(block, from, from);
      const eqLine = from.line + (hasLeadingText ? 2 : 1);
      editor.setSelection({ line: eqLine, ch: qPrefix.length }, { line: eqLine, ch: qPrefix.length + eq.length });
    }
    return true;
  }

  if (kind === "table") {
    const rows = [
      "| 指标 | 方法 A | 方法 B |",
      "| --- | --- | --- |",
      "| 准确率 | 94.2% | 96.8% |",
      "| 耗时 | 18 ms | 12 ms |"
    ];
    let inserted;
    let firstHeaderLine;
    if (inQuote) {
      const lead = hasLeadingText ? "\n" + qPrefix.trimEnd() + "\n" + qPrefix : (from.ch === 0 ? qPrefix : "");
      inserted = lead + rows[0] + "\n" + quoteLines(rows.slice(1));
      firstHeaderLine = from.line + (hasLeadingText ? 2 : 0);
    } else {
      const prefix = from.ch > 0 ? "\n\n" : "";
      inserted = prefix + rows.join("\n");
      firstHeaderLine = from.line + (prefix ? 2 : 0);
    }
    editor.replaceRange(inserted, from, to);
    const colStart = qPrefix.length + 2;
    editor.setSelection({ line: firstHeaderLine, ch: colStart }, { line: firstHeaderLine, ch: colStart + 2 });
    return true;
  }

  if (kind === "callout") {
    const body = selected
      ? selected.split("\n").map((l) => qPrefix + "> " + (inQuote ? splitQuotePrefix(l).body : l)).join("\n")
      : qPrefix + "> 在此输入补充说明或关键结论。";
    const lead = hasLeadingText ? "\n" + (inQuote ? qPrefix.trimEnd() + "\n" + qPrefix : "\n") : (inQuote && from.ch === 0 ? qPrefix : "");
    const block = lead + "> [!note] 注释\n" + body;
    editor.replaceRange(block, from, to);
    const bodyLine = from.line + (hasLeadingText ? 3 : 1);
    if (!selected) {
      const startCh = qPrefix.length + 2;
      editor.setSelection({ line: bodyLine, ch: startCh }, { line: bodyLine, ch: body.length });
    }
    return true;
  }

  if (kind === "link") {
    if (selected && /^https?:\/\/\S+$/i.test(selected.trim())) {
      const url = selected.trim();
      const label = "参考文献";
      editor.replaceRange("[" + label + "](" + url + ")", from, to);
      editor.setSelection({ line: from.line, ch: from.ch + 1 }, { line: from.line, ch: from.ch + 1 + label.length });
      return true;
    }
    const label = selected || "链接文字";
    const url = "https://";
    const inserted = "[" + label + "](" + url + ")";
    editor.replaceRange(inserted, from, to);
    if (selected) {
      const urlStart = from.ch + label.length + 3;
      editor.setSelection({ line: from.line, ch: urlStart }, { line: from.line, ch: urlStart + url.length });
    } else {
      editor.setSelection({ line: from.line, ch: from.ch + 1 }, { line: from.line, ch: from.ch + 1 + label.length });
    }
    return true;
  }

  if (kind === "hr") {
    if (inQuote) {
      const lead = hasLeadingText ? "\n" + qPrefix.trimEnd() + "\n" + qPrefix : (from.ch === 0 ? qPrefix : "");
      const inserted = lead + "---\n" + qPrefix;
      editor.replaceRange(inserted, from, to);
      editor.setCursor({ line: from.line + (hasLeadingText ? 3 : 1), ch: qPrefix.length });
    } else {
      const prefix = from.ch > 0 ? "\n\n" : "";
      const inserted = prefix + "---\n";
      editor.replaceRange(inserted, from, to);
      editor.setCursor({ line: from.line + (prefix ? 3 : 1), ch: 0 });
    }
    return true;
  }

  return false;
}

function applyMarkdownFormat(editor, actionId) {
  if (!editor) return false;
  switch (actionId) {
    case "undo":
      if (typeof editor.undo === "function") {
        editor.undo();
        return true;
      }
      return false;
    case "redo":
      if (typeof editor.redo === "function") {
        editor.redo();
        return true;
      }
      return false;
    case "h1":
    case "h2":
    case "h3":
    case "quote":
    case "bullet":
    case "ordered":
    case "task":
      return applyLinePrefix(editor, actionId);
    case "bold":
      return applyInlineFormat(editor, "**", "**", "加粗文字");
    case "italic":
      return applyInlineFormat(editor, "*", "*", "斜体文字");
    case "strike":
      return applyInlineFormat(editor, "~~", "~~", "删除线");
    case "highlight":
      return applyInlineFormat(editor, "==", "==", "高亮内容");
    case "inline-code":
      return applyInlineFormat(editor, "`", "`", "code");
    case "codeblock":
    case "math":
    case "table":
    case "callout":
    case "link":
    case "hr":
      return applyBlockInsert(editor, actionId);
    default:
      return false;
  }
}

function cleanHeadingLabel(raw) {
  return String(raw || "")
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~==]/g, "")
    .trim();
}

function normalizeTocHeadings(headings, options) {
  if (!Array.isArray(headings) || !headings.length) return [];
  const skipSetextDash = !options || options.skipSetextDash !== false;
  const valid = headings
    .filter((h) => {
      if (!h) return false;
      if (skipSetextDash && Number(h.level) === 2 && h.position && h.position.start && h.position.end) {
        if (Number(h.position.end.line) > Number(h.position.start.line)) return false;
      }
      return true;
    })
    .map((h, index) => ({
      text: cleanHeadingLabel(h && h.heading),
      level: Math.max(1, Math.min(6, Number(h && h.level) || 1)),
      line: Number(h && h.position && h.position.start && h.position.start.line) || 0,
      index
    }))
    .filter((h) => h.text.length > 0);
  if (!valid.length) return [];

  const minLevel = valid.reduce((min, item) => Math.min(min, item.level), 6);
  const stack = [];
  return valid.map((item, idx) => {
    while (stack.length && stack[stack.length - 1].level >= item.level) {
      stack.pop();
    }
    const parentIndex = stack.length ? stack[stack.length - 1].idx : -1;
    const hasChildren = idx + 1 < valid.length && valid[idx + 1].level > item.level;
    const node = {
      key: item.level + ":" + item.text + ":" + idx,
      text: item.text,
      level: item.level,
      depth: Math.min(4, Math.max(0, item.level - minLevel)),
      line: item.line,
      index: idx,
      parentIndex,
      hasChildren
    };
    stack.push({ level: item.level, idx });
    return node;
  });
}

function computeVisibleTocIndices(items, collapsedSet) {
  if (!Array.isArray(items) || !items.length) return [];
  if (!collapsedSet || !collapsedSet.size) return items.map((_, i) => i);
  const visible = [];
  let hiddenUntilLevel = null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (hiddenUntilLevel !== null) {
      if (item.level > hiddenUntilLevel) continue;
      hiddenUntilLevel = null;
    }
    visible.push(i);
    if (item.hasChildren && collapsedSet.has(item.key)) {
      hiddenUntilLevel = item.level;
    }
  }
  return visible;
}

function findActiveHeadingIndex(items, currentLine) {
  if (!items || !items.length) return -1;
  let active = 0;
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].line <= currentLine + 1) active = i;
    else break;
  }
  return active;
}

class HelmMarkdownChrome {
  constructor(plugin, obsidianApi) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.setIcon = obsidianApi.setIcon;
    this.Notice = obsidianApi.Notice;
    this.mounted = new Map();
    this._syncTimer = null;
  }

  scheduleSync(delay = 30) {
    if (this._syncTimer) clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => {
      this._syncTimer = null;
      this.syncAllLeaves();
    }, delay);
  }

  isFeatureEnabled() {
    return this.plugin.currentMarkdownStyle() !== "off";
  }

  isReadingOnly() {
    return this.plugin.currentMarkdownStyle() === "reading";
  }

  isTocEnabled() {
    return this.plugin.settings.markdownToc !== false;
  }

  isToolbarEnabled() {
    return this.plugin.settings.markdownToolbar !== false;
  }

  getLeafMode(leaf) {
    const view = leaf && leaf.view;
    if (view && typeof view.getMode === "function") return view.getMode();
    const container = view && view.containerEl;
    return (container && container.getAttribute("data-mode")) || "source";
  }

  shouldDecorateLeaf(leaf) {
    if (!this.isFeatureEnabled()) return false;
    if (!leaf || !leaf.view || leaf.view.getViewType?.() !== "markdown") return false;
    if (this.isReadingOnly() && this.getLeafMode(leaf) !== "preview") return false;
    return true;
  }

  syncAllLeaves() {
    const activeLeaves = new Set();
    if (this.app && this.app.workspace && typeof this.app.workspace.getLeavesOfType === "function") {
      const mdLeaves = this.app.workspace.getLeavesOfType("markdown");
      for (const leaf of mdLeaves) {
        if (this.shouldDecorateLeaf(leaf)) {
          activeLeaves.add(leaf);
          this.syncLeaf(leaf);
        }
      }
    }
    for (const [leaf] of Array.from(this.mounted.entries())) {
      if (!activeLeaves.has(leaf)) this.unmountLeaf(leaf);
    }
  }

  syncFile(file) {
    if (!file) return;
    for (const [leaf, state] of this.mounted.entries()) {
      if (leaf.view && leaf.view.file && leaf.view.file.path === file.path) {
        this.renderToc(leaf, state);
        this.renderJournalBar(leaf, state);
      }
    }
  }

  isJournalLeaf(leaf) {
    const file = leaf && leaf.view && leaf.view.file;
    return Boolean(
      file &&
      this.plugin &&
      typeof this.plugin.isSecureJournalPath === "function" &&
      this.plugin.isSecureJournalPath(file.path)
    );
  }

  syncLeaf(leaf) {
    const view = leaf.view;
    const root = view && view.containerEl;
    if (!root) return;
    const viewContent = root.querySelector(":scope > .view-content") || root.querySelector(".view-content");
    if (!viewContent) return;

    let state = this.mounted.get(leaf);
    if (!state || state.root !== root || state.viewContent !== viewContent) {
      if (state) this.unmountLeaf(leaf);
      state = this.mountLeaf(leaf, root, viewContent);
    }
    this.renderJournalBar(leaf, state);
    this.updateLeafLayout(leaf, state);
    this.renderToc(leaf, state);
    this.updateModeState(leaf, state);
  }

  mountLeaf(leaf, root, viewContent) {
    const doc = root.ownerDocument || document;
    const toolbarEl = doc.createElement("div");
    toolbarEl.className = "helm-md-toolbar";
    toolbarEl.setAttribute("role", "toolbar");
    toolbarEl.setAttribute("aria-label", "Helm 快速格式工具栏");

    // 左侧：目录开关（使用 clickable-icon 避免 Obsidian 默认立体按钮样式）
    const leftGroup = doc.createElement("div");
    leftGroup.className = "helm-md-tb-left";
    const tocBtn = doc.createElement("button");
    tocBtn.type = "button";
    tocBtn.className = "clickable-icon helm-md-tb-btn helm-md-tb-toc-toggle";
    tocBtn.title = "显示 / 收起左侧目录";
    const tocIcon = doc.createElement("span");
    tocIcon.className = "helm-md-tb-ico";
    if (this.setIcon) this.setIcon(tocIcon, "panel-left");
    const tocLabel = doc.createElement("span");
    tocLabel.className = "helm-md-tb-label";
    tocLabel.textContent = "目录";
    tocBtn.appendChild(tocIcon);
    tocBtn.appendChild(tocLabel);
    tocBtn.onmousedown = (e) => e.preventDefault();
    tocBtn.onclick = () => this.toggleTocForLeaf(leaf);
    leftGroup.appendChild(tocBtn);
    toolbarEl.appendChild(leftGroup);

    // 中间居中：常见快速格式按钮
    const fmtWrap = doc.createElement("div");
    fmtWrap.className = "helm-md-tb-formats";
    const formatBtns = [];
    for (let g = 0; g < FORMAT_GROUPS.length; g += 1) {
      const group = FORMAT_GROUPS[g];
      if (g > 0) {
        const sep = doc.createElement("span");
        sep.className = "helm-md-tb-sep";
        sep.setAttribute("aria-hidden", "true");
        fmtWrap.appendChild(sep);
      }
      const grpEl = doc.createElement("div");
      grpEl.className = "helm-md-tb-group";
      grpEl.dataset.group = group.id;
      for (const item of group.items) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "clickable-icon helm-md-tb-btn" + (item.icon ? " is-icon" : " is-text");
        btn.dataset.action = item.id;
        btn.title = item.title;
        btn.setAttribute("aria-label", item.title);
        if (item.icon && this.setIcon) {
          this.setIcon(btn, item.icon);
        } else {
          btn.textContent = item.label;
        }
        btn.onmousedown = (e) => e.preventDefault();
        btn.onclick = () => this.handleFormatClick(leaf, item.id);
        grpEl.appendChild(btn);
        formatBtns.push(btn);
      }
      fmtWrap.appendChild(grpEl);
    }
    toolbarEl.appendChild(fmtWrap);

    // 右侧：阅读/编辑快捷切换
    const rightGroup = doc.createElement("div");
    rightGroup.className = "helm-md-tb-right";
    const modeBtn = doc.createElement("button");
    modeBtn.type = "button";
    modeBtn.className = "clickable-icon helm-md-tb-btn helm-md-tb-mode";
    modeBtn.onmousedown = (e) => e.preventDefault();
    modeBtn.onclick = () => this.toggleLeafMode(leaf);
    rightGroup.appendChild(modeBtn);
    toolbarEl.appendChild(rightGroup);

    // 挂载工具栏到 .view-content 之前
    root.insertBefore(toolbarEl, viewContent);

    // 拾光日记专属抬头条与快捷贴纸抽屉（仅当打开拾光关联文件夹内的笔记时显示）
    const journalBarEl = doc.createElement("div");
    journalBarEl.className = "helm-md-journal-bar";
    setInlineStyles(journalBarEl, { display: "none" });
    root.insertBefore(journalBarEl, viewContent);

    const journalStickerTrayEl = doc.createElement("div");
    journalStickerTrayEl.className = "helm-md-jb-stickers";
    setInlineStyles(journalStickerTrayEl, { display: "none" });
    root.insertBefore(journalStickerTrayEl, viewContent);

    // 挂载左侧可滚动树形目录栏到 .view-content 内
    const tocEl = doc.createElement("aside");
    tocEl.className = "helm-md-toc";
    tocEl.setAttribute("aria-label", "文档目录");

    const tocHeader = doc.createElement("div");
    tocHeader.className = "helm-md-toc-head";
    const tocTitle = doc.createElement("span");
    tocTitle.className = "helm-md-toc-title";
    tocTitle.textContent = "目录";
    const tocCount = doc.createElement("span");
    tocCount.className = "helm-md-toc-count";
    const tocActions = doc.createElement("div");
    tocActions.className = "helm-md-toc-acts";

    const foldAllBtn = doc.createElement("button");
    foldAllBtn.type = "button";
    foldAllBtn.className = "clickable-icon helm-md-toc-actbtn";
    foldAllBtn.title = "全部折叠 / 展开";
    if (this.setIcon) this.setIcon(foldAllBtn, "chevrons-up-down");
    foldAllBtn.onclick = () => this.toggleCollapseAll(leaf);

    const tocClose = doc.createElement("button");
    tocClose.type = "button";
    tocClose.className = "clickable-icon helm-md-toc-actbtn";
    tocClose.title = "收起目录";
    if (this.setIcon) this.setIcon(tocClose, "panel-left-close");
    else tocClose.textContent = "×";
    tocClose.onclick = () => this.toggleTocForLeaf(leaf, false);

    tocActions.appendChild(foldAllBtn);
    tocActions.appendChild(tocClose);
    tocHeader.appendChild(tocTitle);
    tocHeader.appendChild(tocCount);
    tocHeader.appendChild(tocActions);

    const tocList = doc.createElement("nav");
    tocList.className = "helm-md-toc-list";

    // 右侧微弱拖拽条，支持调整目录宽度
    const resizer = doc.createElement("div");
    resizer.className = "helm-md-toc-resizer";
    resizer.title = "拖动调整目录宽度";

    tocEl.appendChild(tocHeader);
    tocEl.appendChild(tocList);
    tocEl.appendChild(resizer);
    viewContent.insertBefore(tocEl, viewContent.firstChild);

    // 浮动小目录按钮（当快速格式工具栏隐藏且目录关闭时可随时唤起）
    const floatTocBtn = doc.createElement("button");
    floatTocBtn.type = "button";
    floatTocBtn.className = "clickable-icon helm-md-toc-fab";
    floatTocBtn.title = "展开文档目录";
    if (this.setIcon) this.setIcon(floatTocBtn, "list-tree");
    else floatTocBtn.textContent = "目录";
    floatTocBtn.onclick = () => this.toggleTocForLeaf(leaf, true);
    viewContent.appendChild(floatTocBtn);

    const state = {
      root,
      viewContent,
      toolbarEl,
      journalBarEl,
      journalStickerTrayEl,
      journalStickersOpen: false,
      journalStickerGroup: "mood",
      isJournal: false,
      tocEl,
      tocCount,
      tocList,
      tocBtn,
      floatTocBtn,
      fmtWrap,
      formatBtns,
      modeBtn,
      resizer,
      filePath: "",
      items: [],
      itemEls: new Map(),
      collapsed: new Set(),
      activeIndex: -1,
      narrow: false,
      localTocOverride: null,
      scrollRaf: null,
      scrollCleanup: null,
      resizeCleanup: null,
      resizeObserver: null
    };

    this.attachTocResizer(state);

    if (typeof ResizeObserver !== "undefined") {
      state.resizeObserver = new ResizeObserver((entries) => {
        const w = entries[0] && entries[0].contentRect ? entries[0].contentRect.width : viewContent.clientWidth;
        const nextNarrow = w > 0 && w < 740;
        if (nextNarrow !== state.narrow) {
          state.narrow = nextNarrow;
          this.updateLeafLayout(leaf, state);
        }
      });
      state.resizeObserver.observe(viewContent);
      state.narrow = viewContent.clientWidth > 0 && viewContent.clientWidth < 740;
    }

    this.attachScrollSpy(leaf, state);
    this.mounted.set(leaf, state);
    return state;
  }

  attachTocResizer(state) {
    const doc = state.root.ownerDocument || document;
    const onMouseDown = (event) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = state.tocEl.getBoundingClientRect().width || 248;
      state.resizer.classList.add("is-dragging");
      const onMove = (e) => {
        const next = Math.max(180, Math.min(380, Math.round(startWidth + (e.clientX - startX))));
        state.viewContent.style.setProperty("--hmd-toc-w", next + "px");
      };
      const onUp = () => {
        state.resizer.classList.remove("is-dragging");
        doc.removeEventListener("mousemove", onMove);
        doc.removeEventListener("mouseup", onUp);
      };
      doc.addEventListener("mousemove", onMove);
      doc.addEventListener("mouseup", onUp);
    };
    state.resizer.addEventListener("mousedown", onMouseDown);
    state.resizeCleanup = () => state.resizer.removeEventListener("mousedown", onMouseDown);
  }

  attachScrollSpy(leaf, state) {
    const onScroll = (event) => {
      // 忽略目录自身滚动事件，避免滚动目录时互相拉扯
      if (event && event.target && state.tocEl.contains(event.target)) return;
      if (state.scrollRaf) return;
      const win = (state.root.ownerDocument && state.root.ownerDocument.defaultView) || window;
      state.scrollRaf = win.requestAnimationFrame(() => {
        state.scrollRaf = null;
        this.updateActiveHeading(leaf, state);
      });
    };
    state.viewContent.addEventListener("scroll", onScroll, true);
    state.scrollCleanup = () => {
      state.viewContent.removeEventListener("scroll", onScroll, true);
      if (state.scrollRaf) {
        const win = (state.root.ownerDocument && state.root.ownerDocument.defaultView) || window;
        win.cancelAnimationFrame(state.scrollRaf);
        state.scrollRaf = null;
      }
    };
  }

  renderJournalBar(leaf, state) {
    const isJournal = this.isJournalLeaf(leaf);
    state.isJournal = isJournal;
    if (isJournal) state.root.dataset.helmJournalNote = "true";
    else delete state.root.dataset.helmJournalNote;

    if (!state.journalBarEl) return;
    if (!isJournal) {
      setInlineStyles(state.journalBarEl, { display: "none" });
      state.journalBarEl.textContent = "";
      state.journalStickersOpen = false;
      if (state.journalStickerTrayEl) {
        setInlineStyles(state.journalStickerTrayEl, { display: "none" });
        state.journalStickerTrayEl.textContent = "";
      }
      return;
    }

    const file = leaf.view && leaf.view.file;
    const cache = file && this.app.metadataCache ? this.app.metadataCache.getFileCache(file) : null;
    const fm = (cache && cache.frontmatter) || {};
    const fmDate = fm.date ? parseDateKey(String(fm.date)) : null;
    let dateKey = fmDate ? formatDateKey(fmDate) : inferDateKeyFromName(file && file.basename);
    if (!dateKey && file && file.stat) dateKey = formatDateKey(new Date(file.stat.ctime || file.stat.mtime));
    const display = formatDisplayDate(dateKey || formatDateKey(new Date()));
    const activeMoodRaw = String(fm.mood || "").trim();
    const activeWeatherRaw = String(fm.weather || "").trim();
    const activeMoodObj = findDiaryMood(activeMoodRaw);
    const activeWeatherObj = findDiaryWeather(activeWeatherRaw);

    const doc = state.root.ownerDocument || document;
    state.journalBarEl.style.display = "";
    state.journalBarEl.textContent = "";

    const left = doc.createElement("div");
    left.className = "helm-md-jb-left";
    const badge = doc.createElement("span");
    badge.className = "helm-md-jb-badge";
    badge.textContent = "✦ 拾光日记";
    const dateEl = doc.createElement("span");
    dateEl.className = "helm-md-jb-date";
    dateEl.textContent = display.full;
    left.appendChild(badge);
    left.appendChild(dateEl);

    const mid = doc.createElement("div");
    mid.className = "helm-md-jb-chips";
    const updateFm = async (field, val) => {
      if (!file || !this.app.fileManager || typeof this.app.fileManager.processFrontMatter !== "function") return;
      try {
        await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
          if (!frontmatter.date && dateKey) frontmatter.date = dateKey;
          if (!val) delete frontmatter[field];
          else frontmatter[field] = val;
        });
      } catch (e) {
        /* ignore */
      }
    };

    for (const m of DIARY_MOODS) {
      const isSelected = activeMoodObj ? activeMoodObj.id === m.id : activeMoodRaw === m.id;
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "clickable-icon helm-md-jb-chip" + (isSelected ? " is-active" : "");
      btn.textContent = m.symbol + " " + m.label;
      btn.title = "心情：" + m.symbol + " " + m.label;
      btn.onmousedown = (e) => e.preventDefault();
      btn.onclick = () => void updateFm("mood", isSelected ? "" : m.id);
      mid.appendChild(btn);
    }

    const sep = doc.createElement("span");
    sep.className = "helm-md-jb-sep";
    mid.appendChild(sep);

    for (const w of DIARY_WEATHERS) {
      const isSelected = activeWeatherObj ? activeWeatherObj.id === w.id : activeWeatherRaw === w.id;
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "clickable-icon helm-md-jb-chip" + (isSelected ? " is-active" : "");
      btn.textContent = w.symbol + " " + w.label;
      btn.title = "天气：" + w.symbol + " " + w.label;
      btn.onmousedown = (e) => e.preventDefault();
      btn.onclick = () => void updateFm("weather", isSelected ? "" : w.id);
      mid.appendChild(btn);
    }

    const right = doc.createElement("div");
    right.className = "helm-md-jb-right";

    const stickerToggle = doc.createElement("button");
    stickerToggle.type = "button";
    stickerToggle.className = "clickable-icon helm-md-jb-sticker-toggle" + (state.journalStickersOpen ? " is-active" : "");
    stickerToggle.textContent = "😊 贴纸";
    stickerToggle.title = "展开或收起表情与趣味印章贴纸条";
    stickerToggle.onmousedown = (e) => e.preventDefault();
    stickerToggle.onclick = () => {
      state.journalStickersOpen = !state.journalStickersOpen;
      stickerToggle.classList.toggle("is-active", state.journalStickersOpen);
      this.renderJournalStickerTray(leaf, state);
    };
    right.appendChild(stickerToggle);

    const backBtn = doc.createElement("button");
    backBtn.type = "button";
    backBtn.className = "clickable-icon helm-md-jb-back";
    backBtn.textContent = "返回拾光时间轴";
    backBtn.onmousedown = (e) => e.preventDefault();
    backBtn.onclick = async () => {
      if (this.plugin && typeof this.plugin.activateView === "function") {
        await this.plugin.activateView();
        const helmLeaf = this.app.workspace.getLeavesOfType("helm-view")[0];
        if (helmLeaf && helmLeaf.view && typeof helmLeaf.view.go === "function") helmLeaf.view.go("journal");
      }
    };
    right.appendChild(backBtn);

    state.journalBarEl.appendChild(left);
    state.journalBarEl.appendChild(mid);
    state.journalBarEl.appendChild(right);
    this.renderJournalStickerTray(leaf, state);
  }

  renderJournalStickerTray(leaf, state) {
    const tray = state.journalStickerTrayEl;
    if (!tray) return;
    if (!state.isJournal || !state.journalStickersOpen) {
      setInlineStyles(tray, { display: "none" });
      tray.textContent = "";
      return;
    }
    const doc = state.root.ownerDocument || document;
    tray.style.display = "";
    tray.textContent = "";

    const tabs = doc.createElement("div");
    tabs.className = "helm-md-jb-stabs";
    const activeGroup = DIARY_STICKER_GROUPS.find((g) => g.id === state.journalStickerGroup) || DIARY_STICKER_GROUPS[0];
    state.journalStickerGroup = activeGroup.id;

    for (const grp of DIARY_STICKER_GROUPS) {
      const tab = doc.createElement("button");
      tab.type = "button";
      tab.className = "clickable-icon helm-md-jb-stab" + (grp.id === activeGroup.id ? " is-active" : "");
      tab.textContent = grp.label;
      tab.onmousedown = (e) => e.preventDefault();
      tab.onclick = () => {
        state.journalStickerGroup = grp.id;
        this.renderJournalStickerTray(leaf, state);
      };
      tabs.appendChild(tab);
    }

    const itemsWrap = doc.createElement("div");
    itemsWrap.className = "helm-md-jb-sitems" + (activeGroup.isStamp ? " is-stamps" : "");
    for (const token of activeGroup.items) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "clickable-icon helm-md-jb-sbtn" + (activeGroup.isStamp ? " is-stamp" : "");
      btn.textContent = token;
      btn.title = "插入 " + token;
      btn.onmousedown = (e) => e.preventDefault();
      btn.onclick = () => void this.insertJournalSticker(leaf, token);
      itemsWrap.appendChild(btn);
    }

    tray.appendChild(tabs);
    tray.appendChild(itemsWrap);
  }

  async insertJournalSticker(leaf, token) {
    const view = leaf && leaf.view;
    if (!view || !token) return;
    if (this.getLeafMode(leaf) === "preview") {
      await this.toggleLeafMode(leaf);
      if (this.Notice) new this.Notice("已切换至编辑模式，请点击正文位置后插入表情贴纸");
      return;
    }
    const editor = view.editor;
    if (!editor) return;
    if (typeof editor.replaceSelection === "function") {
      editor.replaceSelection(token);
    } else if (typeof editor.replaceRange === "function" && typeof editor.getCursor === "function") {
      const from = editor.getCursor("from");
      const to = editor.getCursor("to");
      editor.replaceRange(token, from, to);
    }
    if (typeof editor.focus === "function") editor.focus();
  }

  updateLeafLayout(leaf, state) {
    const showToolbar = this.isToolbarEnabled();
    state.toolbarEl.style.display = showToolbar ? "" : "none";

    // 拾光日记默认收起学术左侧大纲以保持信笺沉浸感，点击目录按钮仍可随时展开
    const defaultTocOpen = state.isJournal ? false : (this.isTocEnabled() && !state.narrow);
    const desiredOpen = state.localTocOverride !== null
      ? state.localTocOverride
      : defaultTocOpen;
    const isOverlay = desiredOpen && state.narrow;

    state.tocEl.classList.toggle("is-open", desiredOpen);
    state.tocEl.classList.toggle("is-overlay", isOverlay);
    state.viewContent.classList.toggle("helm-md-toc-open", desiredOpen && !isOverlay);
    state.tocBtn.classList.toggle("is-active", desiredOpen);
    state.floatTocBtn.style.display = (!showToolbar && !desiredOpen) ? "" : "none";
  }

  updateModeState(leaf, state) {
    const mode = this.getLeafMode(leaf);
    const isPreview = mode === "preview";
    state.toolbarEl.classList.toggle("is-preview-mode", isPreview);
    state.fmtWrap.classList.toggle("is-muted", isPreview);
    state.modeBtn.textContent = "";
    const doc = state.root.ownerDocument || document;
    const ico = doc.createElement("span");
    ico.className = "helm-md-tb-ico";
    if (this.setIcon) this.setIcon(ico, isPreview ? "pencil" : "book-open");
    const txt = doc.createElement("span");
    txt.className = "helm-md-tb-label";
    txt.textContent = isPreview ? "编辑" : "阅读";
    state.modeBtn.appendChild(ico);
    state.modeBtn.appendChild(txt);
    state.modeBtn.title = isPreview ? "切换到实时预览编辑模式" : "切换到纯阅读视图";
  }

  toggleTocForLeaf(leaf, explicit) {
    const state = this.mounted.get(leaf);
    if (!state) return;
    const currentlyOpen = state.tocEl.classList.contains("is-open");
    const nextOpen = typeof explicit === "boolean" ? explicit : !currentlyOpen;
    if (!state.narrow) {
      state.localTocOverride = null;
      void this.plugin.setMarkdownToc(nextOpen);
    } else {
      state.localTocOverride = nextOpen;
      this.updateLeafLayout(leaf, state);
    }
  }

  toggleCollapseAll(leaf) {
    const state = this.mounted.get(leaf);
    if (!state || !state.items.length) return;
    const parents = state.items.filter((item) => item.hasChildren);
    if (!parents.length) return;
    if (state.collapsed.size >= parents.length) {
      state.collapsed.clear();
    } else {
      parents.forEach((item) => state.collapsed.add(item.key));
    }
    this.paintTocItems(leaf, state);
  }

  async toggleLeafMode(leaf) {
    const view = leaf && leaf.view;
    if (!view) return;
    const curState = typeof leaf.getViewState === "function" ? leaf.getViewState() : null;
    const isPreview = this.getLeafMode(leaf) === "preview";
    const nextMode = isPreview ? "source" : "preview";
    try {
      if (curState) {
        const nextState = Object.assign({}, curState.state || {}, { mode: nextMode, source: false });
        await leaf.setViewState(Object.assign({}, curState, { state: nextState }));
      } else if (typeof view.setState === "function") {
        await view.setState({ mode: nextMode, source: false }, { history: false });
      }
      if (nextMode === "source" && view.editor && typeof view.editor.focus === "function") {
        view.editor.focus();
      }
    } catch (e) {
      /* ignore */
    }
    this.scheduleSync(40);
  }

  async handleFormatClick(leaf, actionId) {
    const view = leaf && leaf.view;
    if (!view) return;
    if (this.getLeafMode(leaf) === "preview") {
      await this.toggleLeafMode(leaf);
      if (this.Notice) new this.Notice("已切换至实时预览，请点击或选中内容后应用格式");
      return;
    }
    const editor = view.editor;
    if (!editor) return;
    applyMarkdownFormat(editor, actionId);
    if (typeof editor.focus === "function") editor.focus();
  }

  renderToc(leaf, state) {
    const view = leaf && leaf.view;
    const file = view && view.file;
    const nextPath = (file && file.path) || "";
    if (nextPath !== state.filePath) {
      state.filePath = nextPath;
      state.collapsed.clear();
      state.activeIndex = -1;
    }
    const cache = file && this.app.metadataCache ? this.app.metadataCache.getFileCache(file) : null;
    const skipSetextDash = typeof this.plugin.isFriendlySyntaxEnabled === "function"
      ? this.plugin.isFriendlySyntaxEnabled()
      : true;
    state.items = normalizeTocHeadings(cache && cache.headings, { skipSetextDash });
    state.tocCount.textContent = state.items.length ? String(state.items.length) : "";
    this.paintTocItems(leaf, state);
  }

  paintTocItems(leaf, state) {
    const doc = state.root.ownerDocument || document;
    const prevScroll = state.tocList.scrollTop;
    state.itemEls.clear();
    state.tocList.textContent = "";

    if (!state.items.length) {
      const empty = doc.createElement("div");
      empty.className = "helm-md-toc-empty";
      empty.textContent = "暂无标题目录";
      state.tocList.appendChild(empty);
      return;
    }

    const visibleIndices = computeVisibleTocIndices(state.items, state.collapsed);
    for (const idx of visibleIndices) {
      const item = state.items[idx];
      const isCollapsed = state.collapsed.has(item.key);
      // 使用 div[role="button"] 彻底规避 Obsidian 默认 button 立体阴影与定高压缩
      const row = doc.createElement("div");
      row.className = "helm-md-toc-item depth-" + item.depth + (idx === state.activeIndex ? " is-active" : "");
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      row.dataset.line = String(item.line);
      row.dataset.index = String(idx);
      row.title = item.text;

      const chev = doc.createElement("span");
      chev.className = "helm-md-toc-chev" + (item.hasChildren ? (isCollapsed ? " is-collapsed" : " is-expanded") : " is-leaf");
      if (item.hasChildren) {
        if (this.setIcon) this.setIcon(chev, isCollapsed ? "chevron-right" : "chevron-down");
        else chev.textContent = isCollapsed ? "▸" : "▾";
        chev.onclick = (e) => {
          e.stopPropagation();
          if (state.collapsed.has(item.key)) state.collapsed.delete(item.key);
          else state.collapsed.add(item.key);
          this.paintTocItems(leaf, state);
        };
      }

      const label = doc.createElement("span");
      label.className = "helm-md-toc-text";
      label.textContent = item.text;

      row.appendChild(chev);
      row.appendChild(label);
      row.onclick = () => this.jumpToHeading(leaf, state, item, idx);
      row.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.jumpToHeading(leaf, state, item, idx);
        }
      };

      state.tocList.appendChild(row);
      state.itemEls.set(idx, row);
    }

    state.tocList.scrollTop = prevScroll;
    this.updateActiveHeading(leaf, state, false);
  }

  jumpToHeading(leaf, state, item, index) {
    const view = leaf && leaf.view;
    if (!view) return;
    this.setActiveTocIndex(state, index, false);

    const mode = this.getLeafMode(leaf);
    if (mode === "preview") {
      try {
        if (view.previewMode && typeof view.previewMode.applyScroll === "function") {
          view.previewMode.applyScroll(item.line);
        } else if (view.currentMode && typeof view.currentMode.applyScroll === "function") {
          view.currentMode.applyScroll(item.line);
        }
      } catch (e) {
        /* ignore */
      }
      const headings = state.viewContent.querySelectorAll(".markdown-preview-view :is(h1, h2, h3, h4, h5, h6)");
      const target = headings[index] || Array.from(headings).find((el) => el.textContent && el.textContent.trim() === item.text);
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } else {
      const editor = view.editor;
      try {
        if (editor) {
          const pos = { line: item.line, ch: 0 };
          editor.setCursor(pos);
          if (typeof editor.scrollIntoView === "function") {
            editor.scrollIntoView({ from: pos, to: pos }, true);
          }
          if (typeof editor.focus === "function") editor.focus();
        } else if (view.currentMode && typeof view.currentMode.applyScroll === "function") {
          view.currentMode.applyScroll(item.line);
        }
      } catch (e) {
        /* ignore */
      }
    }

    if (state.narrow) {
      state.localTocOverride = false;
      this.updateLeafLayout(leaf, state);
    }
  }

  updateActiveHeading(leaf, state, scrollTocIntoView = true) {
    if (!state.items.length) return;
    const view = leaf && leaf.view;
    if (!view) return;
    let activeIdx = -1;
    const mode = this.getLeafMode(leaf);

    if (mode === "preview") {
      const previewEl = state.viewContent.querySelector(".markdown-preview-view");
      if (previewEl) {
        const containerTop = previewEl.getBoundingClientRect().top + 96;
        const headings = previewEl.querySelectorAll(":is(h1, h2, h3, h4, h5, h6)");
        for (let i = 0; i < headings.length && i < state.items.length; i += 1) {
          if (headings[i].getBoundingClientRect().top <= containerTop) activeIdx = i;
          else break;
        }
      }
      if (activeIdx < 0 && view.previewMode && typeof view.previewMode.getScroll === "function") {
        const line = Number(view.previewMode.getScroll());
        if (Number.isFinite(line)) activeIdx = findActiveHeadingIndex(state.items, line);
      }
    } else if (view.currentMode && typeof view.currentMode.getScroll === "function") {
      const line = Number(view.currentMode.getScroll());
      if (Number.isFinite(line)) activeIdx = findActiveHeadingIndex(state.items, line);
    } else if (view.editor && typeof view.editor.getCursor === "function") {
      const cur = view.editor.getCursor();
      if (cur) activeIdx = findActiveHeadingIndex(state.items, cur.line);
    }

    if (activeIdx < 0) activeIdx = 0;
    this.setActiveTocIndex(state, activeIdx, scrollTocIntoView);
  }

  setActiveTocIndex(state, idx, scrollIntoView = true) {
    if (state.activeIndex === idx) return;
    const prevEl = state.itemEls.get(state.activeIndex);
    if (prevEl) prevEl.classList.remove("is-active");
    state.activeIndex = idx;
    const nextEl = state.itemEls.get(idx);
    if (nextEl) {
      nextEl.classList.add("is-active");
      if (scrollIntoView && typeof nextEl.scrollIntoView === "function") {
        nextEl.scrollIntoView({ block: "nearest" });
      }
    }
  }

  unmountLeaf(leaf) {
    const state = this.mounted.get(leaf);
    if (!state) return;
    this.mounted.delete(leaf);
    if (state.scrollCleanup) state.scrollCleanup();
    if (state.resizeCleanup) state.resizeCleanup();
    if (state.resizeObserver) state.resizeObserver.disconnect();
    state.viewContent.classList.remove("helm-md-toc-open");
    state.viewContent.style.removeProperty("--hmd-toc-w");
    delete state.root.dataset.helmJournalNote;
    if (state.toolbarEl && state.toolbarEl.parentNode) state.toolbarEl.parentNode.removeChild(state.toolbarEl);
    if (state.journalBarEl && state.journalBarEl.parentNode) state.journalBarEl.parentNode.removeChild(state.journalBarEl);
    if (state.journalStickerTrayEl && state.journalStickerTrayEl.parentNode) state.journalStickerTrayEl.parentNode.removeChild(state.journalStickerTrayEl);
    if (state.tocEl && state.tocEl.parentNode) state.tocEl.parentNode.removeChild(state.tocEl);
    if (state.floatTocBtn && state.floatTocBtn.parentNode) state.floatTocBtn.parentNode.removeChild(state.floatTocBtn);
  }

  destroy() {
    if (this._syncTimer) {
      clearTimeout(this._syncTimer);
      this._syncTimer = null;
    }
    for (const leaf of Array.from(this.mounted.keys())) {
      this.unmountLeaf(leaf);
    }
  }
}

module.exports = {
  FORMAT_GROUPS,
  applyInlineFormat,
  applyLinePrefix,
  applyBlockInsert,
  applyMarkdownFormat,
  cleanHeadingLabel,
  normalizeTocHeadings,
  computeVisibleTocIndices,
  findActiveHeadingIndex,
  HelmMarkdownChrome
};
