const { DeskProjects } = require("./helm-desk-projects.js");
const { setHtml, stripAsciiControl } = require("./dom-utils.js");
const { LayoutEditor } = require("./helm-layout-editor.js");
const {
  THEMES,
  ROPES,
  localDay,
  visibleNote,
  eligiblePath,
  excluded,
  addEvent
} = require("./helm-desk-model.js");
const {
  btn,
  mini,
  square,
  icon,
  field,
  row,
  span,
  small,
  escape,
  taskButton,
  taskPager,
  taskWindow,
  waitAdd,
  itemLabel,
  empty
} = require("./helm-desk-ui.js");
const {
  UNDATED,
  todoList,
  setTaskHidden,
  makeTaskRef,
  resolveTaskRef,
  todoToggleLine,
  scanProjectTasks,
  writeProjectTask
} = require("./helm-tasks.js");
const { stripEncryptedBlocks } = require("./privacy-boundary.js");
const { HELM_MARKDOWN_STYLES } = require("./helm-themes.js");
const { openReport, openHistory, showReports, setupReports, updateReports } = require("./helm-trend-ui.js");
const { showLow, refreshLow } = require("./helm-low-ui.js");
const { folderKey, folderNode, folderOptions, suggestedFolder } = require("./helm-vault-tree.js");
const { DOMAINS } = require("./helm-folder-bindings.js");

const templates = [
  ["晨间启动", "日常", "## 今天最重要的一件事\n\n- [ ] \n\n## 等待反馈\n\n## 今日状态\n"],
  ["文献精读", "科研", "## 研究问题\n\n## 核心证据\n\n## 局限与启发\n"],
  ["实验记录", "科研", "## 实验目标\n\n## 条件与步骤\n\n## 结果\n\n## 下一步\n"],
  ["会议纪要", "工作", "## 讨论要点\n\n## 决定\n\n## 后续行动\n\n- [ ] "]
];
const themeIds = ["warm", "gallery", "retro", "green"];
const failed = (message) => Object.assign(new Error(message), { deskMessage: message });
const stale = () => failed("来源已变更、受保护或存在重名，请重新选择。");

function folderField(view, domain) {
  const options = folderOptions(view);
  const selected = suggestedFolder(options, domain);
  const prompt = selected === undefined ? '<option value="" selected disabled>请选择保存位置</option>' : "";
  const choices = options.map(({ path, label }) =>
    `<option value="${escape(folderKey(path))}"${selected === path ? " selected" : ""}>${escape(label)}</option>`
  );
  return '<label class="field">保存位置<select name="folder" required>' + prompt + choices.join("") + "</select></label>";
}

function safeName(text) {
  return (
    stripAsciiControl(String(text), { replaceWith: " " })
      .replace(/[\\/:*?"<>|#^[\]]/g, " ")
      .trim()
      .replace(/^\.+|\.+$/g, "")
      .slice(0, 90)
      .trim() || "未命名笔记"
  );
}
function createMenu(items) {
  return (
    '<div class="creation">' +
    items.map(([action, symbol, name, key]) => btn(action, icon(symbol) + escape(name), key)).join("") +
    "</div>"
  );
}

class DeskDialogs extends DeskProjects {
  form(title, fields, save, label = "保存") {
    const el = this.modal(
      title,
      `<form>${fields}<div class="formEnd">${mini("close", "取消", "", "mutedBtn")}<button class="solid" type="submit">${escape(label)}</button></div></form>`
    );
    const form = el.querySelector("form");
    form.onsubmit = (e) => {
      e.preventDefault();
      if (this.pendingForm) return;
      const values = Object.fromEntries(new this.win.FormData(form));
      for (const key of Object.keys(values)) if (key !== "folder" && key !== "body") values[key] = values[key].trim();
      if ([...form.querySelectorAll("[required]")].some((x) => !x.value.trim())) return this.toast("请填写必填内容");
      this.pendingForm = true;
      const submit = form.querySelector("button[type=submit]");
      submit.disabled = true;
      void this.run(async () => {
        try {
          const result = await save(values);
          if (result !== false && form.isConnected) this.close();
        } finally {
          this.pendingForm = false;
          submit.disabled = false;
        }
      });
    };
    form.querySelector("input,textarea,select")?.focus();
    return el;
  }
  openNote(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!visibleNote(this.plugin, file)) throw stale();
    this.close();
    this.view.openFile(file);
  }
  notesList() {
    return this.view
      .vaultFiles()
      .filter((file) => visibleNote(this.plugin, file))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);
  }
  pickNote(title, onPick, pool = this.notesList()) {
    const el = this.modal(
      title,
      '<input id="findNote" type="search" placeholder="标题或路径" autocomplete="off"><div class="hits"></div>',
      true
    );
    const input = el.querySelector("input"),
      hits = el.querySelector(".hits");
    const show = () => {
      const q = input.value.trim().toLowerCase();
      const files = pool.filter((f) => f.path.toLowerCase().includes(q) && visibleNote(this.plugin, f)).slice(0, 100);
      setHtml(
        hits,
        files
          .map(
            (f, i) =>
              `<button type="button" class="noteRow" data-note="${i}">${icon("file")}<div>${span(f.basename)}${small(f.path)}</div></button>`
          )
          .join("") || empty("没有匹配的笔记")
      );
      hits.onclick = (e) => {
        const button = e.target.closest("[data-note]");
        if (!button || button.disabled) return;
        const f = files[+button.dataset.note];
        button.disabled = true;
        void this.run(async () => {
          if (!eligiblePath(this.plugin, f.path)) throw stale();
          await onPick(f);
          if (el.isConnected) this.close();
        }).finally(() => (button.disabled = false));
      };
    };
    input.oninput = show;
    el.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter" && e.target === input) {
        e.preventDefault();
        hits.querySelector("button")?.click();
      }
      if (["ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        const options = [input, ...hits.querySelectorAll("button")];
        options[
          (options.indexOf(e.target) + (e.key === "ArrowUp" ? -1 : 1) + options.length) % options.length
        ].focus();
      }
    };
    show();
    input.focus();
  }
  search() {
    if (this.view.openWorkspaceSearch) {
      this.hidePanels();
      return this.view.openWorkspaceSearch();
    }
    this.pickNote("搜索笔记", (f) => this.openNote(f.path));
  }
  async createNote(name, body, domain, open = true) {
    const { vault } = this.app;
    const folder = domain?.startsWith("dir:") ? domain.slice(4) : suggestedFolder(folderOptions(this.view), domain);
    if (!folderNode(this.view, folder)) throw failed("保存位置已移动或不可用，请重新选择文件夹。");
    const root = (folder ? folder + "/" : "") + safeName(name);
    let path = root + ".md";
    for (let n = 2; vault.getAbstractFileByPath(path); n++) path = root + " " + n + ".md";
    if (excluded(this.plugin, path)) throw failed("该路径受保护，请重新选择保存位置。");
    const file = await vault.create(path, body);
    if (open && this.active) {
      this.close();
      this.view.openEmbeddedNote(file, { viewMode: "write" });
    }
    return file;
  }
  currentDestination() {
    const mod = this.view.moduleById?.(this.view.active);
    if (mod) return folderKey(this.view.moduleTargetFolder(mod));
    return this.draft?.mode?.startsWith("dir:") ? this.draft.mode : "收集箱";
  }
  async noteForm(title = "", body = "", domain = this.currentDestination(), onSaved) {
    if (this.plugin.ensureModuleFolder && Object.hasOwn(DOMAINS, domain)) {
      const folder = await this.plugin.ensureModuleFolder(DOMAINS[domain]);
      if (!folder || !this.active) return;
      domain = folderKey(folder);
    }
    this.form(
      "新建 Markdown 笔记",
      field("title", "标题", title) +
        folderField(this.view, domain) +
        field("body", "正文", body, "textarea", ""),
      async (v) => {
        const file = await this.createNote(v.title, v.body, v.folder);
        onSaved?.(file);
      },
      "保存并打开"
    );
  }
  async importNotes(files, folder = "收集箱") {
    let saved = 0;
    for (const file of files) {
      if (!/\.(md|markdown|txt)$/i.test(file.name)) continue;
      try {
        await this.createNote(file.name.replace(/\.[^.]+$/, ""), await file.text(), folder, false);
        saved++;
      } catch (_) {
        /* Report a partial batch without exposing local paths. */
      }
    }
    this.close();
    this.refresh();
    this.toast(
      "已导入 " + saved + " 篇笔记" + (files.length > saved ? "，跳过 " + (files.length - saved) + " 项" : "")
    );
  }
  async saveIdea(text) {
    if (this.plugin.ensureModuleFolder && !await this.plugin.ensureModuleFolder("cards")) return false;
    if (!this.notes || !(await this.notes.appendCard(text, { silent: true })))
      throw failed("卡片未保存，请检查卡片库后重试。");
    this.choice = null;
    this.refresh();
  }
  async ensureIdea(key) {
    const c = this.ideas.find((x) => x.key === key);
    if (!c || !visibleNote(this.plugin, c.file)) throw stale();
    const text = await this.app.vault.read(c.file);
    const hits = this.view
      .parseCards(stripEncryptedBlocks(text), c.file)
      .filter((x) => x.date === c.date && x.time === c.time && x.id === c.id && x.text === c.text);
    if (hits.length !== 1 || !visibleNote(this.plugin, c.file)) throw stale();
    return c;
  }
  async addTask(text) {
    if (!(await this.view.addTodoItem(text))) return false;
    this.taskOffset = 0;
    await this.commit((s) => addEvent(s, "添加了一项待办", "工作"));
    return true;
  }
  turnTasks(delta) {
    const { page, pages, limit } = taskWindow(this);
    const next = page + delta;
    if (next < 0 || next >= pages) return;
    this.taskOffset = next * limit;
    this.board();
    const pager = this.cards.get(1)?.querySelector(".taskPager");
    const action = delta > 0 ? "taskNext" : "taskPrev";
    const button = pager?.querySelector('[data-action="' + action + '"]:enabled') || pager?.querySelector("button:enabled");
    button?.focus({ preventScroll: true });
  }
  tasksPanel(mode = "", page = 0) {
    const waiting = this.data.waiting.filter((w) => !w.closed);
    const hidden = mode === "hidden";
    const feedback = mode === "waiting";
    const items = feedback ? waiting : hidden ? this.hiddenTasks :
      this.tasks.slice().sort((a, b) => Number(a.done) - Number(b.done));
    const narrow = this.host.clientWidth <= 600;
    const room = this.host.clientHeight * .86 - (narrow ? 266 : 238);
    const limit = Math.max(1, Math.min(12, Math.floor(room / 52)));
    const pages = Math.max(1, Math.ceil(items.length / limit));
    page = Math.max(0, Math.min(page, pages - 1));
    // Keep this exact selection until the user acts; a note may be reordered
    // or rebound by another pane behind the open dialog.
    this.taskSnapshot = { path: this.doc.path, items, mode, page };
    const tab = (key, title, count) => mini("tasks", title + " " + count, key, key === mode ? "solid" : "mini");
    const waitTab = tab("waiting", "等待反馈", waiting.length);
    const tabs = tab("", "待办", this.tasks.length) + tab("hidden", "已隐藏", this.hiddenTasks.length) +
      (feedback ? '<div class="waitActions">' + waitTab + waitAdd("mini waitAdd") + "</div>" : waitTab);
    const actions = feedback ? "" : hidden ?
      (items.length ? mini("restoreTasks", "全部恢复") : "") :
      mini("choose", "选择重点") + mini("addTask", "＋ 待办") + mini("schedule", "今日排期") +
      mini("todoDoc", "待办笔记") + (items.some((item) => item.done) ? mini("hideDone", "隐藏已完成") : "");
    const start = page * limit;
    const tool = (action, symbol, label, index) =>
      btn(action, icon(symbol) + span(label), index, "mini taskTool", label);
    const rows = items.slice(start, start + limit).map((item, offset) => {
      if (feedback) return row(item.text, item.due + " 跟进", mini("wait", "处理", item.id));
      const index = start + offset;
      const date = item.day === UNDATED ? "无日期" : item.day;
      if (hidden) return row(itemLabel(item), date + (item.done ? " · 已完成" : ""), mini("restoreTask", "恢复", index));
      return '<div class="taskRow"><div class="taskInfo">' + taskButton(item, index) + small(date) + "</div>" +
        (item.done ? "" : tool("pick", "focus", "重点", index) + tool("track", "hour", "跟进", index)) +
        tool("hideTask", "eyeOff", "隐藏", index) + "</div>";
    }).join("");
    const none = feedback ? "暂无等待事项" : hidden ? "暂无隐藏的待办" :
      this.hiddenTasks.length ? "全部待办已隐藏，可在「已隐藏」中恢复。" : "暂无待办";
    this.modal("待办与反馈",
      '<div class="taskManager"><div class="options">' + tabs + "</div>" +
      (actions ? '<div class="options">' + actions + "</div>" : "") +
      '<div class="managedTasks">' + (rows || empty(none)) + "</div>" +
      taskPager(page, pages, "panelPrev", "panelNext") + "</div>", true);
  }
  async changeTaskVisibility(name, id, el) {
    const inPanel = !!el?.closest?.("#modalContent");
    const hide = name === "hideTask" || name === "hideDone";
    const all = name === "hideDone" || name === "restoreTasks";
    const source = inPanel ? this.taskSnapshot : { path: this.doc.path, items: this.tasks };
    if (!source || source.mode === "waiting" || hide === (source.mode === "hidden") ||
        source.path !== this.doc.path || (all && !inPanel)) throw stale();
    const selected = all ? source.items.filter((t) => !hide || t.done) : source.items[Number(id)];
    await setTaskHidden(this.plugin, source.path, selected, hide);
    if (!this.active) return;
    const doc = await this.view.readTodoDoc();
    if (!this.active || doc.path !== this.doc.path) return;
    this.applyTasks(doc);
    const { page, limit } = taskWindow(this);
    this.taskOffset = page * limit;
    this.board();
    if (inPanel && el.isConnected && this.dialog.open) this.tasksPanel(source.mode, source.page);
    if (!inPanel) this.toast("已隐藏，可在「已隐藏」中恢复");
  }
  choose() {
    this.focusOptions = [];
    this.optionPath = this.doc.path;
    const option = (t) => {
      const i = this.focusOptions.push(t) - 1;
      return btn("pickOption", icon("focus") + span(itemLabel(t)) + small(t.day === UNDATED ? "无日期" : t.day), i, "noteRow");
    };
    const list = this.tasks.filter((t) => !t.done).map(option).join("") || empty("暂无未完成的待办");
    const suggested = this.notesList().filter(
      (f) => this.app.metadataCache.getFileCache(f)?.frontmatter?.status === "进行中"
    );
    const projects = [
      ...new Set([
        ...this.data.projects.filter((p) => p.phase !== 4).map((p) => p.path),
        ...suggested.map((f) => f.path)
      ])
    ];
    this.modal(
      "今天先做哪一件？",
      "<h3>未完成待办</h3>" + list +
        "<h3>进行中的项目</h3>" +
        projects
          .slice(0, 8)
          .map((path) => btn("projectFocus", icon("file") + span(this.title(path)), path, "noteRow"))
          .join("") +
        '<div class="options">' +
        mini("pickProject", "从笔记选择") +
        mini("addTask", "新建待办") +
        (this.data.focus ? mini("clearFocus", "取消重点") : "") +
        "</div>"
    );
  }
  async projectFocus(path) {
    if (!eligiblePath(this.plugin, path)) throw stale();
    const source = await this.app.vault.read(this.app.vault.getAbstractFileByPath(path));
    if (!eligiblePath(this.plugin, path)) throw stale();
    const options = path === this.doc.path ? todoList(source, path, this.data.hiddenTasks).visible : scanProjectTasks(source);
    this.projectOptions = options.filter((t) => !t.done);
    this.projectPath = path;
    this.form(
      this.title(path),
      this.projectOptions.map((t, i) => btn("projectTask", span(itemLabel(t)), i, "noteRow")).join("") +
        field("text", "自填今天的下一步"),
      (v) => this.pick(path, null, v.text),
      "设为今日重点"
    );
  }
  async pick(path, item, text = "") {
    if (!eligiblePath(this.plugin, path)) throw stale();
    const ref = item ? makeTaskRef(item.day, item) : null;
    if (item) {
      const body = await this.app.vault.read(this.app.vault.getAbstractFileByPath(path));
      const current = resolveTaskRef(body, ref);
      if (!current || current.done || !eligiblePath(this.plugin, path)) throw stale();
    }
    const today = this.day;
    await this.commit((s) => {
      if (!eligiblePath(this.plugin, path)) throw stale();
      s.focus = { day: today, path, ref, text, done: false };
    });
    this.close();
  }
  taskSource(id, el) {
    const source = el?.closest?.("#modalContent")
      ? this.taskSnapshot
      : { path: this.doc.path, items: this.tasks };
    const item = source?.items[Number(id)];
    if (!item || source.mode || source.path !== this.doc.path ||
        !this.tasks.some((t) => t.day === item.day && t.text === item.text && t.done === item.done)) throw stale();
    return { item, path: source.path };
  }
  async toggleTask(id, el) {
    const main = id === "focus";
    const source = main ? null : this.taskSource(id, el);
    const t = main ? this.focus : source.item;
    if (!t) throw stale();
    const path = main ? t.path : source.path;
    if (!eligiblePath(this.plugin, path)) throw stale();
    if (main && !t.ref) {
      await this.commit((s) => {
        if (s.focus?.path !== path || s.focus.text !== t.text || s.focus.done !== t.done) throw stale();
        s.focus.done = !t.done;
      });
      return;
    }
    const ok =
      main && t.ref.day === ""
        ? await writeProjectTask(this.plugin, path, t.ref, t.done)
        : await this.view.writeTodoDoc((data) => todoToggleLine(data, t.day, t), path);
    if (!ok) {
      this.refresh();
      throw stale();
    }
    await this.commit((s) => addEvent(s, t.done ? "重新打开一项待办" : "完成一项待办", "工作", path));
    if (this.dialog.open) {
      const doc = await this.view.readTodoDoc();
      this.applyTasks(doc);
      this.tasksPanel("", this.taskSnapshot?.page);
    }
  }
  look() {
    const s = this.data;
    const option = (action, list, value) =>
      '<div class="options">' + list.map((v) => mini(action, v, v, v === value ? "chosen" : "")).join("") + "</div>";
    const tiles = THEMES.map((v, i) =>
      btn(
        "theme",
        '<span class="themePreview"><b></b><i></i><i></i></span><span class="themeTitle">' +
          escape(v) +
          (s.theme === v ? icon("check") : "") +
          "</span>",
        v,
        "themePick colors " + themeIds[i]
      )
    ).join("");
    const el = this.modal(
      "挂绳与外观",
      '<h3>工作台配色</h3><div class="themeChoices">' +
        tiles +
        "</div><h3>挂绳材质</h3>" +
        option("rope", ROPES, s.rope) +
        "<h3>窗边日照</h3>" +
        option("light", ["柔光", "阳光"], s.sun ? "阳光" : "柔光") +
        "<h3>纸张风效</h3>" +
        option("breeze", ["静止", "微风", "阵风"], s.wind ? (s.gust ? "阵风" : "微风") : "静止") +
        (this.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches
          ? empty("系统已开启减少动态效果，纸卡保持静止。")
          : "") +
        '<h3>Markdown 美化</h3><div class="options">' +
        HELM_MARKDOWN_STYLES.map((mode) => mini("markdownStyle", mode.id === "off" ? "关闭" : mode.shortName, mode.id,
          mode.id === this.plugin.currentMarkdownStyle?.() ? "chosen" : "")).join("") +
        '</div><div class="formEnd">' +
        mini("layout", "编辑挂卡布局") +
        mini("close", "完成", "", "solid") +
        "</div>"
    );
    for (const t of el.querySelectorAll(".themePick"))
      t.setAttribute("aria-pressed", String(t.dataset.id === s.theme));
  }
  async ensureFinanceFolder() {
    return !this.plugin.ensureModuleFolder || (await this.plugin.ensureModuleFolder("finance")) !== null;
  }
  async swapCards(first, second) {
    const onWall = (id) => this.data.layout.some((card) => card.id === id);
    if (onWall(first) === onWall(second)) return false;
    const from = onWall(first) ? first : second;
    const to = from === first ? second : first;
    if (to === 8 && (!await this.ensureFinanceFolder() || !this.active)) return false;
    return this.commit((s) => {
      const card = s.layout.find((item) => item.id === from);
      if (!card || s.layout.some((item) => item.id === to)) return false;
      card.id = to;
    });
  }
  async handle(name, id, el) {
    switch (name) {
      case "look":
        return this.look();
      case "layout":
        this.layoutEditor = new LayoutEditor(this);
        return this.layoutEditor.open();
      case "defaultLayout":
      case "saveLayout":
      case "up":
      case "down":
      case "hideCard":
      case "showCard":
      case "replaceCard":
      case "cancelReplace":
        return this.layoutEditor?.handle(name, id);
      case "markdownStyle":
        await this.plugin.setMarkdownStyle(id);
        return this.look();
      case "rope":
      case "theme":
      case "light":
      case "breeze":
        await this.commit((s) => {
          if (name === "light") s.sun = id === "阳光";
          else if (name === "breeze") {
            s.wind = id !== "静止";
            s.gust = id === "阵风";
          } else s[name] = id;
        });
        return this.look();
      case "search":
        return this.search();
      case "open":
        return this.openNote(id);
      case "trendSwap":
        return this.swapCards(3, 7);
      case "trendPause":
        return this.commit((s) => { s.trendPaused = !s.trendPaused; });
      case "lowSwap":
        return this.swapCards(5, 8);
      case "lowHub":
        return showLow(this, id);
      case "lowRefresh":
        return refreshLow(this);
      case "lowOpen":
        return openReport(this, "low");
      case "lowHistory":
        return openHistory(this, "low");
      case "trendSetup":
        return setupReports(this, id);
      case "trendHub":
        return showReports(this);
      case "trendOpen":
        return openReport(this, id);
      case "trendHistory":
        return openHistory(this, id);
      case "trendRefresh":
        return updateReports(this);
      case "deskSettings":
        return this.modal("工作台设置", createMenu([
          ["bindings", "folder", "目录绑定"],
          ["layout", "grid", "编辑挂卡布局"],
          ["look", "palette", "挂绳与外观"],
          ["templates", "template", "模板箱"],
          ["more", "more", "更多工具"],
          ["settings", "settings", "插件设置"]
        ]));
      case "more":
        return this.modal(
          "更多工具",
          createMenu([
            ["assistant", "spark", "AI 助手"],
            ["journal", "book", "拾光日记"],
            ["trendHub", "trends", "趋势日报"],
            ["lowHub", "drone", "低空前沿"],
            ["books", "book", "在读文献架"],
            ["newModule", "plus", "新建文件夹"],
            ["schedule", "cal", "时间排期"],
            ["atlas", "canvas", "最近画布"],
            ["moduleDetail", "distribution", "模块分布"],
            ["inkDetail", "heatmap", "书架足迹"]
          ])
        );
      case "atlas":
        this.close();
        return this.view.go("canvas");
      case "newModule":
        this.close();
        return this.view.openModuleEditor(null);
      case "new":
        return this.modal(
          "新建",
          createMenu([
            ["newNote", "edit", "Markdown 笔记"],
            ["addTask", "focus", "今日待办"],
            ["addWait", "hour", "等待反馈"],
            ["addIdea", "spark", "灵感"],
            ["templates", "template", "从模板新建"],
            ["import", "upload", "导入 Markdown"],
            ["newBoard", "canvas", "画布"],
            ["newModule", "folder", "文件夹"]
          ])
        );
      case "newBoard": {
        this.close();
        const board = Object.values(this.plugin.childPlugins).find((p) => typeof p?.createBoard === "function");
        return board ? board.createBoard() : this.view.go("canvas");
      }
      case "import":
        return this.form("导入 Markdown", folderField(this.view, this.currentDestination()), (v) => {
          this.importFolder = v.folder;
          this.$("mdImport").click();
        }, "选择文件");
      case "newNote":
        return this.noteForm("", "", id || undefined);
      case "researchNote":
        return this.noteForm("", "", "科研");
      case "bindFolder":
        if (id === "todo" || id === "cards") return this.plugin.ensureModuleFolder(id, true);
        return;
      case "templates":
        return this.modal(
          "从模板新建",
          templates.map(([key], i) => btn("template", icon("template") + span(key), i, "noteRow")).join("") +
            mini("customTemplate", "选择库内 Markdown 模板")
        );
      case "customTemplate":
        return this.pickNote("选择笔记作为模板", async (file) => {
          const content = await this.app.vault.read(file);
          if (!visibleNote(this.plugin, file) || stripEncryptedBlocks(content) !== content) throw stale();
          this.noteForm(file.basename + " · " + this.day, content);
        });
      case "morning":
      case "template": {
        const [title, folder, text] = templates[+id || 0];
        return this.noteForm(title + " · " + this.day, text, folder);
      }
      case "tasks":
        return this.tasksPanel(id);
      case "panelPrev":
      case "panelNext":
        return this.tasksPanel(this.taskSnapshot.mode, this.taskSnapshot.page + (name === "panelNext" ? 1 : -1));
      case "taskPrev":
      case "taskNext":
        return this.turnTasks(name === "taskNext" ? 1 : -1);
      case "hideTask":
      case "restoreTask":
      case "hideDone":
      case "restoreTasks":
        return this.changeTaskVisibility(name, id, el);
      case "todoDoc":
        this.close();
        return this.view.openTodoNote();
      case "task":
        return this.toggleTask(id, el);
      case "track": {
        const { item: task, path } = this.taskSource(id, el);
        if (!eligiblePath(this.plugin, path)) throw stale();
        return this.form("登记跟进", field("due", "跟进日期", this.day, "date"), async (values) => {
          const ref = makeTaskRef(task.day, task);
          const doc = await this.view.readTodoDoc();
          if (doc.path !== path || !resolveTaskRef(doc.text, ref)) throw stale();
          await this.commit((s) => {
            s.waiting.push({
              id: require("./id-utils.js").createId("follow"),
              path,
              ref,
              since: this.day,
              due: values.due,
              closed: false
            });
          });
        });
      }
      case "pick":
      case "pickOption": {
        const t = name === "pick" ? this.taskSource(id, el).item : this.focusOptions[+id];
        if (!t || (name === "pickOption" && (this.optionPath !== this.doc.path ||
          !this.tasks.some((item) => item.day === t.day && item.text === t.text && !item.done)))) throw stale();
        return this.pick(name === "pick" ? this.doc.path : this.optionPath, t);
      }
      case "pickProject":
        return this.pickNote("关联项目笔记", (file) => this.projectFocus(file.path));
      case "projectFocus":
        return this.projectFocus(id);
      case "projectTask":
        return this.pick(this.projectPath, this.projectOptions[+id]);
      case "clearFocus":
        await this.commit((s) => {
          s.focus = null;
        });
        return this.close();
      case "choose":
        return this.choose();
      case "addTask":
        return this.form("今日待办", field("text", "任务", "", "text", 'required maxlength="200"'), (v) =>
          this.addTask(v.text)
        );
      case "addIdea":
        return this.form("记下灵感", field("text", "想法", "", "textarea", 'required maxlength="2000"'), (v) =>
          this.saveIdea(v.text)
        );
      case "shuffle": {
        if (this.ideas.length < 2) return this.toast("暂无其他可回看的灵感");
        const index = this.ideas.indexOf(this.idea);
        this.idea = this.ideas[(index + 1) % this.ideas.length];
        this.choice = this.idea.key;
        this.board();
        return;
      }
      case "recall": {
        const el = this.cards.get(4);
        if (!el) return this.view.go("notes");
        el.scrollIntoView({ block: "nearest" });
        el.querySelector("button")?.focus();
        return;
      }
      case "ideaOptions":
        return this.modal(
          "灵感拾光",
          createMenu([
            ["toTask", "focus", "转为待办", id],
            ["later", "history", "下周再看", id],
            ["extend", "edit", "延伸笔记", id],
            ["socialTopic", "radio", "转为社媒选题", id],
            ["notes", "bulb", "打开灵感库"]
          ])
        );
      case "toTask": {
        const c = await this.ensureIdea(id);
        return this.form("转为今日待办", field("text", "任务", c.text, "textarea"), async (v) => {
          await this.ensureIdea(id);
          return this.addTask(v.text);
        });
      }
      case "later": {
        await this.ensureIdea(id);
        this.choice = "";
        await this.commit((s) => {
          s.ideas[id] = localDay(Date.now(), 7);
        });
        return this.close();
      }
      case "socialTopic": {
        const idea = await this.ensureIdea(id);
        this.close();
        return this.view.openSocial({ page: "topics", seed: {
          cardText: idea.text, originPaths: [idea.file.path]
        } });
      }
      case "extend": {
        if (!id) return this.handle("addIdea", "");
        const c = await this.ensureIdea(id);
        return this.noteForm(
          c.text.slice(0, 25),
          "> " + c.text.replace(/\n/g, "\n> ") + "\n\n## 延伸思考\n\n" + c.tags.map((x) => "#" + x).join(" "),
          "科研"
        );
      }
      default:
        return this.handleProject(name, id, el);
    }
  }
}
module.exports = { DeskDialogs, safeName };
