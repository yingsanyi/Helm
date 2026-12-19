const { DeskProjects } = require("./helm-desk-projects.js");
const {
  THEMES,
  FIFTH_CARDS,
  SIXTH_CARDS,
  ROPES,
  defaultLayout,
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
  labels,
  taskButton,
  itemLabel,
  empty
} = require("./helm-desk-ui.js");
const {
  todoScan,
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
    String(text)
      .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, " ")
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
      hits.innerHTML =
        files
          .map(
            (f, i) =>
              `<button type="button" class="noteRow" data-note="${i}">${icon("file")}<div>${span(f.basename)}${small(f.path)}</div></button>`
          )
          .join("") || empty("没有匹配的笔记");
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
    await this.commit((s) => addEvent(s, "添加了一项待办", "工作"));
    return true;
  }
  tasksPanel() {
    const waiting = this.data.waiting.filter((w) => !w.closed);
    const daily = this.tasks;
    // Keep the original items while another pane edits or reorders the note.
    this.taskSnapshot = { path: this.doc.path, day: this.day, items: daily };
    this.modal(
      "今日焦点与反馈",
      `<div class="options">${mini("choose", "选择重点")}${mini("addTask", "＋ 待办")}${mini("schedule", "今日排期")}${mini("todoDoc", "待办笔记")}</div>` +
        daily
          .map(
            (_, i) =>
              `<div class="taskRow">${taskButton(this.tasks[i], i)}${!this.tasks[i].done ? mini("pick", "重点", i) + mini("track", "跟进", i) : ""}</div>`
          )
          .join("") +
        (!daily.length ? empty("今天还没有待办") : "") +
        '<div class="inlineHead"><h3>等待反馈</h3>' +
        mini("addWait", "＋ 登记") +
        "</div>" +
        (waiting.map((w) => row(w.text, w.due, mini("wait", "处理", w.id))).join("") || empty("暂无等待事项")),
      true
    );
  }
  choose() {
    this.focusOptions = [];
    this.optionPath = this.doc.path;
    this.optionDay = this.day;
    const option = (t) => {
      const i = this.focusOptions.push(t) - 1;
      return btn("pickOption", icon("focus") + span(itemLabel(t)), i, "noteRow");
    };
    const yesterday = localDay(Date.now(), -1);
    const list = (day) =>
      this.items
        ?.filter((t) => !t.done && t.day === day)
        .map(option)
        .join("") || empty("暂无候选");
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
      "<h3>昨日未完</h3>" +
        list(yesterday) +
        "<h3>今日待办</h3>" +
        list(this.day) +
        "<h3>进行中的项目</h3>" +
        projects
          .slice(0, 8)
          .map((path) => btn("projectFocus", icon("file") + span(this.title(path)), path, "noteRow"))
          .join("") +
        '<div class="options">' +
        mini("pickProject", "从笔记选择") +
        mini("addTask", "新建待办") +
        (this.data.focus?.day === this.day ? mini("clearFocus", "取消重点") : "") +
        "</div>"
    );
  }
  async projectFocus(path) {
    if (!eligiblePath(this.plugin, path)) throw stale();
    const source = await this.app.vault.read(this.app.vault.getAbstractFileByPath(path));
    if (!eligiblePath(this.plugin, path)) throw stale();
    this.projectOptions = scanProjectTasks(source).filter((t) => !t.done);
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
      if (!eligiblePath(this.plugin, path) || today !== localDay()) throw stale();
      s.focus = { day: today, path, ref, text, done: false };
    });
    this.close();
  }
  taskSource(id, el) {
    const source = el?.closest?.("#modalContent")
      ? this.taskSnapshot
      : { path: this.doc.path, day: this.day, items: this.tasks };
    const item = source?.items[Number(id)];
    if (!item || source.day !== localDay() || source.path !== this.doc.path) throw stale();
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
        if (s.focus?.path !== path || s.focus.day !== this.day || s.focus.text !== t.text) throw stale();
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
      this.tasks = todoScan(doc.text)
        .flatMap((section) => section.items)
        .filter((x) => x.day === this.day);
      this.tasksPanel();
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
  layout() {
    const list = this.layoutDraft;
    const cardName = (id) => id === 6 ? SIXTH_CARDS[this.sixthDraft] :
      id === 5 ? FIFTH_CARDS[this.fifthDraft] :
      id === 3 && this.thirdDraft === "books" ? "在读文献架" : labels[id];
    const cardPicker = (id) => {
      if (id === 3) return '<select aria-label="切换趋势日报或在读文献" data-third><option value="trends">趋势日报</option><option value="books"' +
        (this.thirdDraft === "books" ? " selected" : "") + '>在读文献架</option></select>';
      if (id === 5 || id === 6) {
        const select = id === 5 ? '<select aria-label="第五张挂卡内容" data-fifth>' : '<select aria-label="第六张挂卡内容" data-sixth>';
        const selected = id === 5 ? this.fifthDraft : this.sixthDraft;
        return select + Object.entries(id === 5 ? FIFTH_CARDS : SIXTH_CARDS).map(([key, title]) =>
          `<option value="${key}"${selected === key ? " selected" : ""}>${title}</option>`
        ).join("") + "</select>";
      }
      return span(labels[id]);
    };
    const html = list
      .map(
        ({ id, size }, i) =>
          `<div class="sortRow" data-sort="${i}" draggable="${!!i}">${cardPicker(id)}${
            i
              ? `<select aria-label="${cardName(id)}尺寸" data-size="${i}">${["S", "M", "L"].map((v, n) => `<option value="${v}"${size === v ? " selected" : ""}>${["小", "中", "大"][n]}</option>`).join("")}</select>` +
                btn("up", "↑", i, "mini", "上移") +
                btn("down", "↓", i, "mini", "下移") +
                square("hideCard", i, "trash", "从布局移除")
              : small("固定首位")
          }</div>`
      )
      .join("");
    const missing = defaultLayout().filter((c) => !list.some((row) => row.id === c.id));
    const el = this.modal(
      "编辑挂卡布局",
      html +
        '<div class="options">' +
        missing.map((c) => mini("showCard", "＋ " + cardName(c.id), c.id)).join("") +
        '</div><div class="formEnd">' +
        mini("defaultLayout", "恢复默认") +
        mini("close", "取消") +
        mini("saveLayout", "保存", "", "solid") +
        "</div>",
      true
    );
    el.onchange = (e) => {
      if (e.target.matches("[data-third]")) this.thirdDraft = e.target.value;
      if (e.target.matches("[data-fifth]")) this.fifthDraft = e.target.value;
      if (e.target.matches("[data-sixth]")) this.sixthDraft = e.target.value;
      if (e.target.matches("[data-size]")) list[+e.target.dataset.size].size = e.target.value;
    };
    let dragged;
    el.ondragstart = (e) => {
      dragged = Number(e.target.closest(".sortRow")?.dataset.sort);
      if (!dragged) return e.preventDefault();
      e.dataTransfer.setData("text/plain", String(dragged));
    };
    el.ondragover = (e) => {
      if (dragged) e.preventDefault();
    };
    el.ondrop = (e) => {
      e.preventDefault();
      const at = Number(e.target.closest(".sortRow")?.dataset.sort);
      if (dragged && at > 0) {
        list.splice(at, 0, list.splice(dragged, 1)[0]);
        this.layout();
      }
    };
  }
  async handle(name, id, el) {
    switch (name) {
      case "look":
        return this.look();
      case "layout":
        this.layoutDraft = this.data.layout.map((c) => ({ ...c }));
        this.thirdDraft = this.data.thirdCard;
        this.fifthDraft = this.data.fifthCard;
        this.sixthDraft = this.data.sixthCard;
        return this.layout();
      case "defaultLayout":
        this.layoutDraft = defaultLayout();
        this.thirdDraft = "trends";
        this.fifthDraft = "low";
        this.sixthDraft = "modules";
        return this.layout();
      case "saveLayout":
        await this.commit((s) => {
          s.layout = this.layoutDraft.map((c) => ({ ...c }));
          s.thirdCard = this.thirdDraft;
          s.fifthCard = this.fifthDraft || s.fifthCard;
          s.sixthCard = this.sixthDraft;
        });
        return this.close();
      case "up":
      case "down": {
        const index = +id,
          target = index + (name === "up" ? -1 : 1);
        if (index && target > 0 && target < this.layoutDraft.length) {
          this.layoutDraft.splice(target, 0, this.layoutDraft.splice(index, 1)[0]);
          this.layout();
        }
        return;
      }
      case "hideCard":
        if (+id > 0) this.layoutDraft.splice(+id, 1);
        return this.layout();
      case "showCard":
        this.layoutDraft.push({ id: +id, size: "M" });
        return this.layout();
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
        return this.commit((s) => { s.thirdCard = s.thirdCard === "books" ? "trends" : "books"; });
      case "trendPause":
        return this.commit((s) => { s.trendPaused = !s.trendPaused; });
      case "lowSwap":
        return this.commit((s) => { s.fifthCard = s.fifthCard === "finance" ? "low" : "finance"; });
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
      case "more":
        return this.modal(
          "更多工具",
          createMenu([
            ["assistant", "spark", "AI 助手"],
            ["journal", "book", "拾光日记"],
            ["bindings", "folder", "目录绑定"],
            ["trendHub", "trends", "趋势日报"],
            ["books", "book", "在读文献架"],
            ["settings", "settings", "插件设置"],
            ["layout", "grid", "编辑布局"],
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
        return this.tasksPanel();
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
        if (!t || (name === "pickOption" && this.optionDay !== localDay())) throw stale();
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
