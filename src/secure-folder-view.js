const { Component, MarkdownRenderer, Menu, Modal, Notice, setIcon } = require("obsidian");
const { encryptText, unlockText } = require("./local-crypto.js");
const { renderMarkdownPreview } = require("./markdown-preview.js");
const { createJournalEditor } = require("./helm-journal-editor.js");
const { openEditorsMatchSource, openLeavesForPath } = require("./secure-file-guards.js");
const { createEmbeddedTocSidebar, collectRenderedHeadingEls } = require("./helm-embedded-markdown.js");
const { isOfficePreviewableFile, mountOfficeDocumentPreview } = require("./document-preview.js");
const {
  BLUR_LOCK_MODES,
  getBlurLockMode,
  DIARY_MOODS,
  DIARY_WEATHERS,
  DIARY_STICKER_GROUPS,
  DIARY_PROMPTS,
  findDiaryMood,
  findDiaryWeather,
  formatDateKey,
  parseDateKey,
  formatDisplayDate,
  parseDiaryFrontmatter,
  updateDiaryFrontmatter,
  extractDiaryEntryMeta,
  buildCalendarMonth,
  groupEntriesByMonth,
  computeGrowthStats,
  buildNewDiaryTemplate
} = require("./helm-journal-data.js");

const DEFAULT_SECURE_MODULE_NAME = "拾光";
const FOLDER_VERIFIER_TEXT = "Helm secure folder access verifier v1";
const CARD_FOLDER = "00-Inbox/速记";

function normalizeFolderPath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function pathIsInside(pathValue, folderValue) {
  const path = normalizeFolderPath(pathValue).toLocaleLowerCase();
  const folder = normalizeFolderPath(folderValue).toLocaleLowerCase();
  return !!folder && (path === folder || path.startsWith(folder + "/"));
}

function vaultFolders(app) {
  const root = app && app.vault && app.vault.getRoot && app.vault.getRoot();
  const folders = [];
  const visit = (folder) => {
    for (const child of (folder && folder.children) || []) {
      if (!child || !Array.isArray(child.children)) continue;
      if (child.path && !String(child.path).split("/").some((part) => part.startsWith("."))) folders.push(child);
      visit(child);
    }
  };
  visit(root);
  return folders.sort((left, right) => String(left.path).localeCompare(String(right.path), undefined, { sensitivity: "base" }));
}

function makeButton(parent, label, className, onClick, title) {
  const button = parent.createEl("button", { cls: className || "", text: label, attr: { type: "button" } });
  if (title) {
    button.setAttribute("aria-label", title);
    button.title = title;
  }
  button.onclick = onClick;
  return button;
}

function formatCharsShort(n) {
  const num = Number(n) || 0;
  if (num >= 10000) return (num / 10000).toFixed(1).replace(/\.0$/, "") + "万";
  return num.toLocaleString();
}

class SecureFolderPickerModal extends Modal {
  constructor(app, currentPath, onSelect) {
    super(app);
    this.currentPath = normalizeFolderPath(currentPath);
    this.onSelect = onSelect;
  }
  onOpen() {
    this.modalEl.addClass("helm-folder-picker-modal");
    this.contentEl.empty();
    this.contentEl.createEl("h3", { text: "关联本地文件夹" });
    this.contentEl.createEl("p", { text: "选择 Vault 中已有的文件夹。文件原地保留，Helm 不会改写或加密文件内容。" });
    const search = this.contentEl.createEl("input", {
      cls: "helm-folder-picker-search",
      attr: { type: "search", placeholder: "筛选文件夹", autocomplete: "off" }
    });
    const list = this.contentEl.createDiv({ cls: "helm-folder-picker-list" });
    const folders = vaultFolders(this.app).filter((folder) => {
      const path = normalizeFolderPath(folder.path);
      const cards = String(CARD_FOLDER || "").replace(/^\/+|\/+$/g, "");
      return !cards || (!pathIsInside(path, cards) && !pathIsInside(cards, path));
    });
    const paint = () => {
      list.empty();
      const query = search.value.trim().toLocaleLowerCase();
      const matches = folders.filter((folder) => String(folder.path).toLocaleLowerCase().includes(query));
      if (!matches.length) {
        list.createDiv({ cls: "helm-folder-picker-empty", text: folders.length ? "没有匹配的文件夹" : "Vault 中没有可关联的文件夹" });
        return;
      }
      for (const folder of matches) {
        const path = normalizeFolderPath(folder.path);
        makeButton(list, path, "helm-folder-picker-item" + (path.toLocaleLowerCase() === this.currentPath.toLocaleLowerCase() ? " is-current" : ""), () => {
          this.close();
          this.onSelect(path);
        });
      }
    };
    search.addEventListener("input", paint);
    paint();
    window.setTimeout(() => search.focus(), 0);
  }
  onClose() { this.contentEl.empty(); }
}

class FolderPasswordModal extends Modal {
  constructor(app, submit) {
    super(app);
    this.submit = submit;
  }
  onOpen() {
    this.modalEl.addClass("helm-folder-password-modal");
    this.contentEl.empty();
    this.contentEl.createEl("h3", { text: "修改访问密码" });
    const password = this.contentEl.createEl("input", {
      cls: "helm-private-password",
      attr: { type: "password", placeholder: "新密码，至少 8 个字符", autocomplete: "new-password" }
    });
    const confirmation = this.contentEl.createEl("input", {
      cls: "helm-private-password",
      attr: { type: "password", placeholder: "再次输入新密码", autocomplete: "new-password" }
    });
    const error = this.contentEl.createDiv({ cls: "helm-private-status" });
    const actions = this.contentEl.createDiv({ cls: "helm-private-prompt-actions" });
    makeButton(actions, "取消", "", () => this.close());
    const save = makeButton(actions, "保存密码", "mod-cta", async () => {
      if (password.value.length < 8) {
        error.setText("请设置至少 8 个字符的密码。");
        password.focus();
        return;
      }
      if (password.value !== confirmation.value) {
        error.setText("两次输入的密码不一致。");
        confirmation.focus();
        return;
      }
      save.disabled = true;
      try {
        await this.submit(password.value);
        this.close();
      } catch (failure) {
        error.setText(failure && failure.message ? failure.message : String(failure));
        save.disabled = false;
      } finally {
        password.value = "";
        confirmation.value = "";
      }
    });
    confirmation.addEventListener("keydown", (event) => { if (event.key === "Enter") save.click(); });
    window.setTimeout(() => password.focus(), 0);
  }
  onClose() { this.contentEl.empty(); }
}

class SecureFolderView {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = null;
    this.mounted = false;
    this.unlocked = false;
    this.pendingFolderPath = "";
    this.query = "";
    this.statusEl = null;
    this.lockTimer = null;
    this.lockPromise = null;
    this.pointerHandler = () => this.resetLockTimer();

    // 拾光日记视图状态
    const now = new Date();
    this.calYear = now.getFullYear();
    this.calMonth = now.getMonth() + 1;
    this.selectedDateKey = ""; // 日历筛选日期（空 = 显示全部时间轴）
    this.selectedMoodFilter = "";
    this.activePath = "";
    this.viewMode = "write"; // "write" (即时渲染写作) | "read" (纯只读)
    this.sourceMode = false; // false = 即时渲染 (Live Preview), true = Markdown 源码
    this.zenMode = false; // 沉浸专注写作模式（收起顶栏与右侧日历/时间轴）
    this.tocOpen = plugin && plugin.settings ? plugin.settings.markdownToc !== false : true;
    this.tocSidebar = null;
    this._tocTimer = null;
    this._tocToggleBtn = null;
    this._readScrollSpyCleanup = null;
    this.promptsOpen = false;
    this.stickersOpen = false;
    this.activeStickerGroup = "mood";
    this.entries = [];
    this.otherFiles = [];
    this.contentCache = new Map();
    this.pendingSave = null; // { path, content, timer }
    this.saving = null;
    this.deletingPath = "";
    this.entryMenu = null;
    this.deleteDialog = null;
    this.selfModifyingPath = "";
    this.renderComponent = null;
    this.activeEditor = null;
    this._shellEl = null;
    this.vaultEventRefs = [];
    this.reloadTimer = null;
    this.loadSeq = 0;
    this._officePreviewPath = "";
    this._officePreviewHost = null;
    this._officePreviewPanel = null;
    this._officePreviewMountSeq = 0;
  }

  displayName() {
    return String(this.plugin.settings.secureJournalName || "").trim() || DEFAULT_SECURE_MODULE_NAME;
  }

  folderPath() {
    return normalizeFolderPath(this.pendingFolderPath || this.plugin.settings.secureJournalFolder || "");
  }

  mount(container) {
    // 日记已自行监听 Vault。宿主收到自动保存通知时，沿用原编辑器和输入法会话。
    if (this.mounted && this.containerEl === container && this._shellEl?.isConnected) return;
    if (this.containerEl && this.pointerHandler) this.containerEl.removeEventListener("pointerdown", this.pointerHandler);
    this.containerEl = container;
    this.mounted = true;
    this.containerEl.addEventListener("pointerdown", this.pointerHandler);
    if (this.unlocked) {
      this.attachVaultWatchers();
      void this.refreshJournalData();
    } else {
      this.renderLocked();
    }
  }

  destroy() {
    this.dismissEntryActions();
    this.closeOfficePreview();
    this.mounted = false;
    this.detachVaultWatchers();
    this.destroyActiveEditor();
    this.destroyTocSidebar();
    this.unloadRenderComponent();
    if (this.containerEl && this.pointerHandler) this.containerEl.removeEventListener("pointerdown", this.pointerHandler);
    void this.lock("模块已离开并锁定。");
  }

  destroyTocSidebar() {
    if (this._tocTimer) {
      window.clearTimeout(this._tocTimer);
      this._tocTimer = null;
    }
    if (this._readScrollSpyCleanup) {
      this._readScrollSpyCleanup();
      this._readScrollSpyCleanup = null;
    }
    if (this.tocSidebar) {
      try { this.tocSidebar.destroy(); } catch (e) {}
      this.tocSidebar = null;
    }
  }

  setTocOpen(open) {
    this.tocOpen = Boolean(open);
    if (this.tocSidebar) this.tocSidebar.setOpen(this.tocOpen, false);
    if (this._tocToggleBtn && this._tocToggleBtn.isConnected) {
      this._tocToggleBtn.classList.toggle("is-active", this.tocOpen);
    }
  }

  jumpJournalHeading(item, idx) {
    if (!item) return;
    if (this.viewMode === "write" && this.activeEditor && typeof this.activeEditor.scrollToLine === "function") {
      this.activeEditor.scrollToLine(item.line);
      return;
    }
    if (this._canvasEl) {
      const host = this._canvasEl.querySelector(".helm-journal-md-host");
      const headings = collectRenderedHeadingEls(host);
      const target = headings[idx] || headings.find((el) => el.textContent && el.textContent.trim() === item.text);
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }

  attachJournalReadScrollSpy(renderHost) {
    if (this._readScrollSpyCleanup) {
      this._readScrollSpyCleanup();
      this._readScrollSpyCleanup = null;
    }
    if (!this._canvasEl || !renderHost) return;
    let raf = null;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = null;
        if (!this._canvasEl || !this.tocSidebar) return;
        const headings = collectRenderedHeadingEls(renderHost);
        if (!headings.length) return;
        const topEdge = this._canvasEl.getBoundingClientRect().top + 48;
        let active = 0;
        for (let i = 0; i < headings.length; i += 1) {
          if (headings[i].getBoundingClientRect().top <= topEdge) active = i;
          else break;
        }
        this.tocSidebar.setActiveIndex(active);
      });
    };
    this._canvasEl.addEventListener("scroll", onScroll, { passive: true });
    this._readScrollSpyCleanup = () => {
      if (raf) window.cancelAnimationFrame(raf);
      if (this._canvasEl) this._canvasEl.removeEventListener("scroll", onScroll);
    };
  }

  destroyActiveEditor() {
    if (this.activeEditor) {
      try { this.activeEditor.destroy(); } catch (e) {}
      this.activeEditor = null;
    }
  }

  unloadRenderComponent() {
    if (this.renderComponent) {
      try { this.renderComponent.unload(); } catch (e) {}
      this.renderComponent = null;
    }
  }

  attachVaultWatchers() {
    this.detachVaultWatchers();
    if (!this.app || !this.app.vault || typeof this.app.vault.on !== "function") return;
    const onVaultEvent = (file) => {
      if (!this.unlocked || !this.mounted) return;
      const folder = this.folderPath();
      if (!folder || !file || !file.path || !pathIsInside(file.path, folder)) return;
      if (this.selfModifyingPath && file.path === this.selfModifyingPath) return;
      if (file.path === this.deletingPath) return;
      if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
      this.reloadTimer = window.setTimeout(() => {
        this.reloadTimer = null;
        if (this.unlocked && this.mounted) void this.refreshJournalData(true);
      }, 220);
    };
    for (const evt of ["modify", "create", "delete", "rename"]) {
      this.vaultEventRefs.push(this.app.vault.on(evt, onVaultEvent));
    }
  }

  detachVaultWatchers() {
    this.loadSeq += 1;
    if (this.reloadTimer) {
      window.clearTimeout(this.reloadTimer);
      this.reloadTimer = null;
    }
    if (this.app && this.app.vault && typeof this.app.vault.offref === "function") {
      for (const ref of this.vaultEventRefs) {
        try { this.app.vault.offref(ref); } catch (e) {}
      }
    }
    this.vaultEventRefs = [];
  }

  setStatus(message) {
    if (this.statusEl && this.statusEl.isConnected) this.statusEl.setText(message || "");
  }

  renderLocked(message) {
    this.dismissEntryActions();
    if (!this.containerEl || !this.mounted) return;
    this.closeOfficePreview();
    this.detachVaultWatchers();
    this.destroyActiveEditor();
    this.unloadRenderComponent();
    this.zenMode = false;
    this._shellEl = null;
    const container = this.containerEl;
    container.empty();
    this.statusEl = null;
    const panel = container.createDiv({ cls: "helm-private-locked helm-folder-locked" });
    panel.createDiv({ cls: "helm-private-lock-icon", text: "✦" });
    panel.createEl("h1", { text: this.displayName() });
    panel.createEl("p", { text: "私密日记与成长时间轴空间。解锁后可按日历与时间轴回顾历程，并在温润的日记纸笺中沉浸写作。" });
    panel.createEl("p", {
      cls: "helm-private-lock-note",
      text: "这是 Helm 界面访问锁。日记仍以标准明文 Markdown 保存在你指定的本地文件夹中，零格式锁定，不改写原路径。"
    });
    const blurPolicy = getBlurLockMode(this.plugin.currentBlurLockMode ? this.plugin.currentBlurLockMode() : "");
    panel.createDiv({
      cls: "helm-folder-locked-policy",
      text: "🔒 当前切屏锁定策略：" + blurPolicy.label + "（解锁后可在顶部栏或设置中随时调整）"
    });
    const folder = this.folderPath();
    const folderRow = panel.createDiv({ cls: "helm-folder-locked-folder" });
    folderRow.createSpan({ text: folder ? (this.pendingFolderPath && this.pendingFolderPath !== this.plugin.settings.secureJournalFolder ? "已选择新目录" : "已关联日记目录：" + folder) : "尚未关联文件夹" });
    makeButton(folderRow, folder ? "更换目录" : "选择文件夹", "", () => this.pickFolder());
    const hasVerifier = !!this.plugin.settings.secureJournalFolderVerifier;
    const password = panel.createEl("input", {
      cls: "helm-private-password",
      attr: {
        type: "password",
        autocomplete: hasVerifier ? "current-password" : "new-password",
        placeholder: hasVerifier ? "输入访问密码解锁拾光" : "设置至少 8 个字符的访问密码"
      }
    });
    const confirmation = hasVerifier ? null : panel.createEl("input", {
      cls: "helm-private-password",
      attr: { type: "password", autocomplete: "new-password", placeholder: "再次输入密码" }
    });
    const showRow = panel.createEl("label", { cls: "helm-private-show-password" });
    const show = showRow.createEl("input", { attr: { type: "checkbox" } });
    showRow.createSpan({ text: "显示密码" });
    show.addEventListener("change", () => {
      password.type = show.checked ? "text" : "password";
      if (confirmation) confirmation.type = show.checked ? "text" : "password";
    });
    this.statusEl = panel.createDiv({ cls: "helm-private-status", text: message || "" });
    const actions = panel.createDiv({ cls: "helm-private-locked-actions" });
    const submit = makeButton(actions, hasVerifier ? "解锁拾光" : "设置访问密码", "mod-cta", () => {
      if (!this.folderPath()) {
        this.setStatus("请先选择要关联的文件夹。");
        return;
      }
      if (hasVerifier) void this.unlock(password, submit);
      else void this.initialize(password, confirmation, submit);
    });
    password.addEventListener("keydown", (event) => {
      if (event.key === "Enter") confirmation ? confirmation.focus() : submit.click();
    });
    if (confirmation) confirmation.addEventListener("keydown", (event) => { if (event.key === "Enter") submit.click(); });
    window.setTimeout(() => password.focus(), 0);
  }

  pickFolder() {
    new SecureFolderPickerModal(this.app, this.folderPath(), (path) => {
      void this.selectFolder(path);
    }).open();
  }

  async selectFolder(path) {
    const next = normalizeFolderPath(path);
    if (!next) return;
    const node = this.app.vault.getAbstractFileByPath(next);
    if (!node || !Array.isArray(node.children)) {
      this.setStatus("所选文件夹已不存在，请重新选择。");
      return;
    }
    if (this.unlocked) {
      await this.flushActiveSave();
      const previous = this.plugin.settings.secureJournalFolder;
      const previousModules = (this.plugin.settings.modules || []).slice();
      try {
        if (previous) await this.plugin.closeSecureFolderEditors(previous);
        this.plugin.settings.secureJournalFolder = next;
        if (this.plugin.syncModulesFromVault) this.plugin.syncModulesFromVault();
        await this.plugin.persistSettings();
        if (this.plugin.syncSecureJournalFolderVisibility) this.plugin.syncSecureJournalFolderVisibility();
        if (this.plugin.refreshNavs) this.plugin.refreshNavs();
        this.query = "";
        this.activePath = "";
        this.selectedDateKey = "";
        this.selectedMoodFilter = "";
        this.contentCache.clear();
        void this.refreshJournalData();
      } catch (error) {
        this.plugin.settings.secureJournalFolder = previous;
        this.plugin.settings.modules = previousModules;
        this.setStatus("保存目录关联失败。 " + (error && error.message ? error.message : String(error)));
      }
      return;
    }
    this.pendingFolderPath = next;
    this.renderLocked();
  }

  async initialize(passwordInput, confirmationInput, button) {
    const password = String(passwordInput.value || "");
    if (password.length < 8) {
      this.setStatus("请设置至少 8 个字符的密码。");
      return;
    }
    if (!confirmationInput || password !== String(confirmationInput.value || "")) {
      this.setStatus("两次输入的密码不一致。");
      return;
    }
    button.disabled = true;
    passwordInput.value = "";
    confirmationInput.value = "";
    const previousFolder = this.plugin.settings.secureJournalFolder;
    const previousVerifier = this.plugin.settings.secureJournalFolderVerifier;
    const previousModules = (this.plugin.settings.modules || []).slice();
    try {
      const verifier = await encryptText(FOLDER_VERIFIER_TEXT, password);
      this.plugin.settings.secureJournalFolder = this.folderPath();
      this.plugin.settings.secureJournalFolderVerifier = verifier;
      if (this.plugin.syncModulesFromVault) this.plugin.syncModulesFromVault();
      try {
        await this.plugin.persistSettings();
      } catch (error) {
        this.plugin.settings.secureJournalFolder = previousFolder;
        this.plugin.settings.secureJournalFolderVerifier = previousVerifier;
        this.plugin.settings.modules = previousModules;
        throw error;
      }
      this.pendingFolderPath = "";
      if (this.plugin.syncSecureJournalFolderVisibility) this.plugin.syncSecureJournalFolderVisibility();
      if (this.plugin.refreshNavs) this.plugin.refreshNavs();
      this.unlocked = true;
      this.plugin.revealSecureFolderEditors(this.plugin.settings.secureJournalFolder);
      this.plugin.trackSensitiveSession(this);
      this.query = "";
      this.attachVaultWatchers();
      void this.refreshJournalData();
      this.resetLockTimer();
    } catch (error) {
      this.setStatus(error && error.message ? error.message : String(error));
      button.disabled = false;
    } finally {
      passwordInput.value = "";
      if (confirmationInput) confirmationInput.value = "";
    }
  }

  async unlock(passwordInput, button) {
    const password = String(passwordInput.value || "");
    if (!password) {
      this.setStatus("请输入访问密码。");
      return;
    }
    button.disabled = true;
    passwordInput.value = "";
    const previousFolder = this.plugin.settings.secureJournalFolder;
    try {
      const result = await unlockText(this.plugin.settings.secureJournalFolderVerifier, password);
      if (result.text !== FOLDER_VERIFIER_TEXT) throw new Error("访问密码错误，或校验信息已损坏。");
      if (result.metadata && result.metadata.salt) result.metadata.salt.fill(0);
      const nextFolder = this.folderPath();
      if (!this.app.vault.getAbstractFileByPath(nextFolder)) throw new Error("关联文件夹已不存在，请重新选择。");
      if (nextFolder !== previousFolder) {
        const previousModules = (this.plugin.settings.modules || []).slice();
        this.plugin.settings.secureJournalFolder = nextFolder;
        if (this.plugin.syncModulesFromVault) this.plugin.syncModulesFromVault();
        try {
          await this.plugin.persistSettings();
        } catch (error) {
          this.plugin.settings.secureJournalFolder = previousFolder;
          this.plugin.settings.modules = previousModules;
          throw error;
        }
        if (this.plugin.syncSecureJournalFolderVisibility) this.plugin.syncSecureJournalFolderVisibility();
        if (this.plugin.refreshNavs) this.plugin.refreshNavs();
      }
      this.pendingFolderPath = "";
      this.unlocked = true;
      this.plugin.revealSecureFolderEditors(nextFolder);
      this.plugin.trackSensitiveSession(this);
      this.query = "";
      this.attachVaultWatchers();
      void this.refreshJournalData();
      this.resetLockTimer();
    } catch (error) {
      this.setStatus(error && error.message ? error.message : String(error));
      button.disabled = false;
    } finally {
      passwordInput.value = "";
    }
  }

  resetLockTimer() {
    if (this.lockTimer) window.clearTimeout(this.lockTimer);
    this.lockTimer = null;
    const minutes = Number(this.plugin.settings.privacy && this.plugin.settings.privacy.autoLockMinutes);
    if (!this.unlocked || !minutes || minutes < 0) return;
    this.lockTimer = window.setTimeout(() => {
      this.lockTimer = null;
      void this.lock("因长时间无操作已锁定。", true);
    }, minutes * 60 * 1000);
  }

  async flushActiveSave() {
    if (!this.pendingSave) return this.saving || true;
    const job = this.pendingSave;
    this.pendingSave = null;
    if (job.timer) window.clearTimeout(job.timer);
    const previous = this.saving;
    const save = (async () => {
      if (previous) await previous;
      const file = this.app.vault.getAbstractFileByPath(job.path);
      if (!file || file !== job.file || !pathIsInside(job.path, this.folderPath())) return false;
      this.selfModifyingPath = job.path;
      try {
        await this.app.vault.modify(file, job.content);
        return true;
      } catch (_) {
        return false;
      } finally {
        window.setTimeout(() => {
          if (this.selfModifyingPath === job.path) this.selfModifyingPath = "";
        }, 150);
      }
    })();
    this.saving = save;
    try {
      return await save;
    } finally {
      if (this.saving === save) this.saving = null;
    }
  }

  scheduleAutoSave(file, nextRaw, statusBadge) {
    if (!file) return;
    if (this.pendingSave && this.pendingSave.path !== file.path) {
      void this.flushActiveSave();
    } else if (this.pendingSave && this.pendingSave.timer) {
      window.clearTimeout(this.pendingSave.timer);
    }
    this.contentCache.set(file.path, nextRaw);
    const modeTag = this.viewMode === "write" ? (this.sourceMode ? "源码模式 · " : "即时渲染 · ") : "";
    if (statusBadge) statusBadge.setText(modeTag + "正在保存…");
    const timer = window.setTimeout(async () => {
      const saved = await this.flushActiveSave();
      if (!this.unlocked || this.contentCache.get(file.path) !== nextRaw) return;
      if (!saved) {
        if (statusBadge?.isConnected) statusBadge.setText("保存失败，请检查文件状态");
        return;
      }
      const doneTag = this.viewMode === "write" ? (this.sourceMode ? "源码模式 · " : "即时渲染 · ") : "";
      if (statusBadge && statusBadge.isConnected) statusBadge.setText(doneTag + "已自动保存");
      // 同步刷新缓存条目元数据与右侧日历/时间轴摘要（不打断正在输入的编辑框）
      this.refreshEntryInMemory(file, nextRaw);
    }, 550);
    this.pendingSave = { file, path: file.path, content: nextRaw, timer };
  }

  refreshEntryInMemory(file, raw) {
    const idx = this.entries.findIndex((item) => item.path === file.path);
    if (idx >= 0) {
      this.entries[idx] = extractDiaryEntryMeta(file, raw);
      this.paintRightRail();
    }
  }

  async lock(message, announce = false) {
    this.dismissEntryActions();
    if (this.lockPromise) return this.lockPromise;
    if (this.lockTimer) window.clearTimeout(this.lockTimer);
    this.lockTimer = null;
    await this.flushActiveSave();
    if (!this.unlocked) {
      if (this.mounted) this.renderLocked(message);
      return true;
    }
    this.unlocked = false;
    this.zenMode = false;
    this.query = "";
    this.entries = [];
    this.otherFiles = [];
    this.contentCache.clear();
    this.detachVaultWatchers();
    this.destroyActiveEditor();
    this.unloadRenderComponent();
    this.plugin.untrackSensitiveSession(this);
    const folder = normalizeFolderPath(this.plugin.settings.secureJournalFolder);
    const closing = this.plugin.closeSecureFolderEditors ? this.plugin.closeSecureFolderEditors(folder) : Promise.resolve();
    if (this.mounted) this.renderLocked(message);
    const task = Promise.resolve(closing).catch(() => false).then(() => {
      if (announce && message) new Notice(message);
      return true;
    });
    this.lockPromise = task;
    try {
      return await task;
    } finally {
      if (this.lockPromise === task) this.lockPromise = null;
    }
  }

  getFiles() {
    const folder = this.folderPath();
    if (!folder) return [];
    return this.app.vault.getFiles()
      .filter((file) => pathIsInside(file.path, folder))
      .sort((left, right) => Number(right.stat && right.stat.mtime || 0) - Number(left.stat && left.stat.mtime || 0) || left.path.localeCompare(right.path));
  }

  openFile(file) {
    this.resetLockTimer();
    if (this.plugin.openSecureFolderFile) {
      this.plugin.openSecureFolderFile(file);
      return;
    }
    void this.app.workspace.getLeaf("tab").openFile(file);
  }

  previewOfficeFile(file) {
    if (!this.unlocked || !file || !pathIsInside(file.path, this.folderPath()) || !isOfficePreviewableFile(file)) return;
    this.resetLockTimer();
    this._officePreviewPath = file.path;
    if (this._officePreviewHost && this._officePreviewHost.isConnected) this.mountOfficePreview(this._officePreviewHost);
    else this.renderUnlocked();
  }

  mountOfficePreview(host) {
    const path = this._officePreviewPath;
    if (!this.unlocked || !path || !host) return;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || !pathIsInside(path, this.folderPath()) || !isOfficePreviewableFile(file)) {
      this.closeOfficePreview(path, host);
      return;
    }
    const sequence = ++this._officePreviewMountSeq;
    this._officePreviewHost = host;
    this._officePreviewPanel = mountOfficeDocumentPreview(host, this.app, file, {
      isActive: () => this.unlocked && this.mounted && sequence === this._officePreviewMountSeq && this._officePreviewPath === path && this._officePreviewHost === host,
      onClose: () => this.closeOfficePreview(path, host),
      onOpenNative: () => {
        this.closeOfficePreview(path, host);
        this.resetLockTimer();
        void this.plugin.openNativeFile(file);
      }
    });
  }

  closeOfficePreview(path, host) {
    if (path && this._officePreviewPath !== path) return;
    const target = host || this._officePreviewHost;
    this._officePreviewPath = "";
    this._officePreviewMountSeq += 1;
    this._officePreviewHost = null;
    this._officePreviewPanel = null;
    if (target) {
      target.replaceChildren();
      target.hidden = true;
    }
  }

  async refreshJournalData(preserveEditorIfWriting = false) {
    if (!this.unlocked || !this.mounted) return;
    const seq = ++this.loadSeq;
    const currentPath = this.activePath;
    const files = this.getFiles();
    const mdFiles = files.filter((f) => String(f.extension || "").toLowerCase() === "md");
    const otherFiles = files.filter((f) => String(f.extension || "").toLowerCase() !== "md");

    const entries = [];
    for (const file of mdFiles) {
      const before = this.contentCache.get(file.path);
      let raw = "";
      try {
        raw = await this.app.vault.cachedRead(file);
      } catch (e) {
        raw = this.contentCache.get(file.path) || "";
      }
      if (seq !== this.loadSeq || !this.unlocked || !this.mounted) return;
      // 刷新时间轴时，不能让异步读回的旧正文覆盖待保存或仍在选词的内容。
      if (this.contentCache.get(file.path) !== before || this.pendingSave?.path === file.path ||
          this.selfModifyingPath === file.path || (file.path === this.activePath && this.activeEditor?.isComposing())) {
        raw = this.contentCache.get(file.path) ?? raw;
      }
      this.contentCache.set(file.path, raw);
      entries.push(extractDiaryEntryMeta(file, raw));
    }

    entries.sort((a, b) => {
      if (b.dateKey !== a.dateKey) return b.dateKey.localeCompare(a.dateKey);
      return (b.mtime || 0) - (a.mtime || 0);
    });

    this.entries = entries;
    this.otherFiles = otherFiles;

    if (preserveEditorIfWriting && currentPath !== this.activePath) {
      this.paintRightRail();
      return;
    }
    if (this.activePath && !entries.some((e) => e.path === this.activePath)) {
      this.activePath = "";
    }
    if (!this.activePath && entries.length && !this.selectedDateKey) {
      this.activePath = entries[0].path;
      const firstDate = parseDateKey(entries[0].dateKey);
      if (firstDate) {
        this.calYear = firstDate.getFullYear();
        this.calMonth = firstDate.getMonth() + 1;
      }
    }

    if (preserveEditorIfWriting && this.viewMode === "write" && currentPath === this.activePath &&
        this.activeEditor && this._railEl?.isConnected) {
      const { body } = parseDiaryFrontmatter(this.contentCache.get(currentPath));
      if (!this.activeEditor.isComposing() && this.activeEditor.getValue() !== body.replace(/\r\n?/g, "\n")) {
        this.activeEditor.setValue(body);
        this.tocSidebar?.update(body, { friendlySyntax: this.plugin.isFriendlySyntaxEnabled?.() ?? true });
      }
      this.paintRightRail();
      return;
    }
    this.renderUnlocked();
  }

  async createDiaryForDate(dateKey, forceNew = false) {
    const folder = this.folderPath();
    const node = this.app.vault.getAbstractFileByPath(folder);
    if (!node || !Array.isArray(node.children)) {
      this.setStatus("关联文件夹已不存在，请更换目录。");
      return;
    }
    await this.flushActiveSave();
    const key = dateKey || formatDateKey(new Date());
    if (!forceNew) {
      const existing = this.entries.find((item) => item.dateKey === key);
      if (existing) {
        this.activePath = existing.path;
        this.selectedDateKey = key;
        this.viewMode = "write";
        const d = parseDateKey(key);
        if (d) {
          this.calYear = d.getFullYear();
          this.calMonth = d.getMonth() + 1;
        }
        this.renderUnlocked();
        return;
      }
    }

    let path = folder + "/" + key + ".md";
    let suffix = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = folder + "/" + key + "-" + suffix++ + ".md";
    }
    const template = buildNewDiaryTemplate(key);
    this.selfModifyingPath = path;
    try {
      const file = await this.app.vault.create(path, template);
      this.contentCache.set(file.path, template);
      this.activePath = file.path;
      this.selectedDateKey = key;
      this.viewMode = "write";
      const d = parseDateKey(key);
      if (d) {
        this.calYear = d.getFullYear();
        this.calMonth = d.getMonth() + 1;
      }
      await this.refreshJournalData();
    } catch (error) {
      this.setStatus("新建日记失败。 " + (error && error.message ? error.message : String(error)));
    } finally {
      window.setTimeout(() => {
        if (this.selfModifyingPath === path) this.selfModifyingPath = "";
      }, 150);
    }
  }

  // 兼容旧方法名
  async createMarkdownFile() {
    await this.createDiaryForDate(this.selectedDateKey || formatDateKey(new Date()), true);
  }

  dismissEntryActions() {
    this.entryMenu?.hide();
    this.entryMenu = null;
    const dialog = this.deleteDialog;
    this.deleteDialog = null;
    if (dialog?.open) dialog.close();
    dialog?.remove();
  }

  showEntryMenu(entry, anchor, event) {
    const shell = this._shellEl;
    const current = () => this.mounted && this.unlocked && shell?.isConnected && this._shellEl === shell &&
      !this.deleteDialog && !this.deletingPath && entry.file.path === entry.path &&
      pathIsInside(entry.path, this.plugin.settings.secureJournalFolder) &&
      this.app.vault.getAbstractFileByPath(entry.path) === entry.file;
    if (!current() || !shell.contains(anchor)) return;
    this.resetLockTimer();
    this.entryMenu?.hide();
    const menu = this.entryMenu = new Menu();
    menu.dom?.classList?.add("helm-menu");
    menu.addItem((item) => item.setTitle("在原生页签中打开").setIcon("external-link").onClick(async () => {
      if (!current()) return;
      const saved = await this.flushActiveSave();
      if (!current()) return;
      if (!saved) return this.setStatus("保存失败，请先检查日记状态。");
      this.openFile(entry.file);
    }));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("删除日记…").setIcon("trash-2").onClick(() => {
      if (current()) this.confirmDelete(entry);
    }));
    const isButton = anchor.hasAttribute("aria-haspopup");
    if (isButton) anchor.setAttribute("aria-expanded", "true");
    menu.onHide(() => {
      if (isButton) anchor.setAttribute("aria-expanded", "false");
      if (this.entryMenu === menu) this.entryMenu = null;
    });
    if (event) menu.showAtMouseEvent(event);
    else {
      const rect = anchor.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 3 }, anchor.ownerDocument);
    }
  }

  entryMenuButton(parent, entry) {
    const button = makeButton(parent, "", "clickable-icon helm-journal-more-btn", () => {
      this.showEntryMenu(entry, button);
    }, "更多日记操作");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    if (setIcon) setIcon(button, "more-horizontal");
    else button.setText("…");
  }

  bindTimelineActions(node, entry) {
    node.setAttribute("aria-keyshortcuts", "Shift+F10");
    node.setAttribute("aria-description", "右键或按 Shift+F10 查看更多日记操作");
    node.oncontextmenu = (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.showEntryMenu(entry, node, event);
    };
    node.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      const menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
      if (!menuKey && event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (menuKey) this.showEntryMenu(entry, node);
      else node.click();
    };
  }

  confirmDelete(entry) {
    if (!this.mounted || !this.unlocked || this.deleteDialog || this.deletingPath || !this._shellEl?.isConnected) return;
    this.resetLockTimer();
    const dialog = this.deleteDialog = this._shellEl.createEl("dialog", {
      cls: "helm-journal-delete-dialog", attr: { "aria-label": "删除日记" }
    });
    dialog.createEl("h3", { text: "将这篇日记移入回收站？" });
    dialog.createEl("p", { cls: "helm-journal-delete-file", text: entry.path.slice(this.folderPath().length + 1) });
    const message = dialog.createEl("p", {
      text: "仅移走这篇 Markdown 文件，保留附件。可在仓库的 .trash 文件夹中恢复，回收站里的文件仍为明文。",
      attr: { role: "status" }
    });
    const actions = dialog.createDiv({ cls: "helm-journal-delete-actions" });
    const cancel = makeButton(actions, "取消", "", () => this.dismissEntryActions());
    const snapshot = this.contentCache.get(entry.path);
    const confirm = makeButton(actions, "移入回收站", "mod-warning", async () => {
      if (confirm.disabled || this.deleteDialog !== dialog) return;
      cancel.disabled = confirm.disabled = true;
      try {
        await this.trashDiary(entry, snapshot, dialog);
        if (this.deleteDialog === dialog) this.dismissEntryActions();
      } catch (error) {
        if (this.deleteDialog !== dialog) return;
        message.setText(error.diaryMessage || "移入回收站失败，日记已保留。请检查文件状态后重试。");
        cancel.disabled = false;
        cancel.focus();
      }
    });
    confirm.setAttribute("data-confirm-delete", "");
    dialog.oncancel = (event) => {
      event.preventDefault();
      if (!cancel.disabled) this.dismissEntryActions();
    };
    dialog.showModal();
    cancel.focus();
  }

  async trashDiary(entry, snapshot, dialog) {
    const { file, path } = entry;
    const { vault, workspace } = this.app;
    const folder = this.folderPath();
    const fail = (diaryMessage) => { throw Object.assign(new Error(diaryMessage), { diaryMessage }); };
    const validate = () => {
      if (!this.mounted || !this.unlocked || !dialog?.isConnected || this.deleteDialog !== dialog ||
          !folder || folder !== this.folderPath() || folder !== normalizeFolderPath(this.plugin.settings.secureJournalFolder) ||
          !path.startsWith(folder + "/") || path.split("/").some((part) => !part || part.startsWith(".")) ||
          file?.path !== path || file.extension?.toLowerCase() !== "md" || Array.isArray(file.children) ||
          vault.getAbstractFileByPath(path) !== file || !this.entries.some((e) => e.path === path && e.file === file) ||
          typeof snapshot !== "string" || this.contentCache.get(path) !== snapshot) {
        fail("日记或所在目录已变更，请重新选择。");
      }
      if (this.activePath === path && this.activeEditor?.isComposing()) fail("请先完成中文输入。");
    };
    if (this.deletingPath) fail("正在处理另一篇日记。");
    validate();
    this.deletingPath = path;
    try {
      // A pending autosave must finish before moving the file, including a
      // write already started by the debounce timer. Never use vault.delete.
      if (!await this.flushActiveSave()) fail("自动保存失败，已取消删除。");
      validate();
      const source = await vault.read(file);
      validate();
      if (source !== snapshot || this.pendingSave?.path === path || this.saving) {
        fail("日记内容已变化，请确认最新内容后重试。");
      }
      const open = openLeavesForPath(workspace, path);
      if (!openEditorsMatchSource(open, path, source)) fail("其他标签页还有未保存的修改，请先保存后再试。");
      workspace.iterateAllLeaves((leaf) => {
        const other = leaf.view?.journal?.folderView;
        if (other && other !== this && other.unlocked && (other.activePath === path || other.pendingSave?.path === path)) {
          fail("这篇日记正在另一个拾光窗口中打开，请先关闭后再试。");
        }
      });
      await vault.trash(file, false);
    } finally {
      this.deletingPath = "";
    }
    this.loadSeq++;
    this.contentCache.delete(path);
    if (!this.mounted || !this.unlocked || this.folderPath() !== folder) return;
    const index = this.entries.findIndex((item) => item.path === path);
    this.entries = this.entries.filter((item) => item.path !== path);
    if (this.activePath === path) {
      const next = this.entries.find((item) => item.dateKey === entry.dateKey) ||
        this.entries[Math.min(index, this.entries.length - 1)];
      this.activePath = next?.path || "";
      this.selectedDateKey = this.selectedDateKey && next ? next.dateKey : "";
      const date = next && parseDateKey(next.dateKey);
      if (date) {
        this.calYear = date.getFullYear();
        this.calMonth = date.getMonth() + 1;
      } else {
        this.zenMode = false;
      }
      this.renderUnlocked();
    } else {
      this.todayButton?.setText(this.entries.some((item) => item.dateKey === formatDateKey(new Date())) ? "继续今日" : "写今天");
      this.paintRightRail();
    }
    this.setStatus("日记已移入仓库回收站，可从 .trash 恢复。");
  }

  async updateEntryMeta(entry, patch) {
    if (!entry || !entry.file) return;
    await this.flushActiveSave();
    const currentRaw = this.contentCache.get(entry.path) ?? (await this.app.vault.read(entry.file));
    const nextRaw = updateDiaryFrontmatter(currentRaw, patch);
    if (nextRaw === currentRaw) return;
    this.selfModifyingPath = entry.path;
    try {
      await this.app.vault.modify(entry.file, nextRaw);
      this.contentCache.set(entry.path, nextRaw);
      this.refreshEntryInMemory(entry.file, nextRaw);
      this.paintMainCanvas();
    } catch (error) {
      this.setStatus("更新日记属性失败：" + (error && error.message ? error.message : String(error)));
    } finally {
      window.setTimeout(() => {
        if (this.selfModifyingPath === entry.path) this.selfModifyingPath = "";
      }, 150);
    }
  }

  changePassword() {
    new FolderPasswordModal(this.app, async (password) => {
      const previous = this.plugin.settings.secureJournalFolderVerifier;
      this.plugin.settings.secureJournalFolderVerifier = await encryptText(FOLDER_VERIFIER_TEXT, password);
      try {
        await this.plugin.persistSettings();
      } catch (error) {
        this.plugin.settings.secureJournalFolderVerifier = previous;
        throw error;
      }
      this.renderUnlocked();
      this.resetLockTimer();
    }).open();
  }

  entriesByDateMap() {
    const map = new Map();
    for (const item of this.entries) {
      if (!map.has(item.dateKey)) map.set(item.dateKey, []);
      map.get(item.dateKey).push(item);
    }
    return map;
  }

  activeEntry() {
    return this.entries.find((item) => item.path === this.activePath) || null;
  }

  renderUnlocked() {
    if (!this.unlocked || !this.containerEl || !this.mounted) return;
    this.dismissEntryActions();
    const container = this.containerEl;
    this.destroyActiveEditor();
    this.destroyTocSidebar();
    container.empty();
    this.unloadRenderComponent();

    const shell = container.createDiv({
      cls: "helm-private-app helm-folder-app helm-journal-app" + (this.zenMode ? " is-zen-mode" : "")
    });
    this._shellEl = shell;

    // 顶部栏：拾光身份 + 今日写作入口 + 安全控制
    const header = shell.createDiv({ cls: "helm-private-header helm-journal-header" });
    const identity = header.createDiv({ cls: "helm-private-identity" });
    identity.createEl("span", { cls: "helm-private-eyebrow", text: "HELM · 拾光日记" });
    const titleRow = identity.createDiv({ cls: "helm-journal-title-row" });
    titleRow.createEl("h1", { text: this.displayName() });
    const folderPath = this.folderPath();
    titleRow.createSpan({ cls: "helm-journal-folder-pill", text: folderPath });

    const actions = header.createDiv({ cls: "helm-private-header-actions" });
    const todayKey = formatDateKey(new Date());
    const hasToday = this.entries.some((e) => e.dateKey === todayKey);
    this.todayButton = makeButton(actions, hasToday ? "继续今日" : "写今天", "mod-cta", () => void this.createDiaryForDate(todayKey, false));
    makeButton(actions, "新建日记", "", () => void this.createDiaryForDate(this.selectedDateKey || todayKey, true));
    makeButton(actions, "更换目录", "", () => this.pickFolder());
    makeButton(actions, "修改密码", "", () => this.changePassword());
    makeButton(actions, "锁定", "", () => void this.lock("已锁定拾光日记。", true));

    const statusBar = shell.createDiv({ cls: "helm-private-statusbar helm-journal-statusbar" });
    this.statusEl = statusBar.createSpan({ text: "本地明文 Markdown 存储 · 随写随存，记录你的每一步成长" });

    const lockPolicyWrap = statusBar.createDiv({ cls: "helm-journal-lock-wrap" });
    const lockPolicyIcon = lockPolicyWrap.createSpan({ cls: "helm-journal-lock-ico" });
    if (setIcon) setIcon(lockPolicyIcon, "shield");
    else lockPolicyIcon.setText("🔒");
    lockPolicyWrap.createSpan({ cls: "helm-journal-lock-lbl", text: "切屏策略" });
    const lockSelect = lockPolicyWrap.createEl("select", {
      cls: "helm-journal-lock-select",
      attr: { "aria-label": "切屏 / 失焦锁定策略", title: "选择切换窗口离开 Obsidian 时的自动锁定策略" }
    });
    const currentPolicyId = this.plugin.currentBlurLockMode ? this.plugin.currentBlurLockMode() : "delay_3m";
    for (const mode of BLUR_LOCK_MODES) {
      const opt = lockSelect.createEl("option", { value: mode.id, text: mode.shortLabel });
      opt.title = mode.label;
      if (mode.id === currentPolicyId) opt.selected = true;
    }
    lockSelect.addEventListener("change", async () => {
      this.resetLockTimer();
      const chosen = getBlurLockMode(lockSelect.value);
      if (typeof this.plugin.setBlurLockMode === "function") {
        await this.plugin.setBlurLockMode(chosen.id);
      }
      new Notice("切屏锁定策略已切换为：" + chosen.label);
    });

    const officePreviewHost = shell.createDiv({ cls: "helm-office-preview-slot helm-private-office-preview-slot" });
    this._officePreviewHost = officePreviewHost;
    if (this._officePreviewPath) this.mountOfficePreview(officePreviewHost);
    else officePreviewHost.hidden = true;

    // 主体：左（可选文档目录栏 + 日记阅读/写作画布）+ 右（月历与成长时间轴）
    const body = shell.createDiv({ cls: "helm-journal-body" });
    const stage = body.createDiv({ cls: "helm-journal-stage" });
    this.tocSidebar = createEmbeddedTocSidebar({
      parent: stage,
      initialOpen: this.tocOpen,
      width: 204,
      setIcon,
      onToggleOpen: (nextOpen) => {
        this.tocOpen = nextOpen;
        if (this._tocToggleBtn && this._tocToggleBtn.isConnected) {
          this._tocToggleBtn.classList.toggle("is-active", nextOpen);
        }
      },
      onJump: (item, idx) => this.jumpJournalHeading(item, idx)
    });
    this._canvasEl = stage.createDiv({ cls: "helm-journal-canvas" });
    this._railEl = body.createDiv({ cls: "helm-journal-rail" });

    this.paintMainCanvas();
    this.paintRightRail();
  }

  paintMainCanvas() {
    if (!this._canvasEl || !this._canvasEl.isConnected) return;
    const canvas = this._canvasEl;
    if (this._readScrollSpyCleanup) {
      this._readScrollSpyCleanup();
      this._readScrollSpyCleanup = null;
    }
    this.destroyActiveEditor();
    canvas.empty();
    this.unloadRenderComponent();

    const entry = this.activeEntry();
    if (!entry) {
      if (this.tocSidebar) this.tocSidebar.update("");
      this.paintEmptyCanvas(canvas);
      return;
    }

    const raw = this.contentCache.get(entry.path) ?? "";
    const parsed = parseDiaryFrontmatter(raw);
    const friendly = this.plugin && typeof this.plugin.isFriendlySyntaxEnabled === "function"
      ? this.plugin.isFriendlySyntaxEnabled()
      : true;
    if (this.tocSidebar) {
      this.tocSidebar.update(parsed.body, { friendlySyntax: friendly });
    }
    const activeMoodObj = findDiaryMood(entry.mood);
    const activeWeatherObj = findDiaryWeather(entry.weather);
    const readMins = Math.max(1, Math.ceil((entry.charCount || 0) / 300));
    const paper = canvas.createDiv({ cls: "helm-journal-paper" });

    // 1) 日记信笺抬头：日期印章 + 心情天气徽章 + 模式切换 + 原生打开
    const masthead = paper.createDiv({ cls: "helm-journal-masthead" });
    const dateStamp = masthead.createDiv({ cls: "helm-journal-datestamp" });
    dateStamp.createSpan({ cls: "helm-journal-daynum", text: entry.display.day || "--" });
    const dateSub = dateStamp.createDiv({ cls: "helm-journal-datesub" });
    const ymRow = dateSub.createDiv({ cls: "helm-journal-ym-row" });
    ymRow.createSpan({
      cls: "helm-journal-ym",
      text: (entry.display.year ? entry.display.year + "年" + entry.display.month + "月" : entry.dateKey) + (entry.display.weekdayFull ? " · " + entry.display.weekdayFull : "")
    });
    if (activeMoodObj || activeWeatherObj || entry.mood || entry.weather) {
      const parts = [];
      if (activeMoodObj) parts.push(activeMoodObj.symbol + " " + activeMoodObj.label);
      else if (entry.mood) parts.push(entry.mood);
      if (activeWeatherObj) parts.push(activeWeatherObj.symbol + " " + activeWeatherObj.label);
      else if (entry.weather) parts.push(entry.weather);
      ymRow.createSpan({ cls: "helm-journal-stamp-pill", text: parts.join(" · ") });
    }
    const timeLine = dateSub.createDiv({ cls: "helm-journal-subline" });
    timeLine.createSpan({ text: entry.timeLabel ? "更新于 " + entry.timeLabel : entry.basename });
    timeLine.createSpan({ text: " · " + entry.charCount + " 字 · 约 " + readMins + " 分钟" });

    const modeBar = masthead.createDiv({ cls: "helm-journal-modebar" });
    const tocBtn = makeButton(
      modeBar,
      "",
      "clickable-icon helm-journal-ghost-btn" + (this.tocOpen ? " is-active" : ""),
      () => this.setTocOpen(!this.tocOpen),
      "展开 / 收起左侧文档目录栏"
    );
    if (setIcon) {
      const ico = tocBtn.createSpan({ cls: "helm-journal-btn-ico" });
      setIcon(ico, "list-tree");
    }
    tocBtn.createSpan({ text: "目录" });
    this._tocToggleBtn = tocBtn;

    const seg = modeBar.createDiv({ cls: "helm-journal-seg" });
    makeButton(seg, "阅读", "clickable-icon helm-journal-seg-btn" + (this.viewMode === "read" ? " is-active" : ""), async () => {
      if (this.viewMode === "read") return;
      await this.flushActiveSave();
      this.viewMode = "read";
      this.paintMainCanvas();
    }, "纯只读浏览视图");
    makeButton(seg, "写作", "clickable-icon helm-journal-seg-btn" + (this.viewMode === "write" ? " is-active" : ""), () => {
      if (this.viewMode === "write") return;
      this.viewMode = "write";
      this.paintMainCanvas();
    }, "沉浸式即时渲染写作（支持随时切换源码）");

    const zenBtn = makeButton(
      modeBar,
      "",
      "clickable-icon helm-journal-ghost-btn helm-journal-zen-btn" + (this.zenMode ? " is-active" : ""),
      () => this.toggleZenMode(),
      this.zenMode ? "退出沉浸专注模式 (Esc)" : "进入沉浸专注模式，隐藏顶栏与右侧日历"
    );
    const updateZenBtn = () => {
      zenBtn.empty();
      if (setIcon) {
        const ico = zenBtn.createSpan({ cls: "helm-journal-btn-ico" });
        setIcon(ico, this.zenMode ? "minimize-2" : "maximize-2");
      }
      zenBtn.createSpan({ text: this.zenMode ? "退出沉浸" : "沉浸" });
      zenBtn.classList.toggle("is-active", this.zenMode);
      zenBtn.title = this.zenMode ? "退出沉浸专注模式 (Esc)" : "进入沉浸专注模式，隐藏顶栏与右侧日历";
    };
    this._updateZenBtn = updateZenBtn;
    updateZenBtn();

    this.entryMenuButton(modeBar, entry);

    // 2) 心情与天气元数据轻条（点击直接写回 YAML Frontmatter）
    const metaStrip = paper.createDiv({ cls: "helm-journal-metastrip" });

    const moodGroup = metaStrip.createDiv({ cls: "helm-journal-metagroup" });
    moodGroup.createSpan({ cls: "helm-journal-metalabel", text: "心情" });
    for (const m of DIARY_MOODS) {
      const isSelected = activeMoodObj ? activeMoodObj.id === m.id : entry.mood === m.id;
      const chip = makeButton(
        moodGroup,
        m.symbol + " " + m.label,
        "clickable-icon helm-journal-chip" + (isSelected ? " is-active" : ""),
        () => void this.updateEntryMeta(entry, { mood: isSelected ? "" : m.id }),
        "标记心情：" + m.symbol + " " + m.label
      );
      chip.dataset.mood = m.id;
    }

    const weatherGroup = metaStrip.createDiv({ cls: "helm-journal-metagroup" });
    weatherGroup.createSpan({ cls: "helm-journal-metalabel", text: "天气" });
    for (const w of DIARY_WEATHERS) {
      const isSelected = activeWeatherObj ? activeWeatherObj.id === w.id : entry.weather === w.id;
      makeButton(
        weatherGroup,
        w.symbol + " " + w.label,
        "clickable-icon helm-journal-chip" + (isSelected ? " is-active" : ""),
        () => void this.updateEntryMeta(entry, { weather: isSelected ? "" : w.id }),
        "标记天气：" + w.symbol + " " + w.label
      );
    }

    const saveBadge = metaStrip.createSpan({
      cls: "helm-journal-savebadge",
      text: this.viewMode === "write" ? (this.sourceMode ? "源码模式 · 已保存" : "即时渲染 · 已保存") : "已保存"
    });

    // 3) 日记内容区：阅读模式 / 写作模式
    if (this.viewMode === "read") {
      const readerWrap = paper.createDiv({ cls: "helm-journal-reader markdown-rendered" });
      const bodyMd = parsed.body.trim();
      if (!bodyMd) {
        const emptyBody = readerWrap.createDiv({ cls: "helm-journal-empty-body" });
        emptyBody.createEl("p", { text: "这篇日记还是空白的，点击下方开始记录此刻的想法吧。" });
        makeButton(emptyBody, "开始写作", "mod-cta", () => {
          this.viewMode = "write";
          this.paintMainCanvas();
        });
      } else {
        // 如果正文未以一级标题开头，补展示文题，使日记信笺感更完整
        const hasLeadingH1 = /^\s*#\s+/.test(bodyMd);
        if (!hasLeadingH1 && entry.title) {
          readerWrap.createEl("h1", { cls: "helm-journal-auto-title", text: entry.title });
        }
        const renderHost = readerWrap.createDiv({ cls: "helm-journal-md-host" });
        if (MarkdownRenderer && typeof MarkdownRenderer.render === "function" && Component) {
          this.renderComponent = new Component();
          this.renderComponent.load();
          void MarkdownRenderer.render(this.app, bodyMd, renderHost, entry.path, this.renderComponent).then(() => {
            this.attachJournalReadScrollSpy(renderHost);
          });
        } else {
          renderMarkdownPreview(renderHost, bodyMd);
          this.attachJournalReadScrollSpy(renderHost);
        }
      }

      const foot = paper.createDiv({ cls: "helm-journal-paper-foot" });
      const tagsBox = foot.createDiv({ cls: "helm-journal-foot-tags" });
      if (entry.tags.length) {
        for (const tag of entry.tags) {
          tagsBox.createSpan({ cls: "helm-journal-tag", text: "#" + tag });
        }
      } else {
        tagsBox.createSpan({ cls: "helm-journal-foot-muted", text: "📔 " + entry.basename + ".md" });
      }
      const footRight = foot.createDiv({ cls: "helm-journal-foot-right" });
      footRight.createSpan({
        cls: "helm-journal-foot-stamp",
        text: (activeMoodObj ? activeMoodObj.symbol + " " : "📝 ") + entry.charCount + " 字 · 约 " + readMins + " 分钟"
      });
      makeButton(footRight, "✏️ 编辑这篇日记", "clickable-icon helm-journal-ghost-btn", () => {
        this.viewMode = "write";
        this.paintMainCanvas();
      });
    } else {
      // 写作模式：沉浸式即时渲染（Live Preview）+ 一键切源码 + 表情贴纸 & 灵感提问抽屉
      const writerToolbar = paper.createDiv({ cls: "helm-journal-wtoolbar" });
      const tools = [
        { id: "timestamp", label: "此刻", icon: "clock", title: "插入当前时间戳 (### HH:MM)" },
        { id: "h2", label: "小节", icon: "heading-2", title: "插入二级小节 (## )" },
        { id: "bold", label: "加粗", icon: "bold", title: "加粗 (**文字**)" },
        { id: "highlight", label: "高亮", icon: "highlighter", title: "高亮标记 (==文字==)" },
        { id: "quote", label: "感悟", icon: "quote", title: "引用/感悟块 (> )" },
        { id: "bullet", label: "列表", icon: "list", title: "无序列表 (- )" },
        { id: "task", label: "待办", icon: "check-square", title: "待办事项 (- [ ] )" },
        { id: "math", label: "公式", icon: "sigma", title: "插入公式 ($...$ / $$...$$)" },
        { id: "hr", label: "分隔", icon: "minus", title: "插入分隔线 (---)" }
      ];

      let editorHandle = null;
      for (const tool of tools) {
        const btn = makeButton(
          writerToolbar,
          "",
          "clickable-icon helm-journal-wtb-btn",
          () => { if (editorHandle) editorHandle.applyFormat(tool.id); },
          tool.title
        );
        btn.onmousedown = (e) => e.preventDefault();
        if (setIcon && tool.icon !== "sigma") {
          const ico = btn.createSpan({ cls: "helm-journal-btn-ico" });
          setIcon(ico, tool.icon);
        } else if (tool.icon === "sigma") {
          btn.createSpan({ cls: "helm-journal-btn-ico", text: "∑" });
        }
        btn.createSpan({ text: tool.label });
      }

      const wtbRight = writerToolbar.createDiv({ cls: "helm-journal-wtb-right" });
      let stickerDrawer = null;
      let promptDrawer = null;

      const stickerBtn = makeButton(
        wtbRight,
        "😊 表情贴纸",
        "clickable-icon helm-journal-wtb-btn helm-journal-sticker-toggle" + (this.stickersOpen ? " is-active" : ""),
        () => {
          this.stickersOpen = !this.stickersOpen;
          if (this.stickersOpen && this.promptsOpen) {
            this.promptsOpen = false;
            if (promptDrawer) promptDrawer.style.display = "none";
            promptBtn.classList.remove("is-active");
          }
          if (stickerDrawer) stickerDrawer.style.display = this.stickersOpen ? "" : "none";
          stickerBtn.classList.toggle("is-active", this.stickersOpen);
        },
        "展开表情、日常图标与趣味颜文字印章抽屉"
      );
      stickerBtn.onmousedown = (e) => e.preventDefault();

      const promptBtn = makeButton(
        wtbRight,
        "💡 灵感提问",
        "clickable-icon helm-journal-wtb-btn helm-journal-prompt-toggle" + (this.promptsOpen ? " is-active" : ""),
        () => {
          this.promptsOpen = !this.promptsOpen;
          if (this.promptsOpen && this.stickersOpen) {
            this.stickersOpen = false;
            if (stickerDrawer) stickerDrawer.style.display = "none";
            stickerBtn.classList.remove("is-active");
          }
          if (promptDrawer) promptDrawer.style.display = this.promptsOpen ? "" : "none";
          promptBtn.classList.toggle("is-active", this.promptsOpen);
        },
        "展开或收起每日反思引导问题"
      );
      promptBtn.onmousedown = (e) => e.preventDefault();

      // 切源码 / 即时渲染开关（同实例无闪烁切换，保留光标与撤销栈）
      const sourceBtn = makeButton(
        wtbRight,
        "",
        "clickable-icon helm-journal-wtb-btn helm-journal-source-toggle",
        () => toggleSourceMode(),
        "切换 Markdown 源码 / 即时渲染模式 (Ctrl+E)"
      );
      sourceBtn.onmousedown = (e) => e.preventDefault();
      const paintSourceBtn = () => {
        sourceBtn.empty();
        sourceBtn.classList.toggle("is-active", this.sourceMode);
        if (this.sourceMode) {
          sourceBtn.createSpan({ cls: "helm-journal-src-ico", text: "✦" });
          sourceBtn.createSpan({ text: "即时渲染" });
          sourceBtn.title = "切回沉浸式即时渲染模式 (Ctrl+E)";
        } else {
          sourceBtn.createSpan({ cls: "helm-journal-src-ico", text: "</>" });
          sourceBtn.createSpan({ text: "源码" });
          sourceBtn.title = "切换到 Markdown 源码模式 (Ctrl+E)";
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

      // 表情与趣味印章抽屉
      stickerDrawer = paper.createDiv({ cls: "helm-journal-stickers" });
      stickerDrawer.style.display = this.stickersOpen ? "" : "none";
      const stickerHead = stickerDrawer.createDiv({ cls: "helm-journal-sticker-head" });
      const stickerTabs = stickerHead.createDiv({ cls: "helm-journal-sticker-tabs" });
      stickerHead.createSpan({ cls: "helm-journal-sticker-hint", text: "点击插入到正文光标处" });
      const stickerGrid = stickerDrawer.createDiv({ cls: "helm-journal-sticker-grid" });

      const paintStickerItems = () => {
        stickerTabs.empty();
        stickerGrid.empty();
        const activeGroup = DIARY_STICKER_GROUPS.find((g) => g.id === this.activeStickerGroup) || DIARY_STICKER_GROUPS[0];
        this.activeStickerGroup = activeGroup.id;
        for (const grp of DIARY_STICKER_GROUPS) {
          const tabBtn = makeButton(
            stickerTabs,
            grp.label,
            "clickable-icon helm-journal-sticker-tab" + (grp.id === activeGroup.id ? " is-active" : ""),
            () => {
              this.activeStickerGroup = grp.id;
              paintStickerItems();
            }
          );
          tabBtn.onmousedown = (e) => e.preventDefault();
        }
        stickerGrid.classList.toggle("is-stamps", Boolean(activeGroup.isStamp));
        for (const item of activeGroup.items) {
          const itemBtn = makeButton(
            stickerGrid,
            item,
            "clickable-icon helm-journal-sticker-btn" + (activeGroup.isStamp ? " is-stamp" : ""),
            () => { if (editorHandle) editorHandle.insertText(item); },
            "插入 " + item
          );
          itemBtn.onmousedown = (e) => e.preventDefault();
        }
      };
      paintStickerItems();

      promptDrawer = paper.createDiv({ cls: "helm-journal-prompts" });
      promptDrawer.style.display = this.promptsOpen ? "" : "none";
      promptDrawer.createDiv({ cls: "helm-journal-prompts-head", text: "点击问题快速插入为小节，随时开启思考：" });
      const promptGrid = promptDrawer.createDiv({ cls: "helm-journal-prompts-grid" });
      for (const q of DIARY_PROMPTS) {
        const qBtn = makeButton(promptGrid, q, "clickable-icon helm-journal-prompt-item", () => {
          if (editorHandle) editorHandle.insertPrompt(q);
        });
        qBtn.onmousedown = (e) => e.preventDefault();
      }

      const editorWrap = paper.createDiv({ cls: "helm-journal-editor-wrap" });
      editorHandle = createJournalEditor({
        parent: editorWrap,
        value: parsed.body,
        startAfterTitle: true,
        placeholderText: "记录今天的经历、念头、收获与情绪…（即时渲染，Ctrl+E 随时切换源码）",
        sourceMode: this.sourceMode,
        app: this.app,
        sourcePath: entry.path,
        scrollContainer: this._canvasEl,
        onActivity: () => this.resetLockTimer(),
        onCursorLineChange: (lineNo) => {
          if (this.tocSidebar) this.tocSidebar.setActiveLine(lineNo);
        },
        onChange: (bodyVal) => {
          this.resetLockTimer();
          const latestFull = this.contentCache.get(entry.path) ?? raw;
          const latestParsed = parseDiaryFrontmatter(latestFull);
          const eol = latestParsed.eol || "\n";
          const nextFull = latestParsed.hasFrontmatter
            ? "---" + eol + latestParsed.fmRaw + eol + "---" + eol + bodyVal
            : bodyVal;
          this.scheduleAutoSave(entry.file, nextFull, saveBadge);
          if (this._tocTimer) window.clearTimeout(this._tocTimer);
          this._tocTimer = window.setTimeout(() => {
            this._tocTimer = null;
            if (this.tocSidebar) this.tocSidebar.update(bodyVal, { friendlySyntax: friendly });
          }, 200);
        },
        onSave: () => {
          void this.flushActiveSave().then(() => {
            if (saveBadge.isConnected) saveBadge.setText(this.sourceMode ? "源码模式 · 已保存" : "即时渲染 · 已保存");
          });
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

  toggleZenMode(explicit) {
    this.zenMode = typeof explicit === "boolean" ? explicit : !this.zenMode;
    if (this._shellEl && this._shellEl.isConnected) {
      this._shellEl.classList.toggle("is-zen-mode", this.zenMode);
    }
    if (typeof this._updateZenBtn === "function") this._updateZenBtn();
    if (this.activeEditor) this.activeEditor.focus();
  }

  paintEmptyCanvas(canvas) {
    const empty = canvas.createDiv({ cls: "helm-journal-empty" });
    const targetKey = this.selectedDateKey || formatDateKey(new Date());
    const display = formatDisplayDate(targetKey);
    empty.createDiv({ cls: "helm-journal-empty-day", text: display.day || "✦" });
    empty.createEl("h2", { text: this.selectedDateKey ? display.full : "拾起今日的微光" });
    empty.createEl("p", {
      text: this.selectedDateKey
        ? "这一天还没有记录。补写一段回忆，让成长轨迹更加完整。"
        : "从右侧日历或时间轴选择一篇日记，或点击下方开始记录今天。"
    });
    const promptIndex = (new Date().getDate()) % DIARY_PROMPTS.length;
    empty.createDiv({ cls: "helm-journal-empty-prompt", text: "“" + DIARY_PROMPTS[promptIndex] + "”" });
    const btns = empty.createDiv({ cls: "helm-journal-empty-actions" });
    makeButton(
      btns,
      this.selectedDateKey ? "补写 " + targetKey + " 日记" : "开始写今天的日记",
      "mod-cta",
      () => void this.createDiaryForDate(targetKey, false)
    );
    if (this.selectedDateKey && this.entries.length) {
      makeButton(btns, "查看全部时间轴", "", () => {
        this.selectedDateKey = "";
        this.activePath = this.entries[0].path;
        this.paintMainCanvas();
        this.paintRightRail();
      });
    }
  }

  paintRightRail() {
    if (!this._railEl || !this._railEl.isConnected) return;
    const rail = this._railEl;
    const prevTimelineScroll = rail.querySelector(".helm-jtimeline-list")?.scrollTop || 0;
    rail.empty();

    const todayKey = formatDateKey(new Date());
    const byDate = this.entriesByDateMap();
    const stats = computeGrowthStats(this.entries, todayKey);
    const cal = buildCalendarMonth(this.calYear, this.calMonth, byDate, todayKey);

    // 1) 右上：月历组件
    const calBox = rail.createDiv({ cls: "helm-jcal" });
    const calHead = calBox.createDiv({ cls: "helm-jcal-head" });
    const navLeft = calHead.createDiv({ cls: "helm-jcal-nav" });
    const prevBtn = makeButton(navLeft, "‹", "clickable-icon helm-jcal-navbtn", () => {
      if (this.calMonth === 1) { this.calYear -= 1; this.calMonth = 12; }
      else this.calMonth -= 1;
      this.paintRightRail();
    }, "上个月");
    prevBtn.setAttribute("aria-label", "上个月");
    navLeft.createSpan({ cls: "helm-jcal-month", text: cal.label });
    const nextBtn = makeButton(navLeft, "›", "clickable-icon helm-jcal-navbtn", () => {
      if (this.calMonth === 12) { this.calYear += 1; this.calMonth = 1; }
      else this.calMonth += 1;
      this.paintRightRail();
    }, "下个月");
    nextBtn.setAttribute("aria-label", "下个月");

    makeButton(calHead, "今天", "clickable-icon helm-jcal-todaybtn", () => {
      const now = new Date();
      this.calYear = now.getFullYear();
      this.calMonth = now.getMonth() + 1;
      this.selectedDateKey = "";
      this.paintRightRail();
    });

    const weekdays = calBox.createDiv({ cls: "helm-jcal-weekdays" });
    for (const wd of ["一", "二", "三", "四", "五", "六", "日"]) {
      weekdays.createSpan({ text: wd });
    }

    const grid = calBox.createDiv({ cls: "helm-jcal-grid" });
    for (const cell of cal.cells) {
      const isSelected = this.selectedDateKey === cell.dateKey;
      const cellMood = cell.mood ? findDiaryMood(cell.mood) : null;
      const cellEmoji = cell.moodSymbol || (cellMood ? cellMood.symbol : "");
      const cellTitle = cell.count > 0
        ? cell.dateKey + "（" + cell.count + " 篇日记" + (cell.mood ? " · " + (cellEmoji ? cellEmoji + " " : "") + (cellMood ? cellMood.label : cell.mood) : "") + "）"
        : cell.dateKey + "（点击补写）";
      const cellEl = grid.createDiv({
        cls:
          "helm-jcal-cell" +
          (cell.isCurrentMonth ? "" : " is-outside") +
          (cell.isToday ? " is-today" : "") +
          (cell.count > 0 ? " has-entry density-" + cell.density : "") +
          (cellEmoji ? " has-mood-emoji" : "") +
          (isSelected ? " is-selected" : ""),
        attr: {
          role: "button",
          tabindex: "0",
          title: cellTitle
        }
      });
      cellEl.createSpan({ cls: "helm-jcal-num", text: String(cell.day) });
      if (cell.count > 0 && cellEmoji) {
        cellEl.createSpan({ cls: "helm-jcal-emoji", text: cellEmoji });
      } else if (cell.count > 0) {
        cellEl.createSpan({ cls: "helm-jcal-dot" });
      }
      cellEl.onclick = async () => {
        await this.flushActiveSave();
        if (this.selectedDateKey === cell.dateKey) {
          this.selectedDateKey = "";
          if (!this.activePath && this.entries.length) this.activePath = this.entries[0].path;
        } else {
          this.selectedDateKey = cell.dateKey;
          const d = parseDateKey(cell.dateKey);
          if (d && !cell.isCurrentMonth) {
            this.calYear = d.getFullYear();
            this.calMonth = d.getMonth() + 1;
          }
          const dayEntries = byDate.get(cell.dateKey) || [];
          if (dayEntries.length) {
            this.activePath = dayEntries[0].path;
          } else {
            this.activePath = "";
          }
        }
        this.paintMainCanvas();
        this.paintRightRail();
      };
    }

    // 2) 成长统计条（篇数 / 连续天数 / 累计字数）
    const statsBar = rail.createDiv({ cls: "helm-jstats" });
    const statItems = [
      { icon: "📔", value: String(stats.totalEntries), label: "累计日记" },
      { icon: stats.currentStreak >= 2 ? "🔥" : "🌱", value: stats.currentStreak + "天", label: "连续记录" },
      { icon: "✍️", value: formatCharsShort(stats.totalChars), label: "成长字数" }
    ];
    for (const s of statItems) {
      const box = statsBar.createDiv({ cls: "helm-jstat" });
      box.createDiv({ cls: "helm-jstat-val", text: s.icon + " " + s.value });
      box.createDiv({ cls: "helm-jstat-lbl", text: s.label });
    }

    // 「那年今日」记忆卡片（命中历史同月同日时自动浮现）
    if (stats.onThisDay.length) {
      const mem = rail.createDiv({ cls: "helm-jmemory" });
      mem.createSpan({ cls: "helm-jmemory-badge", text: "🕰️ 那年今日" });
      const firstMem = stats.onThisDay[0];
      const memBtn = mem.createDiv({ cls: "helm-jmemory-link", attr: { role: "button", tabindex: "0" } });
      memBtn.setText(firstMem.dateKey + " · " + firstMem.title);
      memBtn.onclick = async () => {
        await this.flushActiveSave();
        this.activePath = firstMem.path;
        this.paintMainCanvas();
        this.paintRightRail();
      };
    }

    // 3) 右下：可滚动成长时间轴
    const timeline = rail.createDiv({ cls: "helm-jtimeline" });
    const tlHead = timeline.createDiv({ cls: "helm-jtimeline-head" });
    const tlTitle = tlHead.createDiv({ cls: "helm-jtimeline-title" });
    tlTitle.createSpan({ text: "成长时间轴" });

    if (this.selectedDateKey) {
      const chip = tlHead.createDiv({ cls: "helm-jtimeline-filter", attr: { role: "button", tabindex: "0", title: "清除日期筛选" } });
      chip.setText(this.selectedDateKey + " ×");
      chip.onclick = () => {
        this.selectedDateKey = "";
        if (!this.activePath && this.entries.length) this.activePath = this.entries[0].path;
        this.paintMainCanvas();
        this.paintRightRail();
      };
    } else {
      tlHead.createSpan({ cls: "helm-jtimeline-subcount", text: "本月 " + stats.thisMonthCount + " 篇" });
    }

    const searchInput = timeline.createEl("input", {
      cls: "helm-jtimeline-search",
      attr: { type: "search", placeholder: "搜索标题、正文、心情或标签", "aria-label": "搜索日记" }
    });
    searchInput.value = this.query;

    const tlList = timeline.createDiv({ cls: "helm-jtimeline-list" });
    const paintTimelineItems = () => {
      tlList.empty();
      const q = searchInput.value.trim().toLocaleLowerCase();
      this.query = searchInput.value;

      const filtered = this.entries.filter((item) => {
        if (this.selectedDateKey && item.dateKey !== this.selectedDateKey) return false;
        const moodMeta = findDiaryMood(item.mood);
        const weatherMeta = findDiaryWeather(item.weather);
        if (this.selectedMoodFilter) {
          const filterMeta = findDiaryMood(this.selectedMoodFilter);
          const itemMoodKey = moodMeta ? moodMeta.id : item.mood;
          const filterKey = filterMeta ? filterMeta.id : this.selectedMoodFilter;
          if (itemMoodKey !== filterKey) return false;
        }
        if (!q) return true;
        const hay = [
          item.title,
          item.excerpt,
          item.mood,
          moodMeta ? moodMeta.label + " " + moodMeta.symbol : "",
          item.weather,
          weatherMeta ? weatherMeta.label + " " + weatherMeta.symbol : "",
          item.dateKey,
          item.tags.join(" ")
        ].join(" ").toLocaleLowerCase();
        return hay.includes(q);
      });

      if (!filtered.length) {
        const emptyEl = tlList.createDiv({ cls: "helm-jtimeline-empty" });
        emptyEl.setText(
          this.selectedDateKey
            ? this.selectedDateKey + " 暂无日记"
            : (q ? "没有匹配的日记记录" : "还没有日记，点击右上角「写今天」开始记录成长")
        );
        return;
      }

      const groups = groupEntriesByMonth(filtered);
      for (const group of groups) {
        const sec = tlList.createDiv({ cls: "helm-jtl-month" });
        const secHead = sec.createDiv({ cls: "helm-jtl-month-head" });
        secHead.createSpan({ text: group.label });
        secHead.createSpan({ cls: "helm-jtl-month-cnt", text: group.entries.length + " 篇" });

        const track = sec.createDiv({ cls: "helm-jtl-track" });
        for (const item of group.entries) {
          const isActive = item.path === this.activePath;
          const node = track.createDiv({
            cls: "helm-jtl-item" + (isActive ? " is-active" : ""),
            attr: { role: "button", tabindex: "0" }
          });
          this.bindTimelineActions(node, item);
          node.createSpan({ cls: "helm-jtl-dot" });
          const card = node.createDiv({ cls: "helm-jtl-card" });

          const top = card.createDiv({ cls: "helm-jtl-top" });
          top.createSpan({
            cls: "helm-jtl-date",
            text: Number(item.display.day) + "日 " + item.display.weekday + (item.timeLabel ? " · " + item.timeLabel : "")
          });
          if (item.mood || item.weather) {
            const moodMeta = findDiaryMood(item.mood);
            const weatherMeta = findDiaryWeather(item.weather);
            const badges = [];
            if (item.mood) badges.push((moodMeta ? moodMeta.symbol + " " + moodMeta.label : item.mood));
            if (item.weather) badges.push((weatherMeta ? weatherMeta.symbol + " " + weatherMeta.label : item.weather));
            top.createSpan({ cls: "helm-jtl-mood", text: badges.join(" · ") });
          }

          card.createDiv({ cls: "helm-jtl-title", text: item.title });
          if (item.excerpt) {
            card.createDiv({ cls: "helm-jtl-excerpt", text: item.excerpt });
          }

          const foot = card.createDiv({ cls: "helm-jtl-foot" });
          foot.createSpan({ text: item.charCount + " 字" });
          if (item.tags.length) {
            foot.createSpan({ cls: "helm-jtl-tags", text: item.tags.slice(0, 2).map((t) => "#" + t).join(" ") });
          }

          node.onclick = async () => {
            await this.flushActiveSave();
            this.activePath = item.path;
            const d = parseDateKey(item.dateKey);
            if (d) {
              this.calYear = d.getFullYear();
              this.calMonth = d.getMonth() + 1;
            }
            this.paintMainCanvas();
            this.paintRightRail();
          };
        }
      }

      if (this.otherFiles.length && !this.selectedDateKey && !q) {
        const attachBox = tlList.createDiv({ cls: "helm-jtl-attachments" });
        attachBox.createDiv({ cls: "helm-jtl-month-head", text: "目录内其他附件 (" + this.otherFiles.length + ")" });
        for (const f of this.otherFiles) {
          const row = attachBox.createDiv({ cls: "helm-jtl-attach-row", attr: { role: "button", tabindex: "0" } });
          row.createSpan({ text: f.name });
          row.createSpan({ cls: "helm-jtl-attach-ext", text: String(f.extension || "").toUpperCase() });
          row.onclick = () => this.openFile(f);
        }
      }
    };

    searchInput.addEventListener("input", paintTimelineItems);
    paintTimelineItems();
    if (prevTimelineScroll > 0) tlList.scrollTop = prevTimelineScroll;
  }
}

module.exports = { DEFAULT_SECURE_MODULE_NAME, FOLDER_VERIFIER_TEXT, SecureFolderView, normalizeFolderPath, pathIsInside };
