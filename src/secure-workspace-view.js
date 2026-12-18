const { FileView, Modal, Notice } = require("obsidian");
const {
  WORKSPACE_EXT,
  encryptWorkspace,
  encryptWorkspaceWithKey,
  normalizeWorkspacePath,
  toBytes,
  unlockWorkspace
} = require("./secure-workspace.js");
const { createId } = require("./id-utils.js");
const { renderMarkdownPreview } = require("./markdown-preview.js");
const { isOfficePreviewableFile, loadOfficeDocument, renderOfficeDocumentContent } = require("./document-preview.js");

const WORKSPACE_VIEW_TYPE = "helm-encrypted-workspace-view";
const TEXT_EXTENSIONS = new Set(["md", "txt", "json", "yaml", "yml", "csv", "xml", "html", "css", "js", "ts"]);

function extensionOf(path) {
  const name = String(path || "").split("/").pop();
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function displayName(value, fallback = "Helm 加密工作区示例") {
  return String(value || "").replace(/[\\/:*?"<>|]/g, "-").trim().slice(0, 72) || fallback;
}

function createDemoEntries() {
  const encoder = new TextEncoder();
  return [
    {
      path: "项目/Helm 设计记录.md",
      bytes: encoder.encode("# Helm 设计记录\n\n这是仅供验证的合成笔记。\n\n- 目录结构保存在单个加密容器内\n- 编辑内容只回写到这个容器\n- 锁定后 Obsidian 文件树只看到容器文件\n")
    },
    {
      path: "日记/示例日记.md",
      bytes: encoder.encode("# 示例日记\n\n这段内容是虚构的测试数据，不来自你的 Vault。\n\n今天验证了单容器加密工作区。\n")
    },
    {
      path: "索引.md",
      bytes: encoder.encode("# 私密工作区索引\n\n- [[项目/Helm 设计记录]]\n- [[日记/示例日记]]\n")
    }
  ];
}

var SecureWorkspaceView = class extends FileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.originalEnvelope = "";
    this.workspaceName = "";
    this.sourcePath = "";
    this.entries = [];
    this.sessionKey = null;
    this.sessionMetadata = null;
    this.selectedPath = "";
    this.editorEl = null;
    this.statusEl = null;
    this.passwordEl = null;
    this.saveTimer = null;
    this.lockTimer = null;
    this.dirty = false;
    this.editVersion = 0;
    this.savePromise = null;
    this.lockPromise = null;
  }
  getViewType() {
    return WORKSPACE_VIEW_TYPE;
  }
  getDisplayText() {
    return this.file ? "加密工作区 · " + this.file.basename : "Helm 加密工作区";
  }
  getIcon() {
    return "lock-keyhole";
  }
  async onOpen() {
    this.containerEl.addClass("helm-encrypted-workspace-view");
    if (this.file) await this.onLoadFile(this.file);
  }
  async onLoadFile(file) {
    await this.lock("已切换加密容器。");
    this.file = file;
    this.renderLocked();
  }
  async onUnloadFile() {
    await this.lock("工作区已锁定。");
    this.contentEl.empty();
  }
  async onClose() {
    await this.lock("工作区已锁定。");
    this.contentEl.empty();
  }
  renderLocked(message) {
    const { contentEl } = this;
    contentEl.empty();
    this.editorEl = null;
    this.passwordEl = null;
    this.statusEl = null;
    const panel = contentEl.createDiv({ cls: "helm-encrypted-workspace-locked" });
    panel.createDiv({ cls: "helm-encrypted-workspace-lock-icon", text: "🔒" });
    panel.createEl("h2", { text: "Helm 加密工作区" });
    panel.createEl("p", {
      text: "这个工作区以单个 ." + WORKSPACE_EXT + " 文件保存。解锁后的笔记只在 Helm 视图内存中打开，保存时重新加密回同一个文件。"
    });
    panel.createEl("code", { cls: "helm-encrypted-workspace-path", text: this.file ? this.file.path : "" });
    const password = panel.createEl("input", {
      type: "password",
      attr: { autocomplete: "current-password", placeholder: "输入工作区密码" }
    });
    password.addClass("helm-secure-password");
    this.passwordEl = password;
    const showLabel = panel.createEl("label", { cls: "helm-secure-password-visibility" });
    const show = showLabel.createEl("input", { attr: { type: "checkbox" } });
    showLabel.createSpan({ text: "显示密码" });
    show.addEventListener("change", () => { password.type = show.checked ? "text" : "password"; });
    const status = panel.createDiv({ cls: "helm-secure-status", text: message || "" });
    this.statusEl = status;
    const actions = panel.createDiv({ cls: "helm-secure-actions" });
    const unlock = actions.createEl("button", { text: "解锁并浏览", cls: "mod-cta" });
    unlock.onclick = () => void this.unlock(unlock);
    password.addEventListener("keydown", (event) => {
      if (event.key === "Enter") unlock.click();
    });
    password.focus();
  }
  async unlock(button) {
    if (!this.file || !this.passwordEl) return;
    const password = String(this.passwordEl.value || "");
    if (!password) {
      if (this.statusEl) this.statusEl.setText("请输入密码。");
      return;
    }
    if (button) button.disabled = true;
    try {
      const envelope = await this.app.vault.read(this.file);
      const unlocked = await unlockWorkspace(envelope, password);
      this.originalEnvelope = envelope;
      this.workspaceName = unlocked.name || this.file.basename;
      this.sourcePath = unlocked.sourcePath || "";
      this.entries = unlocked.entries;
      this.sessionKey = unlocked.key;
      this.sessionMetadata = unlocked.metadata;
      this.selectedPath = this.entries.length ? this.entries[0].path : "";
      this.dirty = false;
      this.editVersion = 0;
      if (this.passwordEl) this.passwordEl.value = "";
      this.plugin.trackSensitiveSession(this);
      this.renderUnlocked();
      this.resetLockTimer();
      return true;
    } catch (error) {
      if (this.statusEl) this.statusEl.setText(error && error.message ? error.message : String(error));
      return false;
    } finally {
      if (this.passwordEl) this.passwordEl.value = "";
      if (button && button.isConnected) button.disabled = false;
    }
  }
  async unlockWithPassword(password) {
    if (!this.passwordEl) return false;
    this.passwordEl.value = String(password || "");
    const button = this.contentEl.querySelector(".helm-secure-actions button.mod-cta");
    return this.unlock(button);
  }
  currentEntry() {
    return this.entries.find((entry) => entry.path === this.selectedPath) || null;
  }
  commitEditor() {
    if (!this.editorEl || !this.selectedPath) return;
    const entry = this.currentEntry();
    if (!entry) return;
    const next = new TextEncoder().encode(this.editorEl.value);
    if (entry.bytes) entry.bytes.fill(0);
    entry.bytes = next;
  }
  renderUnlocked() {
    const { contentEl } = this;
    contentEl.empty();
    this.editorEl = null;
    const shell = contentEl.createDiv({ cls: "helm-encrypted-workspace" });
    const header = shell.createDiv({ cls: "helm-encrypted-workspace-header" });
    const identity = header.createDiv({ cls: "helm-encrypted-workspace-identity" });
    const moduleName = identity.createEl("input", { cls: "helm-encrypted-workspace-name-input", attr: { type: "text", maxlength: "72", "aria-label": "模块名称" } });
    moduleName.value = this.workspaceName || "加密模块";
    moduleName.addEventListener("input", () => {
      this.workspaceName = moduleName.value;
      this.dirty = true;
      this.editVersion += 1;
      this.setStatus("模块名称有未加密保存的修改…");
      this.scheduleSave();
      this.resetLockTimer();
    });
    moduleName.addEventListener("blur", () => {
      const nextName = displayName(moduleName.value, "加密模块");
      if (nextName !== this.workspaceName) {
        this.workspaceName = nextName;
        this.dirty = true;
        this.editVersion += 1;
        this.scheduleSave();
      }
      moduleName.value = this.workspaceName;
    });
    identity.createEl("span", { text: (this.sourcePath ? "关联文件夹：" + this.sourcePath + " · " : "") + this.entries.length + " 个文件" });
    if (this.sourcePath) {
      const restore = header.createEl("button", { text: "恢复原文件夹…" });
      restore.onclick = () => new SecureWorkspaceRestoreModal(this.app, this).open();
    }
    const lock = header.createEl("button", { text: "立即锁定" });
    lock.onclick = () => void this.lock("内容已加密保存并从工作区中清除。", true);
    const body = shell.createDiv({ cls: "helm-encrypted-workspace-body" });
    const tree = body.createDiv({ cls: "helm-encrypted-workspace-tree" });
    tree.createDiv({ cls: "helm-encrypted-workspace-tree-title", text: "工作区文件" });
    if (!this.entries.length) tree.createDiv({ cls: "helm-encrypted-workspace-empty", text: "工作区为空。" });
    for (const entry of this.entries) {
      const row = tree.createEl("button", {
        cls: "helm-encrypted-workspace-tree-item" + (entry.path === this.selectedPath ? " is-active" : ""),
        attr: { title: entry.path }
      });
      row.createSpan({ cls: "helm-encrypted-workspace-tree-path", text: entry.path.replace(/\//g, "  /  ") });
      row.onclick = async () => {
        if (entry.path === this.selectedPath) return;
        if (this.saveTimer) window.clearTimeout(this.saveTimer);
        this.saveTimer = null;
        try {
          await this.saveEncrypted();
        } catch (error) {
          this.setStatus("加密保存失败，当前笔记仍保持打开。" + (error.message || String(error)));
          return;
        }
        this.commitEditor();
        this.selectedPath = entry.path;
        this.renderUnlocked();
        this.resetLockTimer();
      };
    }
    const editorArea = body.createDiv({ cls: "helm-encrypted-workspace-editor" });
    const entry = this.currentEntry();
    if (entry) {
      const isMarkdown = extensionOf(entry.path) === "md";
      const editorTitle = editorArea.createDiv({ cls: "helm-encrypted-workspace-editor-title" });
      editorTitle.createSpan({ text: entry.path });
      if (isOfficePreviewableFile(entry.path)) {
        editorTitle.createSpan({ cls: "helm-office-preview-readonly", text: "只读预览" });
        const preview = editorArea.createDiv({ cls: "helm-office-preview-embedded" });
        preview.createDiv({ cls: "helm-office-preview-status", text: "正在读取文档…" });
        void loadOfficeDocument(entry.path, entry.bytes).then((data) => {
          if (!this.sessionKey || this.selectedPath !== entry.path || !preview.isConnected) return;
          renderOfficeDocumentContent(preview, data);
          this.resetLockTimer();
        }).catch((error) => {
          if (!this.sessionKey || this.selectedPath !== entry.path || !preview.isConnected) return;
          preview.empty();
          preview.createDiv({ cls: "helm-office-preview-error", text: error && error.message ? error.message : String(error) });
        });
      } else if (TEXT_EXTENSIONS.has(extensionOf(entry.path))) {
        let text = "";
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(entry.bytes);
        } catch (error) {
          editorArea.createDiv({ cls: "helm-encrypted-workspace-binary", text: "该文件不是有效 UTF-8 文本。内容仍保存在容器中，可通过单容器解密工具恢复。" });
        }
        if (!editorArea.querySelector(".helm-encrypted-workspace-binary")) {
          const editor = editorArea.createEl("textarea", {
            cls: "helm-encrypted-workspace-textarea",
            attr: { spellcheck: isMarkdown ? "true" : "false", "aria-label": entry.path }
          });
          editor.value = text;
          if (isMarkdown) {
            const sourceToggle = editorTitle.createEl("button", { cls: "helm-encrypted-workspace-source-toggle", text: "显示源码" });
            editor.hidden = true;
            sourceToggle.setAttribute("aria-expanded", "false");
            sourceToggle.onclick = () => {
              editor.hidden = !editor.hidden;
              sourceToggle.setText(editor.hidden ? "显示源码" : "隐藏源码");
              sourceToggle.setAttribute("aria-expanded", String(!editor.hidden));
              if (!editor.hidden) editor.focus();
            };
            const preview = editorArea.createDiv({ cls: "helm-markdown-preview markdown-preview-view helm-encrypted-workspace-preview" });
            renderMarkdownPreview(preview, text);
            editor.addEventListener("input", () => renderMarkdownPreview(preview, editor.value));
          }
          this.editorEl = editor;
          editor.addEventListener("input", () => {
            this.dirty = true;
            this.editVersion += 1;
            this.setStatus("有未加密保存的修改，正在等待自动保存…");
            this.scheduleSave();
            this.resetLockTimer();
          });
          editor.addEventListener("keydown", (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              void this.saveEncrypted();
            }
          });
        }
      } else {
        editorArea.createDiv({
          cls: "helm-encrypted-workspace-binary",
          text: "此文件作为二进制数据完整保存在容器中。当前验证版提供 Markdown 和文本编辑，暂不提供附件预览。\n\n文件大小：" + entry.bytes.length + " 字节"
        });
      }
    } else {
      editorArea.createDiv({ cls: "helm-encrypted-workspace-empty", text: "没有可显示的文件。" });
    }
    const footer = shell.createDiv({ cls: "helm-encrypted-workspace-footer" });
    this.statusEl = footer.createDiv({ cls: "helm-secure-status", text: "已解锁。内容只保存在加密容器中。" });
    const actions = footer.createDiv({ cls: "helm-encrypted-workspace-actions" });
    const save = actions.createEl("button", { text: "加密保存", cls: "mod-cta" });
    save.onclick = () => void this.saveEncrypted();
    const lockAgain = actions.createEl("button", { text: "锁定" });
    lockAgain.onclick = () => void this.lock("内容已加密保存并从工作区中清除。", true);
    for (const eventName of ["keydown", "pointerdown", "mousemove"]) {
      shell.addEventListener(eventName, () => this.resetLockTimer(), { passive: true });
    }
  }
  setStatus(message) {
    if (this.statusEl && this.statusEl.isConnected) this.statusEl.setText(message);
  }
  scheduleSave() {
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveEncrypted().catch((error) => this.setStatus("自动保存失败：" + (error.message || String(error))));
    }, 900);
  }
  resetLockTimer() {
    if (this.lockTimer) window.clearTimeout(this.lockTimer);
    this.lockTimer = null;
    const minutes = Number(this.plugin.settings && this.plugin.settings.privacy && this.plugin.settings.privacy.autoLockMinutes);
    if (minutes > 0) this.lockTimer = window.setTimeout(() => void this.lock("因长时间无操作，工作区已锁定。", true), minutes * 60 * 1000);
  }
  async saveEncrypted() {
    if (!this.sessionKey || !this.file) return;
    if (this.savePromise) return this.savePromise;
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.savePromise = (async () => {
      do {
        this.commitEditor();
        if (!this.dirty) {
          this.setStatus("当前内容已加密保存。");
          return;
        }
        const version = this.editVersion;
        const snapshot = this.entries.map((entry) => ({ path: entry.path, bytes: new Uint8Array(entry.bytes) }));
        try {
          const nextEnvelope = await encryptWorkspaceWithKey(
            snapshot,
            this.sessionKey,
            this.sessionMetadata,
            globalThis.crypto,
            { metadata: { name: this.workspaceName, sourcePath: this.sourcePath } }
          );
          let updated = false;
          await this.app.vault.process(this.file, (current) => {
            if (current !== this.originalEnvelope) return current;
            updated = true;
            return nextEnvelope;
          });
          if (!updated) throw new Error("加密容器已在其他位置变化，未覆盖外部修改");
          const persisted = await this.app.vault.read(this.file);
          if (persisted !== nextEnvelope) throw new Error("密文保存核验失败，请检查容器文件");
          this.originalEnvelope = nextEnvelope;
          this.dirty = this.editVersion !== version;
          this.setStatus(this.dirty ? "正在继续保存新修改…" : "已重新加密并保存到单个容器文件。");
          this.resetLockTimer();
        } finally {
          for (const entry of snapshot) entry.bytes.fill(0);
        }
      } while (this.dirty);
    })();
    try {
      await this.savePromise;
    } finally {
      this.savePromise = null;
    }
  }
  async restoreToSourceFolder() {
    if (!this.sessionKey || !this.sourcePath || !this.file) throw new Error("请先解锁一个关联了原文件夹的 Helm 模块。");
    await this.saveEncrypted();
    const folderPath = normalizeWorkspacePath(this.sourcePath);
    const expectedPaths = new Set(this.entries.map((entry) => normalizeWorkspacePath(folderPath + "/" + normalizeWorkspacePath(entry.path))));
    const existingFiles = this.app.vault.getFiles().filter((file) => file.path === folderPath || file.path.startsWith(folderPath + "/"));
    const unrelated = existingFiles.find((file) => !expectedPaths.has(file.path));
    if (unrelated) throw new Error("原路径下已有不属于此模块的文件。请先移走它们，Helm 不会覆盖现有内容：" + unrelated.path);
    for (const entry of this.entries) {
      const targetPath = normalizeWorkspacePath(folderPath + "/" + normalizeWorkspacePath(entry.path));
      const existing = this.app.vault.getAbstractFileByPath(targetPath);
      if (existing && Array.isArray(existing.children)) throw new Error("恢复路径与现有文件夹冲突：" + targetPath);
      if (existing) {
        const currentBytes = new Uint8Array(toBytes(await this.app.vault.readBinary(existing)));
        const matches = bytesMatch(entry.bytes, currentBytes);
        currentBytes.fill(0);
        if (!matches) throw new Error("恢复路径已有不同内容，Helm 不会覆盖：" + targetPath);
      }
    }
    const folderPaths = new Set([folderPath]);
    for (const entry of this.entries) {
      const targetPath = normalizeWorkspacePath(folderPath + "/" + normalizeWorkspacePath(entry.path));
      let parent = targetPath.slice(0, targetPath.lastIndexOf("/"));
      while (parent && parent !== folderPath && parent.startsWith(folderPath + "/")) {
        folderPaths.add(parent);
        parent = parent.slice(0, parent.lastIndexOf("/"));
      }
    }
    for (const path of Array.from(folderPaths).sort((left, right) => left.length - right.length)) {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing) {
        if (!Array.isArray(existing.children)) throw new Error("恢复路径与现有文件冲突：" + path);
      } else {
        await this.app.vault.createFolder(path);
      }
    }
    let restored = 0;
    try {
      for (const entry of this.entries) {
        const targetPath = normalizeWorkspacePath(folderPath + "/" + normalizeWorkspacePath(entry.path));
        const bytes = new Uint8Array(entry.bytes);
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        if (existing) {
          restored += 1;
          bytes.fill(0);
          continue;
        }
        const file = await this.app.vault.createBinary(targetPath, bytes.buffer);
        const written = new Uint8Array(toBytes(await this.app.vault.readBinary(file)));
        const valid = bytesMatch(bytes, written);
        bytes.fill(0);
        written.fill(0);
        if (!valid) throw new Error("恢复内容核验失败：" + targetPath);
        restored += 1;
      }
    } catch (error) {
      throw new Error("已恢复 " + restored + "/" + this.entries.length + " 个文件。原加密容器仍保留，可解锁后重试。 " + (error.message || String(error)));
    }
    await this.lock("已恢复明文文件夹，原加密容器仍保留。", true);
    return folderPath;
  }
  async lock(message, saveChanges = true) {
    if (this.lockPromise) return this.lockPromise;
    if (!this.sessionKey) {
      if (message && this.contentEl && this.contentEl.isConnected) this.setStatus(message);
      return;
    }
    const lockPromise = (async () => {
      if (this.saveTimer) window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      if (this.lockTimer) window.clearTimeout(this.lockTimer);
      this.lockTimer = null;
      this.commitEditor();
      this.editorEl = null;
      let saveError = null;
      if (saveChanges && this.dirty) {
        try {
          await this.saveEncrypted();
        } catch (error) {
          saveError = error;
        }
      }
      if (saveError) {
        this.setStatus("加密保存失败，工作区仍保持解锁，修改已保留。请检查磁盘空间或容器冲突后重试。 " + (saveError.message || String(saveError)));
        return;
      }
      for (const entry of this.entries) if (entry.bytes) entry.bytes.fill(0);
      this.entries = [];
      this.sessionKey = null;
      this.sessionMetadata = null;
      this.selectedPath = "";
      this.sourcePath = "";
      this.workspaceName = "";
      this.dirty = false;
      this.plugin.untrackSensitiveSession(this);
      this.renderLocked(message || "工作区已锁定。");
    })();
    this.lockPromise = lockPromise;
    try {
      await lockPromise;
    } finally {
      if (this.lockPromise === lockPromise) this.lockPromise = null;
    }
  }
};

function secureWorkspaceFolders(app) {
  return app.vault.getAllLoadedFiles()
    .filter((node) => node && Array.isArray(node.children) && node.path)
    .map((node) => node.path)
    .sort((left, right) => left.localeCompare(right));
}

function formatByteSize(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function bytesMatch(left, right) {
  const a = toBytes(left);
  const b = toBytes(right);
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

var SecureWorkspaceFolderModal = class extends Modal {
  constructor(app, plugin, preferredFolder = null) {
    super(app);
    this.plugin = plugin;
    this.preferredFolder = preferredFolder && preferredFolder.path || "";
    this.busy = false;
    this.passwordEl = null;
    this.confirmEl = null;
    this.statusEl = null;
    this.submitButton = null;
    this.folderEl = null;
    this.nameEl = null;
    this.confirmActionEl = null;
  }
  onOpen() {
    this.modalEl.addClass("helm-secure-workspace-folder-modal");
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("将文件夹整体加密为 Helm 模块");
    contentEl.createEl("p", {
      text: "Helm 会把选中文件夹中的所有文件打包为一个随机命名的 ." + WORKSPACE_EXT + " 密文容器。解锁后在 Helm 视图中查看和编辑。容器写入并完整解密核验后，原文件和空子文件夹会被永久删除。"
    });
    contentEl.createEl("p", {
      cls: "helm-secure-workspace-history-note",
      text: "如果原文件已经同步到其他设备或备份，旧副本、历史快照和备份中可能仍保留明文。容器采用编码保存文件字节，大小会高于原文件总量。"
    });
    const folders = secureWorkspaceFolders(this.app);
    const folderLabel = contentEl.createEl("label", { cls: "helm-secure-workspace-field-label", text: "要加密的文件夹" });
    this.folderEl = folderLabel.createEl("select", { cls: "helm-secure-workspace-select" });
    folders.forEach((path) => this.folderEl.createEl("option", { text: path, attr: { value: path } }));
    if (folders.includes(this.preferredFolder)) this.folderEl.value = this.preferredFolder;
    if (!folders.length) {
      this.folderEl.createEl("option", { text: "没有可用文件夹", attr: { value: "" } });
      this.folderEl.disabled = true;
    }
    const count = contentEl.createDiv({ cls: "helm-secure-workspace-file-count" });
    const updateCount = () => {
      const files = this.filesInFolder(this.folderEl.value);
      const totalBytes = files.reduce((sum, file) => sum + Number(file.stat && file.stat.size || 0), 0);
      const estimatedBytes = Math.ceil(totalBytes * 16 / 9 + files.length * 180 + 1024);
      count.setText(files.length + " 个文件 · 原始 " + formatByteSize(totalBytes) + " · 容器估算 " + formatByteSize(estimatedBytes));
      if (!this.nameEl.dataset.edited) this.nameEl.value = this.folderEl.value.split("/").pop() || "加密模块";
    };
    this.folderEl.addEventListener("change", updateCount);
    const nameLabel = contentEl.createEl("label", { cls: "helm-secure-workspace-field-label", text: "模块显示名称" });
    this.nameEl = nameLabel.createEl("input", { cls: "helm-secure-password", attr: { type: "text", autocomplete: "off", maxlength: "72" } });
    this.nameEl.addEventListener("input", () => { this.nameEl.dataset.edited = "true"; });
    updateCount();
    const passwordLabel = contentEl.createEl("label", { cls: "helm-secure-workspace-field-label", text: "加密密码" });
    const password = passwordLabel.createEl("input", { cls: "helm-secure-password", attr: { type: "password", placeholder: "设置至少 8 个字符的密码", autocomplete: "new-password" } });
    this.passwordEl = password;
    const confirmLabel = contentEl.createEl("label", { cls: "helm-secure-workspace-field-label", text: "再次输入密码" });
    const confirm = confirmLabel.createEl("input", { cls: "helm-secure-password", attr: { type: "password", placeholder: "确认加密密码", autocomplete: "new-password" } });
    this.confirmEl = confirm;
    const showLabel = contentEl.createEl("label", { cls: "helm-secure-password-visibility" });
    const show = showLabel.createEl("input", { attr: { type: "checkbox" } });
    showLabel.createSpan({ text: "显示密码" });
    show.addEventListener("change", () => {
      const type = show.checked ? "text" : "password";
      password.type = type;
      confirm.type = type;
    });
    this.confirmActionEl = contentEl.createEl("label", { cls: "helm-secure-workspace-confirm-delete" });
    const confirmed = this.confirmActionEl.createEl("input", { attr: { type: "checkbox" } });
    this.confirmActionEl.createSpan({ text: "我确认保留加密容器，并永久移除原文件" });
    this.statusEl = contentEl.createDiv({ cls: "helm-secure-status" });
    const actions = contentEl.createDiv({ cls: "helm-secure-actions" });
    actions.createEl("button", { text: "取消" }).onclick = () => this.close();
    this.submitButton = actions.createEl("button", { text: "加密并替换原文件夹", cls: "mod-warning" });
    this.submitButton.disabled = true;
    confirmed.addEventListener("change", () => { this.submitButton.disabled = !confirmed.checked || !folders.length || this.busy; });
    this.submitButton.onclick = () => void this.create();
    password.addEventListener("keydown", (event) => { if (event.key === "Enter") confirm.focus(); });
    confirm.addEventListener("keydown", (event) => { if (event.key === "Enter") this.submitButton.click(); });
    password.focus();
  }
  filesInFolder(path) {
    const prefix = String(path || "").replace(/\/+$/g, "") + "/";
    return this.app.vault.getFiles().filter((file) => file.path.startsWith(prefix));
  }
  openSourceFiles(paths) {
    const open = new Set();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const path = leaf && leaf.view && leaf.view.file && leaf.view.file.path;
      if (path && paths.has(path)) open.add(path);
    });
    return Array.from(open);
  }
  async create() {
    if (this.busy) return;
    const sourcePath = String(this.folderEl && this.folderEl.value || "");
    const sourceFolder = this.app.vault.getAbstractFileByPath(sourcePath);
    const password = String(this.passwordEl && this.passwordEl.value || "");
    const confirmation = String(this.confirmEl && this.confirmEl.value || "");
    if (!sourceFolder || !Array.isArray(sourceFolder.children)) {
      this.statusEl.setText("找不到所选文件夹，请重新打开此窗口。");
      return;
    }
    if (password.length < 8) {
      this.statusEl.setText("请设置至少 8 个字符的密码。");
      return;
    }
    if (password !== confirmation) {
      this.statusEl.setText("两次输入的密码不一致。");
      return;
    }
    if (!this.confirmActionEl.querySelector("input").checked) {
      this.statusEl.setText("请先确认原文件将在核验成功后永久删除。");
      return;
    }
    const files = this.filesInFolder(sourcePath);
    if (!files.length) {
      this.statusEl.setText("所选文件夹没有文件，无法创建工作区。");
      return;
    }
    const sourcePaths = new Set(files.map((file) => file.path));
    const openBeforeCopy = this.openSourceFiles(sourcePaths);
    if (openBeforeCopy.length) {
      this.statusEl.setText("请先关闭这些文件，再开始加密。\n" + openBeforeCopy.join("\n"));
      return;
    }
    this.busy = true;
    this.submitButton.disabled = true;
    this.passwordEl.value = "";
    this.confirmEl.value = "";
    const entries = [];
    let workspaceFile = null;
    let deletionStarted = false;
    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        this.statusEl.setText("正在读取文件 " + (index + 1) + "/" + files.length + "…");
        const bytes = new Uint8Array(toBytes(await this.app.vault.readBinary(file)));
        if (bytes.length !== file.stat.size) throw new Error("读取时文件大小发生变化，原文件未删除：" + file.path);
        entries.push({ path: file.path.slice(sourcePath.length + 1), bytes });
      }
      const openBeforeEncrypt = this.openSourceFiles(sourcePaths);
      if (openBeforeEncrypt.length) throw new Error("加密期间有源文件被打开，请关闭后重试：" + openBeforeEncrypt.join("、"));
      const name = displayName(this.nameEl.value, "加密模块");
      this.statusEl.setText("正在打包并加密 " + files.length + " 个文件…");
      const envelope = await encryptWorkspace(entries, password, { metadata: { name, sourcePath } });
      let path = "helm-" + createId("workspace").slice("workspace-".length) + "." + WORKSPACE_EXT;
      while (this.app.vault.getAbstractFileByPath(path)) path = "helm-" + createId("workspace").slice("workspace-".length) + "." + WORKSPACE_EXT;
      this.statusEl.setText("正在写入并解密核验单个密文容器…");
      workspaceFile = await this.app.vault.create(path, envelope);
      const persisted = await this.app.vault.read(workspaceFile);
      if (persisted !== envelope) throw new Error("容器写入核验失败，原文件仍保留。");
      const verified = await unlockWorkspace(persisted, password);
      try {
        if (verified.name !== name || verified.sourcePath !== sourcePath || verified.entries.length !== entries.length) {
          throw new Error("容器结构核验失败，原文件仍保留。");
        }
        const expected = new Map(entries.map((entry) => [entry.path, entry.bytes]));
        for (const entry of verified.entries) {
          if (!expected.has(entry.path) || !bytesMatch(expected.get(entry.path), entry.bytes)) {
            throw new Error("容器内容核验失败，原文件仍保留：" + entry.path);
          }
          expected.delete(entry.path);
        }
        if (expected.size) throw new Error("容器缺少文件，原文件仍保留。");
      } finally {
        for (const entry of verified.entries) entry.bytes.fill(0);
        if (verified.metadata && verified.metadata.salt) verified.metadata.salt.fill(0);
      }
      const currentFiles = this.filesInFolder(sourcePath);
      if (currentFiles.length !== files.length || currentFiles.some((file) => !sourcePaths.has(file.path))) {
        throw new Error("加密期间文件夹内容有变化。完整密文已保留在 " + workspaceFile.path + "，原文件夹未删除。");
      }
      for (let index = 0; index < files.length; index += 1) {
        const original = files[index];
        const current = this.app.vault.getAbstractFileByPath(original.path);
        if (!current || !current.stat || current.stat.size !== original.stat.size) {
          throw new Error("原文件发生变化。完整密文已保留在 " + workspaceFile.path + "，尚未删除：" + original.path);
        }
        const currentBytes = new Uint8Array(toBytes(await this.app.vault.readBinary(current)));
        const unchanged = bytesMatch(entries[index].bytes, currentBytes);
        currentBytes.fill(0);
        if (!unchanged) throw new Error("原文件内容发生变化。完整密文已保留在 " + workspaceFile.path + "，尚未删除：" + original.path);
      }
      const openBeforeDelete = this.openSourceFiles(sourcePaths);
      if (openBeforeDelete.length) throw new Error("请先关闭加密期间打开的文件。完整密文已保留在 " + workspaceFile.path + "，原文件未删除。");
      deletionStarted = true;
      for (let index = 0; index < files.length; index += 1) {
        const original = files[index];
        const current = this.app.vault.getAbstractFileByPath(original.path);
        if (!current) continue;
        const currentBytes = new Uint8Array(toBytes(await this.app.vault.readBinary(current)));
        const unchanged = bytesMatch(entries[index].bytes, currentBytes);
        currentBytes.fill(0);
        if (!unchanged) throw new Error("加密容器已核验，但文件在替换时发生变化。剩余原文件仍保留：" + original.path + "。完整容器：" + workspaceFile.path);
        await this.app.vault.delete(current, true);
      }
      const remainingFiles = this.filesInFolder(sourcePath);
      if (remainingFiles.length) {
        throw new Error("加密容器已核验，但文件夹中仍有文件没有删除。请检查 " + remainingFiles.map((file) => file.path).join("、") + "。完整容器：" + workspaceFile.path);
      }
      const folderNodes = this.app.vault.getAllLoadedFiles()
        .filter((node) => node && Array.isArray(node.children) && (node.path === sourcePath || node.path.startsWith(sourcePath + "/")))
        .sort((left, right) => right.path.length - left.path.length);
      for (const node of folderNodes) {
        const current = this.app.vault.getAbstractFileByPath(node.path);
        if (current && Array.isArray(current.children) && current.children.length === 0) await this.app.vault.delete(current, true);
      }
      this.statusEl.setText("加密完成，原文件已移除。正在打开 Helm 模块…");
      try {
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(workspaceFile);
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
        if (leaf.view && typeof leaf.view.unlockWithPassword === "function") await leaf.view.unlockWithPassword(password);
      } catch (openError) {
        new Notice("文件夹已加密并替换。请打开 " + workspaceFile.path + " 并输入密码。");
      }
      new Notice("文件夹已整体加密为单个 Helm 容器。");
      this.close();
    } catch (error) {
      const detail = error && error.message ? error.message : String(error);
      if (deletionStarted && workspaceFile) {
        this.statusEl.setText("加密容器已通过核验，但删除源文件未能全部完成。请查看容器 " + workspaceFile.path + "，并检查仍存在的明文文件。 " + detail);
      } else {
        this.statusEl.setText(workspaceFile ? detail + " 加密容器已保留在 " + workspaceFile.path + "，原文件仍保留。" : detail);
      }
      this.busy = false;
      if (this.submitButton && this.submitButton.isConnected) {
        this.submitButton.disabled = !this.confirmActionEl.querySelector("input").checked;
      }
    } finally {
      if (this.passwordEl) this.passwordEl.value = "";
      if (this.confirmEl) this.confirmEl.value = "";
      for (const entry of entries) if (entry.bytes) entry.bytes.fill(0);
    }
  }
  onClose() {
    if (this.passwordEl) this.passwordEl.value = "";
    if (this.confirmEl) this.confirmEl.value = "";
    this.contentEl.empty();
  }
};

var SecureWorkspaceRestoreModal = class extends Modal {
  constructor(app, workspaceView) {
    super(app);
    this.workspaceView = workspaceView;
    this.busy = false;
  }
  onOpen() {
    this.modalEl.addClass("helm-secure-workspace-folder-modal");
    this.titleEl.setText("恢复原文件夹");
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: "Helm 会把当前解锁模块中的 " + this.workspaceView.entries.length + " 个文件恢复到原路径。恢复后这些文件会以明文出现在 Vault 中，加密容器仍会保留。" });
    this.contentEl.createEl("code", { cls: "helm-encrypted-workspace-path", text: this.workspaceView.sourcePath });
    const confirmation = this.contentEl.createEl("label", { cls: "helm-secure-workspace-confirm-delete" });
    const check = confirmation.createEl("input", { attr: { type: "checkbox" } });
    confirmation.createSpan({ text: "我确认在 Vault 中恢复明文文件" });
    const status = this.contentEl.createDiv({ cls: "helm-secure-status" });
    const actions = this.contentEl.createDiv({ cls: "helm-secure-actions" });
    actions.createEl("button", { text: "取消" }).onclick = () => this.close();
    const restore = actions.createEl("button", { text: "恢复文件夹", cls: "mod-warning" });
    restore.disabled = true;
    check.addEventListener("change", () => { restore.disabled = !check.checked || this.busy; });
    restore.onclick = async () => {
      if (this.busy || !check.checked) return;
      this.busy = true;
      restore.disabled = true;
      status.setText("正在恢复并核验文件…");
      try {
        const path = await this.workspaceView.restoreToSourceFolder();
        new Notice("文件夹已恢复到 " + path + "。加密容器仍保留。");
        this.close();
      } catch (error) {
        status.setText(error && error.message ? error.message : String(error));
        this.busy = false;
        restore.disabled = !check.checked;
      }
    };
  }
  onClose() { this.contentEl.empty(); }
};

var SecureWorkspaceDemoModal = class extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.passwordEl = null;
    this.confirmEl = null;
    this.statusEl = null;
    this.submitButton = null;
    this.busy = false;
  }
  onOpen() {
    this.modalEl.addClass("helm-secure-workspace-demo-modal");
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("创建合成笔记演示工作区");
    contentEl.createEl("p", {
      text: "Helm 会把三篇虚构 Markdown 笔记加密成 Vault 根目录下的一个 ." + WORKSPACE_EXT + " 容器文件。不会读取、移动或加密你现有的笔记。"
    });
    const name = contentEl.createEl("input", {
      type: "text",
      attr: { placeholder: "工作区名称", autocomplete: "off" }
    });
    name.value = "Helm 加密工作区示例";
    name.addClass("helm-secure-password");
    const password = contentEl.createEl("input", {
      type: "password",
      attr: { placeholder: "设置工作区密码", autocomplete: "new-password" }
    });
    password.addClass("helm-secure-password");
    this.passwordEl = password;
    const confirm = contentEl.createEl("input", {
      type: "password",
      attr: { placeholder: "再次输入密码", autocomplete: "new-password" }
    });
    confirm.addClass("helm-secure-password");
    this.confirmEl = confirm;
    const showLabel = contentEl.createEl("label", { cls: "helm-secure-password-visibility" });
    const show = showLabel.createEl("input", { attr: { type: "checkbox" } });
    showLabel.createSpan({ text: "显示密码" });
    show.addEventListener("change", () => {
      const type = show.checked ? "text" : "password";
      password.type = type;
      confirm.type = type;
    });
    this.statusEl = contentEl.createDiv({ cls: "helm-secure-status" });
    const actions = contentEl.createDiv({ cls: "helm-secure-actions" });
    actions.createEl("button", { text: "取消" }).onclick = () => this.close();
    this.submitButton = actions.createEl("button", { text: "创建并打开", cls: "mod-cta" });
    this.submitButton.onclick = () => void this.create(name.value);
    password.addEventListener("keydown", (event) => {
      if (event.key === "Enter") confirm.focus();
    });
    confirm.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this.submitButton.click();
    });
    password.focus();
  }
  async create(rawName) {
    if (this.busy) return;
    const password = String(this.passwordEl && this.passwordEl.value || "");
    const confirmation = String(this.confirmEl && this.confirmEl.value || "");
    if (!password) {
      this.statusEl.setText("请输入密码。");
      return;
    }
    if (password !== confirmation) {
      this.statusEl.setText("两次输入的密码不一致。");
      return;
    }
    this.busy = true;
    this.submitButton.disabled = true;
    if (this.passwordEl) this.passwordEl.value = "";
    if (this.confirmEl) this.confirmEl.value = "";
    const workspaceName = displayName(rawName);
    const entries = createDemoEntries();
    try {
      this.statusEl.setText("正在加密合成笔记并创建单个容器…");
      const envelope = await encryptWorkspace(entries, password, { metadata: { name: workspaceName } });
      const base = workspaceName.replace(/[. ]+$/g, "") || "Helm 加密工作区示例";
      let path = base + "." + WORKSPACE_EXT;
      let suffix = 2;
      while (this.app.vault.getAbstractFileByPath(path)) {
        path = base + " (" + suffix + ")." + WORKSPACE_EXT;
        suffix += 1;
      }
      const file = await this.app.vault.create(path, envelope);
      const persisted = await this.app.vault.read(file);
      if (persisted !== envelope) throw new Error("容器写入核验失败");
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.openFile(file);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      new Notice("演示工作区已创建为单个加密容器。");
      this.close();
    } catch (error) {
      this.statusEl.setText(error && error.message ? error.message : String(error));
      this.busy = false;
      if (this.submitButton && this.submitButton.isConnected) this.submitButton.disabled = false;
    } finally {
      if (this.passwordEl) this.passwordEl.value = "";
      if (this.confirmEl) this.confirmEl.value = "";
      for (const entry of entries) toBytes(entry.bytes).fill(0);
    }
  }
  onClose() {
    if (this.passwordEl) this.passwordEl.value = "";
    if (this.confirmEl) this.confirmEl.value = "";
    this.contentEl.empty();
  }
};

module.exports = { SecureWorkspaceDemoModal, SecureWorkspaceFolderModal, SecureWorkspaceRestoreModal, SecureWorkspaceView, WORKSPACE_EXT, WORKSPACE_VIEW_TYPE };

