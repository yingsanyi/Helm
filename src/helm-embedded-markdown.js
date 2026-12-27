/* =====================================================================
   Helm · 通用内嵌 Markdown 阅读 / 撰写视图与共享左侧可选目录栏
   1. extractMarkdownHeadings：纯函数标题提取器（保护代码块/公式/Setext ---）
   2. createEmbeddedTocSidebar：可折叠、可拖拽调宽的左侧树形目录（拾光与普通模块共用）
   3. HelmEmbeddedMarkdownView：普通模块/首页/收件箱内嵌 Markdown 阅读与即时渲染撰写视图
   ===================================================================== */

const { Component, MarkdownRenderer, Notice, setIcon } = require("obsidian");
const { renderMarkdownPreview } = require("./markdown-preview.js");
const { createJournalEditor } = require("./helm-journal-editor.js");
const { analyzeMarkdownLines } = require("./helm-markdown-syntax.js");
const { normalizeTocHeadings, computeVisibleTocIndices, findActiveHeadingIndex } = require("./helm-markdown-tools.js");
const { parseDiaryFrontmatter } = require("./helm-journal-data.js");

const ATX_HEADING_RE = /^\s*(#{1,6})[ \t]+(.+?)\s*#*\s*$/;
const LOOSE_HEADING_RE = /^\s*(#{2,6})([^\s#].*?)\s*#*\s*$/;

function sanitizeNoteBasename(raw) {
  return String(raw || "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function countContentChars(body) {
  return String(body || "").replace(/\s+/g, "").length;
}

function extractInlineTags(body, fmTags) {
  const seen = new Set();
  const list = [];
  const push = (t) => {
    const clean = String(t || "").replace(/^#/, "").trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    list.push(clean);
  };
  if (Array.isArray(fmTags)) fmTags.forEach(push);
  else if (typeof fmTags === "string") fmTags.split(/[,\s]+/).forEach(push);

  const lines = String(body || "").split(/\r?\n/);
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const cleaned = line.replace(/`[^`]*`/g, " ");
    const matches = cleaned.match(/(?:^|\s)#([^\s#[\]().,;:!?，。；：！？]+)/g);
    if (!matches) continue;
    for (const m of matches) push(m.trim());
  }
  return list;
}

/**
 * 纯函数提取 Markdown 正文标题并构建树形 TOC 节点（0-based 正文行号）。
 * 跳过 YAML 前置区、围栏代码块、块级公式与 Setext --- 分隔线。
 */
function extractMarkdownHeadings(markdownBody, options) {
  const opts = options || {};
  const allowLoose = opts.friendlySyntax !== false;
  const raw = String(markdownBody == null ? "" : markdownBody).replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  const analysis = analyzeMarkdownLines(lines);

  const rawHeadings = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (analysis.lineKinds && analysis.lineKinds[i] !== "normal") continue;
    const line = lines[i];
    let m = ATX_HEADING_RE.exec(line);
    if (!m && allowLoose) m = LOOSE_HEADING_RE.exec(line);
    if (!m) continue;
    const level = m[1].length;
    const heading = m[2].trim();
    if (!heading) continue;
    rawHeadings.push({
      heading,
      level,
      position: { start: { line: i, col: 0 }, end: { line: i, col: line.length } }
    });
  }
  return normalizeTocHeadings(rawHeadings, { skipSetextDash: true });
}

/**
 * 在阅读模式 DOM 容器内查找全部正文标题节点（排除合成文题 h1.helm-*-auto-title）。
 */
function collectRenderedHeadingEls(container) {
  if (!container || !container.querySelectorAll) return [];
  return Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6")).filter(
    (el) => !el.classList.contains("helm-journal-auto-title") && !el.classList.contains("helm-emb-auto-title")
  );
}

/**
 * 共享左侧可选树形目录组件（拾光日记与普通模块内嵌 Markdown 共用）。
 */
function createEmbeddedTocSidebar(options) {
  const opts = options || {};
  const parent = opts.parent;
  const doc = (parent && parent.ownerDocument) || document;
  const iconFn = opts.setIcon || setIcon;
  const onJump = opts.onJump || function () {};
  const onToggleOpen = opts.onToggleOpen || function () {};

  let open = opts.initialOpen !== false;
  let items = [];
  let activeIndex = -1;
  const collapsed = new Set();
  const itemEls = new Map();
  let widthPx = Math.max(168, Math.min(360, Number(opts.width) || 228));

  const aside = doc.createElement("aside");
  aside.className = "helm-emb-toc" + (open ? "" : " is-collapsed");
  aside.style.setProperty("--hemb-toc-w", widthPx + "px");
  aside.setAttribute("aria-label", "文档大纲目录");

  const head = doc.createElement("div");
  head.className = "helm-emb-toc-head";
  const titleWrap = doc.createElement("div");
  titleWrap.className = "helm-emb-toc-titlewrap";
  const titleEl = doc.createElement("span");
  titleEl.className = "helm-emb-toc-title";
  titleEl.textContent = "目录";
  const countEl = doc.createElement("span");
  countEl.className = "helm-emb-toc-count";
  countEl.textContent = "0";
  titleWrap.appendChild(titleEl);
  titleWrap.appendChild(countEl);

  const acts = doc.createElement("div");
  acts.className = "helm-emb-toc-acts";

  const foldBtn = doc.createElement("button");
  foldBtn.type = "button";
  foldBtn.className = "clickable-icon helm-emb-toc-actbtn";
  foldBtn.title = "全部折叠 / 展开";
  if (typeof iconFn === "function") iconFn(foldBtn, "chevrons-up-down");
  else foldBtn.textContent = "↕";
  foldBtn.addEventListener("click", () => {
    const parents = items.filter((it) => it.hasChildren);
    if (!parents.length) return;
    const allCollapsed = parents.every((it) => collapsed.has(it.key));
    if (allCollapsed) collapsed.clear();
    else parents.forEach((it) => collapsed.add(it.key));
    renderList();
  });

  const closeBtn = doc.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "clickable-icon helm-emb-toc-actbtn";
  closeBtn.title = "收起目录栏";
  if (typeof iconFn === "function") iconFn(closeBtn, "panel-left-close");
  else closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => {
    setOpen(false, true);
  });

  acts.appendChild(foldBtn);
  acts.appendChild(closeBtn);
  head.appendChild(titleWrap);
  head.appendChild(acts);

  const listEl = doc.createElement("nav");
  listEl.className = "helm-emb-toc-list";

  const resizer = doc.createElement("div");
  resizer.className = "helm-emb-toc-resizer";
  resizer.title = "拖动调整目录宽度";

  aside.appendChild(head);
  aside.appendChild(listEl);
  aside.appendChild(resizer);
  if (parent) parent.appendChild(aside);

  // 拖拽调整目录宽度
  let dragCleanup = null;
  const onResizeDown = (evt) => {
    if (evt.button !== 0 || !open) return;
    evt.preventDefault();
    const startX = evt.clientX;
    const startW = aside.getBoundingClientRect().width || widthPx;
    resizer.classList.add("is-dragging");
    const onMove = (e) => {
      widthPx = Math.max(168, Math.min(360, Math.round(startW + (e.clientX - startX))));
      aside.style.setProperty("--hemb-toc-w", widthPx + "px");
    };
    const onUp = () => {
      resizer.classList.remove("is-dragging");
      doc.removeEventListener("mousemove", onMove);
      doc.removeEventListener("mouseup", onUp);
    };
    doc.addEventListener("mousemove", onMove);
    doc.addEventListener("mouseup", onUp);
    dragCleanup = onUp;
  };
  resizer.addEventListener("mousedown", onResizeDown);

  function paintActive() {
    itemEls.forEach((el, idx) => {
      const isAct = idx === activeIndex;
      el.classList.toggle("is-active", isAct);
      if (isAct && open && typeof el.scrollIntoView === "function") {
        try {
          el.scrollIntoView({ block: "nearest" });
        } catch (e) { /* ignore */ }
      }
    });
  }

  function renderList() {
    listEl.textContent = "";
    itemEls.clear();
    countEl.textContent = String(items.length);

    if (!items.length) {
      const empty = doc.createElement("div");
      empty.className = "helm-emb-toc-empty";
      empty.textContent = "暂无标题，输入 # 或 ## 自动生成目录";
      listEl.appendChild(empty);
      return;
    }

    const visibleIndices = computeVisibleTocIndices(items, collapsed);
    for (const idx of visibleIndices) {
      const item = items[idx];
      const row = doc.createElement("div");
      row.className =
        "helm-emb-toc-item depth-" +
        item.depth +
        " level-" +
        item.level +
        (item.hasChildren ? " has-children" : " is-leaf") +
        (idx === activeIndex ? " is-active" : "");
      row.dataset.line = String(item.line);
      row.dataset.depth = String(item.depth);

      const triggerJump = () => {
        activeIndex = idx;
        paintActive();
        onJump(item, idx);
      };

      if (item.hasChildren) {
        const chev = doc.createElement("button");
        chev.type = "button";
        chev.className = "clickable-icon helm-emb-toc-chev" + (collapsed.has(item.key) ? " is-collapsed" : "");
        chev.title = collapsed.has(item.key) ? "展开子标题" : "折叠子标题";
        if (typeof iconFn === "function") iconFn(chev, "chevron-down");
        else chev.textContent = collapsed.has(item.key) ? "▸" : "▾";
        chev.addEventListener("click", (evt) => {
          evt.stopPropagation();
          if (collapsed.has(item.key)) collapsed.delete(item.key);
          else collapsed.add(item.key);
          renderList();
        });
        row.appendChild(chev);
      } else {
        const spacer = doc.createElement("span");
        spacer.className = "helm-emb-toc-dot";
        spacer.setAttribute("aria-hidden", "true");
        row.appendChild(spacer);
      }

      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "helm-emb-toc-link";
      btn.title = item.text;
      const label = doc.createElement("span");
      label.className = "helm-emb-toc-label";
      label.textContent = item.text;
      btn.appendChild(label);
      btn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        triggerJump();
      });
      row.addEventListener("click", triggerJump);
      row.appendChild(btn);

      itemEls.set(idx, row);
      listEl.appendChild(row);
    }
  }

  function update(markdownBody, extractOpts) {
    const nextItems = extractMarkdownHeadings(markdownBody, extractOpts);
    const prevSig = items.map((x) => x.key + "@" + x.line).join("|");
    const nextSig = nextItems.map((x) => x.key + "@" + x.line).join("|");
    items = nextItems;
    // 清理已经不存在的折叠键
    const validKeys = new Set(items.map((x) => x.key));
    for (const k of Array.from(collapsed)) {
      if (!validKeys.has(k)) collapsed.delete(k);
    }
    if (activeIndex >= items.length) activeIndex = items.length ? 0 : -1;
    if (prevSig !== nextSig || !listEl.childNodes.length) {
      renderList();
    }
  }

  function setOpen(next, notify) {
    open = Boolean(next);
    aside.classList.toggle("is-collapsed", !open);
    if (notify) onToggleOpen(open);
  }

  function setActiveLine(line) {
    if (!items.length) return;
    const idx = findActiveHeadingIndex(items, line);
    if (idx !== activeIndex) {
      activeIndex = idx;
      paintActive();
    }
  }

  function setActiveIndex(idx) {
    if (idx === activeIndex) return;
    activeIndex = idx;
    paintActive();
  }

  function destroy() {
    if (dragCleanup) dragCleanup();
    resizer.removeEventListener("mousedown", onResizeDown);
    if (aside.parentNode) aside.parentNode.removeChild(aside);
  }

  renderList();

  return {
    el: aside,
    update,
    setOpen,
    isOpen: () => open,
    getItems: () => items.slice(),
    setActiveLine,
    setActiveIndex,
    destroy
  };
}

/* ---------------- 普通模块内嵌 Markdown 阅读 / 撰写视图 ---------------- */

const EMBEDDED_TOOLBAR_GROUPS = [
  [
    { id: "h1", label: "H1", title: "一级标题 (# )" },
    { id: "h2", label: "H2", title: "二级标题 (## )" },
    { id: "h3", label: "H3", title: "三级标题 (### )" }
  ],
  [
    { id: "bold", icon: "bold", label: "粗", title: "加粗 (**文字**)" },
    { id: "italic", icon: "italic", label: "斜", title: "斜体 (*文字*)" },
    { id: "highlight", icon: "highlighter", label: "亮", title: "高亮 (==文字==)" },
    { id: "strike", icon: "strikethrough", label: "删", title: "删除线 (~~文字~~)" },
    { id: "inline-code", icon: "code", label: "码", title: "行内代码 (`code`)" }
  ],
  [
    { id: "quote", icon: "quote", label: "引", title: "引用块 (> )" },
    { id: "bullet", icon: "list", label: "列", title: "无序列表 (- )" },
    { id: "ordered", icon: "list-ordered", label: "序", title: "有序列表 (1. )" },
    { id: "task", icon: "check-square", label: "待", title: "待办清单 (- [ ] )" }
  ],
  [
    { id: "codeblock", icon: "square-code", label: "块", title: "代码块 (```)" },
    { id: "math", textIcon: "∑", label: "式", title: "公式 ($...$ / $$...$$)" },
    { id: "table", icon: "table", label: "表", title: "三线表格" },
    { id: "hr", icon: "minus", label: "线", title: "分隔线 (---)" }
  ]
];

function makeBtn(parent, label, cls, onClick, title) {
  const b = parent.createEl("button", { cls: cls || "", text: label || "", attr: { type: "button" } });
  if (title) {
    b.title = title;
    b.setAttribute("aria-label", title);
  }
  b.onclick = onClick;
  return b;
}

function fmtUpdatedTime(mtime) {
  if (!mtime) return "";
  const d = new Date(mtime);
  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return "今天 " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  return (d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

class HelmEmbeddedMarkdownView {
  constructor(app, plugin, hostView) {
    this.app = app;
    this.plugin = plugin;
    this.hostView = hostView;

    this.containerEl = null;
    this.shellEl = null;
    this.canvasEl = null;
    this.file = null;
    this.filePath = "";
    this.rawContent = "";
    this.viewMode = "write"; // "write" | "read"
    this.sourceMode = false;
    this.zenMode = false;
    this.tocOpen = plugin && plugin.settings ? plugin.settings.markdownToc !== false : true;

    this.activeEditor = null;
    this.tocSidebar = null;
    this.renderComponent = null;
    this.pendingSave = null; // { path, content, timer }
    this.selfModifyingPath = "";
    this._tocTimer = null;
    this._scrollSpyCleanup = null;
    this._tocToggleBtn = null;
    this._zenBtn = null;
    this._loadSeq = 0;
  }

  getActiveFile() {
    if (!this.filePath) return null;
    const live = this.app && this.app.vault ? this.app.vault.getAbstractFileByPath(this.filePath) : null;
    return live || this.file;
  }

  async mount(container, file, options) {
    this.deskLoadedFile = null;
    const opts = options || {};
    await this.flushActiveSave();
    this.cleanupContentOnly();
    this.containerEl = container;
    this.file = file;
    this.filePath = file ? file.path : "";
    if (opts.viewMode === "read" || opts.viewMode === "write") {
      this.viewMode = opts.viewMode;
    }
    this.tocOpen = this.plugin && this.plugin.settings ? this.plugin.settings.markdownToc !== false : true;

    const seq = ++this._loadSeq;
    let raw = "";
    try {
      raw = await this.app.vault.read(file);
    } catch (error) {
      new Notice("读取笔记失败：" + (error && error.message ? error.message : String(error)));
      if (this.hostView && typeof this.hostView.closeEmbeddedNote === "function") {
        this.hostView.closeEmbeddedNote();
      }
      return;
    }
    if (seq !== this._loadSeq || !this.containerEl || !this.containerEl.isConnected) return;
    this.rawContent = raw;
    this.renderShell();
    this.deskLoadedFile = file;
    this.hostView?.plugin?.recordDeskVisit?.(this.hostView.leaf);
  }

  cleanupContentOnly() {
    if (this._tocTimer) {
      window.clearTimeout(this._tocTimer);
      this._tocTimer = null;
    }
    if (this._scrollSpyCleanup) {
      this._scrollSpyCleanup();
      this._scrollSpyCleanup = null;
    }
    if (this.activeEditor) {
      try { this.activeEditor.destroy(); } catch (e) { /* ignore */ }
      this.activeEditor = null;
    }
    if (this.tocSidebar) {
      try { this.tocSidebar.destroy(); } catch (e) { /* ignore */ }
      this.tocSidebar = null;
    }
    if (this.renderComponent) {
      try { this.renderComponent.unload(); } catch (e) { /* ignore */ }
      this.renderComponent = null;
    }
    if (this.hostView && this.hostView.appEl) {
      this.hostView.appEl.classList.remove("is-embedded-zen");
    }
  }

  async destroy() {
    this._loadSeq += 1;
    await this.flushActiveSave();
    this.cleanupContentOnly();
    if (this.containerEl) {
      this.containerEl.classList.remove("helm-emb-host");
      this.containerEl.empty();
    }
    this.containerEl = null;
    this.shellEl = null;
    this.canvasEl = null;
    this.file = null;
    this.filePath = "";
    this.rawContent = "";
  }

  scheduleAutoSave(file, nextFull, saveBadge) {
    if (!file) return;
    this.rawContent = nextFull;
    if (this.pendingSave && this.pendingSave.timer) {
      window.clearTimeout(this.pendingSave.timer);
    }
    if (saveBadge && saveBadge.isConnected) saveBadge.setText("保存中…");
    const timer = window.setTimeout(() => {
      void this.flushActiveSave(saveBadge);
    }, 650);
    this.pendingSave = { file, path: file.path, content: nextFull, timer };
  }

  async flushActiveSave(saveBadge) {
    const job = this.pendingSave;
    if (!job) return;
    if (job.timer) window.clearTimeout(job.timer);
    this.pendingSave = null;
    const targetFile = this.app.vault.getAbstractFileByPath(job.path) || job.file;
    if (!targetFile) return;
    this.selfModifyingPath = job.path;
    try {
      await this.app.vault.modify(targetFile, job.content);
      if (saveBadge && saveBadge.isConnected) {
        saveBadge.setText(this.sourceMode ? "源码模式 · 已保存" : "即时渲染 · 已保存");
      }
    } catch (error) {
      if (saveBadge && saveBadge.isConnected) saveBadge.setText("保存失败");
      new Notice("保存笔记失败：" + (error && error.message ? error.message : String(error)));
    } finally {
      window.setTimeout(() => {
        if (this.selfModifyingPath === job.path) this.selfModifyingPath = "";
      }, 220);
    }
  }

  async handleExternalModify(file) {
    if (!file || file.path !== this.filePath) return;
    if (this.selfModifyingPath === file.path || this.pendingSave || this.activeEditor?.isComposing()) return;
    const seq = this._loadSeq;
    const before = this.rawContent;
    try {
      const latest = await this.app.vault.read(file);
      if (seq !== this._loadSeq || this.rawContent !== before || this.pendingSave || this.activeEditor?.isComposing()) return;
      if (latest === this.rawContent) return;
      this.rawContent = latest;
      if (this.viewMode === "write" && this.activeEditor) {
        const parsed = parseDiaryFrontmatter(latest);
        this.activeEditor.setValue(parsed.body);
        if (this.tocSidebar) {
          this.tocSidebar.update(parsed.body, { friendlySyntax: this.plugin.isFriendlySyntaxEnabled ? this.plugin.isFriendlySyntaxEnabled() : true });
        }
      } else {
        this.paintBody();
      }
    } catch (e) { /* ignore */ }
  }

  setTocOpen(open) {
    this.tocOpen = Boolean(open);
    if (this.tocSidebar) this.tocSidebar.setOpen(this.tocOpen, false);
    if (this._tocToggleBtn && this._tocToggleBtn.isConnected) {
      this._tocToggleBtn.classList.toggle("is-active", this.tocOpen);
    }
  }

  toggleZenMode(explicit) {
    this.zenMode = typeof explicit === "boolean" ? explicit : !this.zenMode;
    if (this.shellEl && this.shellEl.isConnected) {
      this.shellEl.classList.toggle("is-zen-mode", this.zenMode);
    }
    if (this.hostView && this.hostView.appEl) {
      this.hostView.appEl.classList.toggle("is-embedded-zen", this.zenMode);
    }
    if (this._zenBtn && this._zenBtn.isConnected) {
      this._zenBtn.empty();
      const ico = this._zenBtn.createSpan({ cls: "helm-emb-btn-ico" });
      setIcon(ico, this.zenMode ? "minimize-2" : "maximize-2");
      this._zenBtn.createSpan({ text: this.zenMode ? "退出沉浸" : "沉浸" });
      this._zenBtn.classList.toggle("is-active", this.zenMode);
    }
    if (this.activeEditor) this.activeEditor.focus();
  }

  renderShell() {
    if (!this.containerEl || !this.file) return;
    this.cleanupContentOnly();
    this.containerEl.empty();
    this.containerEl.addClass("helm-emb-host");

    const shell = this.containerEl.createDiv({
      cls: "helm-emb-app" + (this.zenMode ? " is-zen-mode" : "")
    });
    this.shellEl = shell;
    if (this.hostView && this.hostView.appEl) {
      this.hostView.appEl.classList.toggle("is-embedded-zen", this.zenMode);
    }

    // 1) 顶部栏：返回按钮 + 面包屑 + 目录开关 / 阅读写作切换 / 沉浸 / 原生页签 / 更多
    const topbar = shell.createDiv({ cls: "helm-emb-topbar" });
    const left = topbar.createDiv({ cls: "helm-emb-topbar-left" });

    const backBtn = makeBtn(left, "", "clickable-icon helm-emb-back-btn", async () => {
      await this.flushActiveSave();
      if (this.hostView && typeof this.hostView.closeEmbeddedNote === "function") {
        this.hostView.closeEmbeddedNote();
      }
    }, "返回当前模块列表");
    setIcon(backBtn.createSpan({ cls: "helm-emb-btn-ico" }), "arrow-left");
    backBtn.createSpan({ text: "返回" });

    const crumb = left.createDiv({ cls: "helm-emb-crumb" });
    const parts = String(this.file.path || "").split("/").filter(Boolean);
    const folderParts = parts.slice(0, -1);
    if (folderParts.length) {
      folderParts.forEach((seg, idx) => {
        if (idx > 0) crumb.createSpan({ cls: "helm-emb-crumb-sep", text: "/" });
        crumb.createSpan({ cls: "helm-emb-crumb-seg", text: seg });
      });
      crumb.createSpan({ cls: "helm-emb-crumb-sep", text: "/" });
    }
    const crumbName = crumb.createSpan({ cls: "helm-emb-crumb-cur", text: this.file.basename });
    this._crumbNameEl = crumbName;

    const right = topbar.createDiv({ cls: "helm-emb-topbar-right" });

    // 目录栏开关
    const tocBtn = makeBtn(right, "", "clickable-icon helm-emb-ghost-btn" + (this.tocOpen ? " is-active" : ""), () => {
      this.setTocOpen(!this.tocOpen);
    }, "展开 / 收起左侧文档目录栏");
    setIcon(tocBtn.createSpan({ cls: "helm-emb-btn-ico" }), "list-tree");
    tocBtn.createSpan({ text: "目录" });
    this._tocToggleBtn = tocBtn;

    // 阅读 / 写作分段切换
    const seg = right.createDiv({ cls: "helm-emb-seg" });
    makeBtn(seg, "阅读", "clickable-icon helm-emb-seg-btn" + (this.viewMode === "read" ? " is-active" : ""), async () => {
      if (this.viewMode === "read") return;
      await this.flushActiveSave();
      this.viewMode = "read";
      this.renderShell();
    }, "只读渲染视图");
    makeBtn(seg, "写作", "clickable-icon helm-emb-seg-btn" + (this.viewMode === "write" ? " is-active" : ""), () => {
      if (this.viewMode === "write") return;
      this.viewMode = "write";
      this.renderShell();
    }, "沉浸式即时渲染写作（支持 Ctrl+E 切换源码）");

    // 沉浸专注模式
    const zenBtn = makeBtn(right, "", "clickable-icon helm-emb-ghost-btn" + (this.zenMode ? " is-active" : ""), () => {
      this.toggleZenMode();
    }, "进入 / 退出沉浸专注写作 (Esc)");
    setIcon(zenBtn.createSpan({ cls: "helm-emb-btn-ico" }), this.zenMode ? "minimize-2" : "maximize-2");
    zenBtn.createSpan({ text: this.zenMode ? "退出沉浸" : "沉浸" });
    this._zenBtn = zenBtn;

    // 原生页签打开
    const nativeBtn = makeBtn(right, "", "clickable-icon helm-emb-ghost-btn", async () => {
      await this.flushActiveSave();
      const target = this.getActiveFile();
      if (target && this.plugin && typeof this.plugin.openNativeFile === "function") {
        void this.plugin.openNativeFile(target);
      }
    }, "在 Obsidian 原生标签页中打开");
    setIcon(nativeBtn.createSpan({ cls: "helm-emb-btn-ico" }), "external-link");
    nativeBtn.createSpan({ text: "原生页签" });

    // 更多操作菜单
    const moreBtn = makeBtn(right, "", "clickable-icon helm-emb-ghost-btn is-icon-only", (evt) => {
      const target = this.getActiveFile();
      if (target && this.hostView && typeof this.hostView.showFileMenu === "function") {
        this.hostView.showFileMenu(evt, target);
      }
    }, "更多笔记操作");
    setIcon(moreBtn.createSpan({ cls: "helm-emb-btn-ico" }), "more-horizontal");

    // 2) 主体区域：左侧可选树形目录栏 + 右侧纸笺阅读/写作画布
    const body = shell.createDiv({ cls: "helm-emb-body" });
    this.tocSidebar = createEmbeddedTocSidebar({
      parent: body,
      initialOpen: this.tocOpen,
      setIcon,
      onToggleOpen: (nextOpen) => {
        this.tocOpen = nextOpen;
        if (this._tocToggleBtn && this._tocToggleBtn.isConnected) {
          this._tocToggleBtn.classList.toggle("is-active", nextOpen);
        }
      },
      onJump: (item, idx) => this.jumpToHeading(item, idx)
    });

    this.canvasEl = body.createDiv({ cls: "helm-emb-canvas" });
    this.paintBody();
  }

  jumpToHeading(item, idx) {
    if (!item) return;
    if (this.viewMode === "write" && this.activeEditor && typeof this.activeEditor.scrollToLine === "function") {
      this.activeEditor.scrollToLine(item.line);
      return;
    }
    if (this.canvasEl) {
      const host = this.canvasEl.querySelector(".helm-emb-md-host");
      const headings = collectRenderedHeadingEls(host);
      const target = headings[idx] || headings.find((el) => el.textContent && el.textContent.trim() === item.text);
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }

  attachReadScrollSpy(renderHost) {
    if (this._scrollSpyCleanup) {
      this._scrollSpyCleanup();
      this._scrollSpyCleanup = null;
    }
    if (!this.canvasEl || !renderHost) return;
    let raf = null;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = null;
        if (!this.canvasEl || !this.tocSidebar) return;
        const headings = collectRenderedHeadingEls(renderHost);
        if (!headings.length) return;
        const topEdge = this.canvasEl.getBoundingClientRect().top + 48;
        let active = 0;
        for (let i = 0; i < headings.length; i += 1) {
          if (headings[i].getBoundingClientRect().top <= topEdge) active = i;
          else break;
        }
        this.tocSidebar.setActiveIndex(active);
      });
    };
    this.canvasEl.addEventListener("scroll", onScroll, { passive: true });
    this._scrollSpyCleanup = () => {
      if (raf) window.cancelAnimationFrame(raf);
      if (this.canvasEl) this.canvasEl.removeEventListener("scroll", onScroll);
    };
  }

  async renameCurrentNote(nextBasename, titleInput) {
    const clean = sanitizeNoteBasename(nextBasename);
    const liveFile = this.getActiveFile();
    if (!liveFile || !clean || clean === liveFile.basename) {
      if (titleInput && liveFile) titleInput.value = liveFile.basename;
      return;
    }
    await this.flushActiveSave();
    const dir = liveFile.parent && liveFile.parent.path && liveFile.parent.path !== "/" ? liveFile.parent.path + "/" : "";
    const nextPath = dir + clean + ".md";
    if (this.app.vault.getAbstractFileByPath(nextPath)) {
      new Notice("同目录下已存在同名笔记：" + clean);
      if (titleInput) titleInput.value = liveFile.basename;
      return;
    }
    try {
      await this.app.fileManager.renameFile(liveFile, nextPath);
      this.file = liveFile;
      this.filePath = liveFile.path;
      if (this.hostView) this.hostView._embeddedNotePath = liveFile.path;
      if (this._crumbNameEl && this._crumbNameEl.isConnected) {
        this._crumbNameEl.setText(liveFile.basename);
      }
      if (this.plugin && this.plugin.mascot) this.plugin.mascot.syncContextChip();
    } catch (error) {
      new Notice("重命名失败：" + (error && error.message ? error.message : String(error)));
      if (titleInput) titleInput.value = liveFile.basename;
    }
  }

  paintBody() {
    if (!this.canvasEl || !this.canvasEl.isConnected || !this.file) return;
    if (this._scrollSpyCleanup) {
      this._scrollSpyCleanup();
      this._scrollSpyCleanup = null;
    }
    if (this.activeEditor) {
      try { this.activeEditor.destroy(); } catch (e) { /* ignore */ }
      this.activeEditor = null;
    }
    if (this.renderComponent) {
      try { this.renderComponent.unload(); } catch (e) { /* ignore */ }
      this.renderComponent = null;
    }
    this.canvasEl.empty();

    const parsed = parseDiaryFrontmatter(this.rawContent);
    const bodyText = parsed.body;
    const charCount = countContentChars(bodyText);
    const readMins = Math.max(1, Math.ceil(charCount / 300));
    const fmTags = parsed.data && parsed.data.tags;
    const tags = extractInlineTags(bodyText, fmTags);
    const friendly = this.plugin && typeof this.plugin.isFriendlySyntaxEnabled === "function"
      ? this.plugin.isFriendlySyntaxEnabled()
      : true;

    if (this.tocSidebar) {
      this.tocSidebar.update(bodyText, { friendlySyntax: friendly });
    }

    const paper = this.canvasEl.createDiv({ cls: "helm-emb-paper" });

    // 1) 笔记标题与元信息抬头
    const head = paper.createDiv({ cls: "helm-emb-head" });
    const titleInput = head.createEl("input", {
      cls: "helm-emb-title-input",
      attr: {
        type: "text",
        value: this.file.basename,
        placeholder: "未命名笔记",
        "aria-label": "笔记标题（回车重命名）"
      }
    });
    titleInput.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        titleInput.blur();
      } else if (evt.key === "Escape") {
        titleInput.value = this.file ? this.file.basename : "";
        titleInput.blur();
      }
    });
    titleInput.addEventListener("blur", () => {
      void this.renameCurrentNote(titleInput.value, titleInput);
    });

    const metaRow = head.createDiv({ cls: "helm-emb-metarow" });
    const metaLeft = metaRow.createDiv({ cls: "helm-emb-metaleft" });
    const folderLabel = this.file.parent && this.file.parent.path && this.file.parent.path !== "/"
      ? this.file.parent.path
      : "根目录";
    metaLeft.createSpan({ cls: "helm-emb-folder-pill", text: folderLabel });
    const countSpan = metaLeft.createSpan({
      cls: "helm-emb-meta-txt",
      text: (this.file.stat && this.file.stat.mtime ? "更新于 " + fmtUpdatedTime(this.file.stat.mtime) + " · " : "") + charCount + " 字 · 约 " + readMins + " 分钟"
    });
    if (tags.length) {
      const tagsWrap = metaLeft.createDiv({ cls: "helm-emb-tags" });
      tags.slice(0, 5).forEach((t) => tagsWrap.createSpan({ cls: "helm-emb-tag", text: "#" + t }));
    }

    const saveBadge = metaRow.createSpan({
      cls: "helm-emb-savebadge",
      text: this.viewMode === "write" ? (this.sourceMode ? "源码模式 · 已保存" : "即时渲染 · 已保存") : "只读模式"
    });

    // 2) 阅读模式 vs 写作模式
    if (this.viewMode === "read") {
      const readerWrap = paper.createDiv({ cls: "helm-emb-reader markdown-rendered" });
      const trimmed = bodyText.trim();
      if (!trimmed) {
        const empty = readerWrap.createDiv({ cls: "helm-emb-empty-body" });
        empty.createEl("p", { text: "这篇笔记目前还是空白的，点击下方开始撰写。" });
        makeBtn(empty, "开始写作", "mod-cta", () => {
          this.viewMode = "write";
          this.renderShell();
        });
      } else {
        const renderHost = readerWrap.createDiv({ cls: "helm-emb-md-host" });
        if (MarkdownRenderer && typeof MarkdownRenderer.render === "function" && Component) {
          this.renderComponent = new Component();
          this.renderComponent.load();
          void MarkdownRenderer.render(this.app, trimmed, renderHost, this.file.path, this.renderComponent).then(() => {
            this.attachReadScrollSpy(renderHost);
          });
        } else {
          renderMarkdownPreview(renderHost, trimmed);
          this.attachReadScrollSpy(renderHost);
        }
        // 点击内部双链时直接内嵌打开目标笔记
        renderHost.addEventListener("click", (evt) => {
          const link = evt.target && evt.target.closest ? evt.target.closest("a.internal-link") : null;
          if (!link) return;
          const href = link.getAttribute("data-href") || link.getAttribute("href") || "";
          if (!href) return;
          const dest = this.app.metadataCache && typeof this.app.metadataCache.getFirstLinkpathDest === "function"
            ? this.app.metadataCache.getFirstLinkpathDest(href.split("#")[0], this.file.path)
            : null;
          if (dest && this.hostView && typeof this.hostView.openFile === "function") {
            evt.preventDefault();
            evt.stopPropagation();
            this.hostView.openFile(dest);
          }
        });
      }

      const foot = paper.createDiv({ cls: "helm-emb-foot" });
      foot.createSpan({ cls: "helm-emb-foot-path", text: this.file.path });
      makeBtn(foot, "编辑这篇笔记", "clickable-icon helm-emb-ghost-btn", () => {
        this.viewMode = "write";
        this.renderShell();
      });
      return;
    }

    // 写作模式：精简学术/通用快速格式栏 + CM6 即时渲染编辑器
    const toolbar = paper.createDiv({ cls: "helm-emb-wtoolbar" });
    const fmtLeft = toolbar.createDiv({ cls: "helm-emb-wtb-left" });
    let editorHandle = null;

    EMBEDDED_TOOLBAR_GROUPS.forEach((group, gIdx) => {
      if (gIdx > 0) fmtLeft.createSpan({ cls: "helm-emb-wtb-sep" });
      for (const tool of group) {
        const btn = makeBtn(
          fmtLeft,
          "",
          "clickable-icon helm-emb-wtb-btn" + (tool.icon || tool.textIcon ? " has-ico" : " is-text"),
          () => { if (editorHandle) editorHandle.applyFormat(tool.id); },
          tool.title
        );
        btn.onmousedown = (e) => e.preventDefault();
        if (tool.icon && setIcon) {
          setIcon(btn.createSpan({ cls: "helm-emb-btn-ico" }), tool.icon);
        } else if (tool.textIcon) {
          btn.createSpan({ cls: "helm-emb-btn-ico is-glyph", text: tool.textIcon });
        } else {
          btn.createSpan({ text: tool.label });
        }
      }
    });

    const wtbRight = toolbar.createDiv({ cls: "helm-emb-wtb-right" });
    const sourceBtn = makeBtn(
      wtbRight,
      "",
      "clickable-icon helm-emb-wtb-btn helm-emb-source-toggle",
      () => toggleSourceMode(),
      "切换 Markdown 源码 / 即时渲染模式 (Ctrl+E)"
    );
    sourceBtn.onmousedown = (e) => e.preventDefault();
    const paintSourceBtn = () => {
      sourceBtn.empty();
      sourceBtn.classList.toggle("is-active", this.sourceMode);
      if (this.sourceMode) {
        sourceBtn.createSpan({ cls: "helm-emb-src-ico", text: "✦" });
        sourceBtn.createSpan({ text: "即时渲染" });
      } else {
        sourceBtn.createSpan({ cls: "helm-emb-src-ico", text: "</>" });
        sourceBtn.createSpan({ text: "源码" });
      }
    };
    const toggleSourceMode = () => {
      this.sourceMode = !this.sourceMode;
      if (editorHandle) editorHandle.setSourceMode(this.sourceMode);
      paintSourceBtn();
      if (saveBadge.isConnected) {
        saveBadge.setText(this.sourceMode ? "源码模式 · 已保存" : "即时渲染 · 已保存");
      }
      if (editorHandle) editorHandle.focus();
    };
    paintSourceBtn();

    const editorWrap = paper.createDiv({ cls: "helm-emb-editor-wrap" });
    editorHandle = createJournalEditor({
      parent: editorWrap,
      value: bodyText,
      placeholderText: "开始撰写笔记…（支持即时渲染、# 标题自动生成左侧目录，Ctrl+E 切换源码，Ctrl+S 立即保存）",
      sourceMode: this.sourceMode,
      app: this.app,
      sourcePath: this.file.path,
      scrollContainer: this.canvasEl,
      onCursorLineChange: (lineNo) => {
        if (this.tocSidebar) this.tocSidebar.setActiveLine(lineNo);
      },
      onChange: (nextBody) => {
        const latestParsed = parseDiaryFrontmatter(this.rawContent);
        const eol = latestParsed.eol || "\n";
        const nextFull = latestParsed.hasFrontmatter
          ? "---" + eol + latestParsed.fmRaw + eol + "---" + eol + nextBody
          : nextBody;
        this.scheduleAutoSave(this.file, nextFull, saveBadge);

        // 实时防抖刷新左侧目录与字数统计
        if (this._tocTimer) window.clearTimeout(this._tocTimer);
        this._tocTimer = window.setTimeout(() => {
          this._tocTimer = null;
          if (this.tocSidebar) this.tocSidebar.update(nextBody, { friendlySyntax: friendly });
          if (countSpan && countSpan.isConnected) {
            const c = countContentChars(nextBody);
            const mins = Math.max(1, Math.ceil(c / 300));
            countSpan.setText("刚刚编辑 · " + c + " 字 · 约 " + mins + " 分钟");
          }
        }, 180);
      },
      onSave: () => {
        void this.flushActiveSave(saveBadge);
      },
      onToggleSource: () => toggleSourceMode(),
      onEscape: () => {
        if (this.zenMode) {
          this.toggleZenMode(false);
          return true;
        }
        return false;
      }
    });
    this.activeEditor = editorHandle;

    window.setTimeout(() => {
      if (this.activeEditor === editorHandle) editorHandle.focus();
    }, 20);
  }
}

module.exports = {
  extractMarkdownHeadings,
  collectRenderedHeadingEls,
  sanitizeNoteBasename,
  countContentChars,
  extractInlineTags,
  createEmbeddedTocSidebar,
  HelmEmbeddedMarkdownView
};
