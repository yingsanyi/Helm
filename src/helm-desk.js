const { deskTemplate, Art } = require("./helm-desk-art.js");
const { createDeskWind } = require("./helm-desk-wind.js");
const { openInvestmentJournal } = require("./helm-investment-journal.js");
const { mountPhotoWall } = require("./helm-photo-wall.js");
const { openSchedule } = require("./helm-desk-schedule.js");
const {
  THEMES,
  localDay,
  daysFrom,
  visibleNote,
  eligiblePath,
  viewData,
  fitWall,
  radar,
  timerAction,
  addEvent
} = require("./helm-desk-model.js");
const { UNDATED, todoList, resolveTaskRef } = require("./helm-tasks.js");
const { icon, btn, mini, span, small, escape, timeline, paper } = require("./helm-desk-ui.js");
const { DeskDialogs } = require("./helm-desk-dialogs.js");
const { showReports } = require("./helm-trend-ui.js");
const { showLow } = require("./helm-low-ui.js");
const { advanceTrends } = require("./helm-trend-flow.js");
const { activityMap, activityDetail, BATCH_SIZE } = require("./helm-desk-activity.js");
const { calendarPreview } = require("./helm-calendar-card.js");
const { moduleCounts, modulePreview, moduleDetail, BATCH_SIZE: MODULE_BATCH } = require("./helm-module-counts.js");
const { renderLandscape } = require("./helm-module-landscape.js");
const { folderKey, folderNode, treeFolders, treeFiles, treeFile, folderOptions, suggestedFolder } = require("./helm-vault-tree.js");
const { adoptShadowStyle, insertHtmlBefore, parseHtmlElements, replaceWithHtml, setHtml } = require("./dom-utils.js");
const styles = [
  require("../build/helm-desk.css"),
  require("../build/helm-activity-card.css"),
  require("../build/helm-calendar-card.css"),
  require("../build/helm-module-counts.css")
].join("\n");
const albumAtlas = require("../build/album/prints.webp");
const lowScene = require("../build/album/low-altitude.webp");

const modes = ["灵感", "待办", "等待反馈", "理财", "收集箱"];
const commands = { t: "待办", w: "等待反馈", r: "科研", f: "理财", i: "收集箱", s: "灵感" };
const themeKeys = ["warm", "gallery", "retro", "green"];

function replaceContent(el, html) {
  if (el.deskHTML === html) return;
  setHtml(el, html);
  el.deskHTML = html;
}

class SunDesk extends DeskDialogs {
  constructor(view) {
    super();
    this.view = view;
    this.plugin = view.plugin;
    this.app = view.app;
    this.store = this.plugin.deskStore;
    this.notes = this.plugin.childPlugins?.["helm-notes"];
    this.day = localDay();
    this.tasks = [];
    this.hiddenTasks = [];
    this.taskOffset = 0;
    this.ideas = [];
    this.doc = {};
    this.cards = new Map();
    this.inkRange = "week";
    this.inkSelection = "";
    this.inkLimit = BATCH_SIZE;
    this.moduleSelection = "";
    this.moduleLimit = MODULE_BATCH;
    this.calendarMonth = this.day.slice(0, 7);
    this.calendarDays = new Map();
    this.expanded = view._navExpanded ||= new Set();
    this.epoch = 0;
    this.data = viewData(this.plugin, this.store.state);
    this.draft = view.deskDraft ||= { mode: "灵感", capture: "", mood: "" };
  }
  mount(host, page = "") {
    this.host = host;
    this.page = page;
    this.shadow = host.attachShadow({ mode: "open" });
    this.win = host.ownerDocument.defaultView;
    adoptShadowStyle(this.shadow, this.win, styles);
    this.root = host.ownerDocument.createElement("div");
    this.root.className = "desk";
    setHtml(this.root, deskTemplate);
    this.root.style.setProperty("--album-atlas", 'url("' + albumAtlas + '")');
    this.root.style.setProperty("--low-scene", 'url("' + lowScene + '")');
    this.shadow.append(this.root);
    this.$ = (id) => this.shadow.getElementById(id);
    this.shadow.querySelectorAll("[data-icon]").forEach((el) => replaceWithHtml(el, icon(el.dataset.icon)));
    this.dialog = this.$("modal");
    this.root.classList.toggle("noNav", !!this.plugin.settings.navCollapsed);
    this.root.classList.toggle("noTimeline", !!this.plugin.settings.timeline?.collapsed);
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.close();
    });
    this.wind = createDeskWind(this.shadow);
    this.landscapeResize = new this.win.ResizeObserver((entries) => {
      for (const { target } of entries) if (target.isConnected) renderLandscape(target);
    });
    this.taskResize = new this.win.ResizeObserver(([entry]) => {
      if (this.disposed || entry.target !== this.cards.get(1)?.children[2]) return;
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const font = parseFloat(this.win.getComputedStyle(entry.target).fontSize) || 14;
      this.taskBox = { width, height, font };
      this.board();
    });
    this.$("capture").value = this.draft.capture;
    this.$("mood").value = this.draft.mood;
    this.modeLabel();
    insertHtmlBefore(
      this.$("timeline").querySelector(".archive"),
      mini("schedule", "今日排期", "", "mini scheduleLink")
    );
    this.$("scrim").onclick = () => this.hidePanels();
    // Slotted Obsidian controls keep their own actions, keyboard shortcuts and IME.
    this.root.addEventListener("click", (e) => {
      if (this.root.contains(e.target)) this.click(e);
      else this.$("modeMenu").hidden = true;
    });
    this.root.addEventListener("keydown", (e) => {
      if (this.root.contains(e.target)) this.keydown(e);
    });
    this.$("capture").oninput = (e) => {
      const value = e.target.value;
      if (/^\/f(?:\s|$)/.test(value) && value.length > 2) {
        e.target.value = this.draft.capture = "";
        this.$("modeMenu").hidden = true;
        void this.run(() => this.finance());
        return;
      }
      this.draft.capture = value;
      if (value.startsWith("/")) {
        if (this.$("modeMenu").hidden) this.modes();
      } else this.$("modeMenu").hidden = true;
    };
    this.$("mood").oninput = (e) => (this.draft.mood = e.target.value);
    this.$("mdImport").onchange = (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      void this.run(() => this.importNotes(files, this.importFolder));
    };
    this.unsubscribe = this.store.subscribe(() => this.refresh());
    const schedule = this.view.timeline;
    if (schedule?.ensureScheduleLoaded) {
      const update = (saved) => {
        if (!this.active) return;
        this.calendarDays = new Map(Object.entries(saved.days).map(([day, blocks]) => [day, blocks.length]));
        this.paintCalendar();
        if (this.calendarOnCard()) this.board();
      };
      this.unsubscribeSchedule = schedule.onScheduleSaved?.(update);
      void this.run(async () => {
        if (await schedule.ensureScheduleLoaded()) update(schedule.scheduleStore);
      });
    }
    this.unsubscribeTrends = this.plugin.trends?.subscribe?.(() => {
      if (!this.active) return;
      this.board();
      if (this.dialog.open && this.$("modalContent").querySelector(".trendHub")) showReports(this);
      if (this.dialog.open && this.$("modalContent").querySelector(".lowHub")) showLow(this);
    });
    this.resize = new this.win.ResizeObserver(() => {
      if (this.disposed) return;
      this.syncMascotClearance();
      this.wallFont = parseFloat(this.win.getComputedStyle?.(host.ownerDocument.documentElement).fontSize) || 16;
      if (!this.page) this.board(true);
      if (this.page) this.view.applyLayout?.();
      if (this.outerWidth !== host.clientWidth) {
        this.outerWidth = host.clientWidth;
        this.hidePanels();
      }
    });
    this.resize.observe(host);
    this.syncTrendVisibility = () => {
      this.trendsHidden = this.trendOffscreen || host.ownerDocument.hidden;
      this.root.classList.toggle("trends-hidden", !!this.trendsHidden);
    };
    host.ownerDocument.addEventListener?.("visibilitychange", this.syncTrendVisibility);
    this.syncTrendVisibility();
    if (this.win.IntersectionObserver) {
      this.trendVisibility = new this.win.IntersectionObserver(([entry]) => {
        if (this.disposed || entry.target !== this.cards.get(3)) return;
        this.trendOffscreen = !entry.isIntersecting;
        this.syncTrendVisibility();
      });
      this.visibility = new this.win.IntersectionObserver(([entry]) => {
        if (this.disposed) return;
        this.offscreen = !entry.isIntersecting;
        if (this.offscreen) this.wind.pause();
        else if (!this.$("shell").hidden) {
          this.wind.attach();
          this.board();
        }
      });
      this.visibility.observe(host);
    }
    this.resize.observe(this.$("surface"));
    this.resize.observe(this.$("wallFrame"));
    this.resize.observe(this.$("pageFrame"));
    this.resize.observe(this.$("timeline"));
    this.motion = this.win.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.onMotion = () => this.paint();
    this.motion?.addEventListener?.("change", this.onMotion);
    this.clock = this.win.setInterval(() => {
      this.renderTimer();
      this.tickTrends();
      if (this.inkRange === "today" && this.inkPeriod !== Math.floor(new Date().getHours() / 4)) {
        this.paintActivity();
        this.board();
      }
    }, 1000);
    this.$("surface").hidden = !!page;
    this.$("pageFrame").hidden = !page;
    this.refresh();
  }
  showPage(page) {
    if (this.closeGallery) this.exitPhotos();
    this.close();
    this.hidePanels();
    this.zoomedCard = null;
    this.page = page;
    this.$("surface").hidden = !!page;
    this.$("pageFrame").hidden = !page;
    if (page && this.cards.size) {
      this.taskResize.disconnect();
      this.trendVisibility?.disconnect();
      this.$("board").replaceChildren();
      this.cards.clear();
      this.shape = null;
      this.wind.attach();
    }
    if (page) this.paint();
    else this.refresh();
  }
  updateBadge(action, count) {
    const item = this.root.querySelector(`.navLink[data-action="${action}"]`);
    if (!item) return;
    let badge = item.querySelector("small");
    if (!count) return badge?.remove();
    if (!badge) {
      badge = this.host.ownerDocument.createElement("small");
      item.append(badge);
    }
    badge.textContent = String(count);
  }
  destroy() {
    this.disposed = true;
    this.epoch++;
    this.unsubscribe?.();
    this.unsubscribeSchedule?.();
    this.unsubscribeTrends?.();
    this.resize?.disconnect();
    this.landscapeResize?.disconnect();
    this.taskResize?.disconnect();
    this.visibility?.disconnect();
    this.trendVisibility?.disconnect();
    this.host.ownerDocument.removeEventListener?.("visibilitychange", this.syncTrendVisibility);
    this.motion?.removeEventListener?.("change", this.onMotion);
    this.wind?.destroy();
    this.closeGallery?.();
    this.win.clearInterval(this.clock);
    this.win.clearTimeout(this.notice);
    if (this.dialog?.open) this.dialog.close();
    this.cards.clear();
  }
  title(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file) return "笔记已移动";
    if (this.app.metadataCache.getFileCache(file)?.frontmatter?.helm_trending === true) {
      const report = /\/\d{4}-(\d\d)-(\d\d)(?: \(\d+\))?\.md$/.exec(path);
      const source = this.app.metadataCache.getFileCache(file)?.frontmatter?.source;
      const title = { github: "GitHub", ai: "AI", low: "低空前沿" };
      if (report && Object.hasOwn(title, source)) return title[source] + " · " + report[1] + "/" + report[2];
    }
    return file.basename;
  }
  get active() {
    return !this.disposed && this.host?.isConnected;
  }
  async run(callback) {
    try {
      return await callback();
    } catch (error) {
      this.toast(error?.deskMessage || "未能保存或打开内容，请检查文件状态后重试。");
    }
  }
  toast(msg) {
    if (!this.active) return;
    if (this.dialog.open) {
      let status = this.dialog.querySelector(".statusLine");
      if (!status) {
        status = this.host.ownerDocument.createElement("p");
        status.className = "statusLine";
        status.setAttribute("role", "status");
        this.dialog.append(status);
      }
      status.textContent = msg;
      return;
    }
    const el = this.$("toastHelm");
    el.textContent = msg;
    el.hidden = false;
    this.win.clearTimeout(this.notice);
    this.notice = this.win.setTimeout(() => (el.hidden = true), 2700);
  }
  modal(title, body, wide = false) {
    this.hidePanels();
    this.$("modalTitle").textContent = title;
    this.dialog.querySelector(".statusLine")?.remove();
    this.dialog.classList.toggle("wide", !!wide);
    // Replace the body to detach all transient form listeners.
    const old = this.$("modalContent");
    const el = old.cloneNode(false);
    setHtml(el, body);
    old.replaceWith(el);
    if (!this.dialog.open) this.dialog.showModal();
    return el;
  }
  close() {
    if (this.dialog.open) this.dialog.close();
  }
  commit(fn) {
    return this.store.change(fn);
  }
  applyTasks(doc) {
    if (this.doc.path !== doc.path) this.taskOffset = 0;
    this.doc = doc.exists && !eligiblePath(this.plugin, doc.path) ? { ...doc, text: "", blocked: true } : doc;
    const list = todoList(this.doc.text, this.doc.path, this.data.hiddenTasks);
    this.items = list.items;
    this.hiddenTasks = list.hidden;
    // Stable across midnight. Sort by the source headings, never by today's date.
    const date = (task) => task.day === UNDATED ? "" : task.day;
    this.tasks = list.visible.sort((a, b) => date(b).localeCompare(date(a)));
    if (!this.data.focus) this.focus = null;
  }
  refresh() {
    if (!this.active) return;
    if (this.day !== localDay()) {
      if (this.calendarMonth === this.day.slice(0, 7)) this.calendarMonth = localDay().slice(0, 7);
      this.choice = "";
    }
    this.day = localDay();
    this.data = viewData(this.plugin, this.store.state);
    if (this.idea && !eligiblePath(this.plugin, this.idea.file.path)) this.idea = null;
    if (this.focus && (!this.data.focus || !eligiblePath(this.plugin, this.focus.path))) this.focus = null;
    if (this.doc.path && ((this.doc.exists && !eligiblePath(this.plugin, this.doc.path)) ||
        (this.view.todoFilePath && this.view.todoFilePath() !== this.doc.path))) {
      this.tasks = [];
      this.items = [];
      this.hiddenTasks = [];
      if (this.focus?.ref?.day) this.focus = null;
      this.doc = {};
      if (this.dialog.open) this.close();
    }
    this.data.waiting = this.data.waiting.map((w) => ({ ...w, text: this.waitingText(w) }));
    this.paint();
    const seq = ++this.epoch;
    void this.run(async () => {
      const legacy = this.plugin.settings.todos;
      if (legacy?.length && !this.plugin.deskMigrating) {
        this.plugin.deskMigrating = true;
        try {
          if (await this.view.migrateLegacyTodos(legacy)) {
            this.plugin.settings.todos = [];
            await this.plugin.persistSettings();
          }
        } finally {
          this.plugin.deskMigrating = false;
        }
      }
      const [doc, cards] = await Promise.all([this.view.readTodoDoc(), this.view.getRecentCards(150)]);
      const f = this.data.focus;
      let focus = null;
      if (f && (!f.ref?.day || f.path === doc.path) && eligiblePath(this.plugin, f.path)) {
        const source =
          f.path === doc.path
            ? doc.text
            : await this.app.vault.cachedRead(this.app.vault.getAbstractFileByPath(f.path));
        const item = f.ref ? resolveTaskRef(source, f.ref) : f;
        if (item && eligiblePath(this.plugin, f.path)) focus = { ...item, ref: f.ref, path: f.path };
      }
      if (!this.active || seq !== this.epoch) return;
      this.applyTasks(doc);
      this.data.waiting = this.data.waiting.map((w) => ({ ...w, text: this.waitingText(w, this.doc) }));
      // Older pinned project tasks can refer to the bound checklist too.
      if (focus?.ref && focus.path === doc.path &&
          !this.tasks.some((task) => task.line === focus.line && task.text === focus.text)) focus = null;
      this.focus = focus;
      this.brokenFocus = !!f && !this.focus;
      this.ideas = cards
        .filter((c) => c.text && visibleNote(this.plugin, c.file) && !c.text.includes("[加密内容"))
        .map((c) => ({ ...c, key: ideaKey(c) }))
        .filter((c) => (this.data.ideas[c.key] || "") <= this.day)
        .sort((a, b) => ideaRank(b, this.day) - ideaRank(a, this.day));
      this.idea = this.ideas.find((c) => c.key === this.choice) || dailyIdea(this.ideas, this.day);
      this.board();
    });
  }
  paint() {
    const s = this.data;
    this.root.dataset.theme = s.theme;
    this.root.dataset.page = this.page;
    if (this.page) replaceContent(this.$("pageCord"), Art.rope(0, s.rope));
    this.root.classList.toggle("overcast", !s.sun);
    const wind = s.wind && !this.motion?.matches;
    this.root.classList.toggle("wind-on", wind);
    this.$("sunlight").setAttribute("aria-pressed", String(s.sun));
    this.$("breeze").setAttribute("aria-pressed", String(wind));
    this.$("breeze").querySelector("span").textContent = s.gust ? "阵风" : "微风";
    this.wind.strength(wind ? (s.gust ? 1.46 : 1) : 0);
    const dots = this.$("paletteDots");
    dots.className = "colors " + themeKeys[THEMES.indexOf(s.theme)];
    setHtml(dots, "<i></i><i></i><i></i>");
    this.$("radarCount").textContent = radar(s).count;
    const now = new Date();
    this.$("date").textContent =
      now.getMonth() + 1 + "月" + now.getDate() + "日 · 周" + "日一二三四五六"[now.getDay()];
    replaceContent(
      this.$("energy"),
      Array.from({ length: 5 }, (_, n) =>
        btn("energy", "<i></i>", n + 1, n < s.energy[this.day] ? "on" : "", "精力 " + (n + 1) + " / 5")
      ).join("")
    );
    replaceContent(this.$("events"), timeline(this));
    this.paintCalendar();
    this.paintStats();
    this.nav();
    this.board();
  }
  hasCard(id) {
    return !this.page && this.data.layout.some((item) => item.id === id);
  }
  calendarOnCard() {
    return this.hasCard(9);
  }
  paintCalendar() {
    const calendar = this.$("deskCalendar");
    calendar.hidden = this.calendarOnCard() || (!!this.page && this.page !== "classic");
    if (!calendar.hidden) replaceContent(calendar, calendarPreview(this));
  }
  changeMonth(action) {
    if (action === "calToday") this.calendarMonth = this.day.slice(0, 7);
    else {
      const [year, month] = this.calendarMonth.split("-").map(Number);
      const next = new Date(year, month - 1 + (action === "calNext" ? 1 : -1), 1, 12);
      if (next.getFullYear() < 1000 || next.getFullYear() > 9999) return;
      this.calendarMonth = localDay(next).slice(0, 7);
    }
    this.paintCalendar();
    if (this.calendarOnCard()) this.board();
    const container = this.calendarOnCard() ? this.cards.get(9) : this.$("deskCalendar");
    container?.querySelector(`[data-action="${action}"]`)?.focus({ preventScroll: true });
  }
  paintStats() {
    this.paintModules();
    this.paintActivity();
  }
  paintModules(expand = false) {
    const shelf = this.$("shelfCounts");
    const card = this.hasCard(6);
    shelf.hidden = !this.calendarOnCard() || card;
    const panel = this.$("modalContent");
    const open = this.dialog.open && panel.querySelector(".moduleDetailView");
    if (shelf.hidden && !card && !expand && !open) return;
    this.moduleData = moduleCounts(this.view);
    if (!shelf.hidden) replaceContent(shelf, modulePreview(this.moduleData));
    if (!expand && !open) return;
    const content = moduleDetail(this.moduleData, this.moduleSelection, this.moduleLimit);
    if (!open) {
      this.modal("模块分布", content, true).deskHTML = content;
      return;
    }
    if (panel.deskHTML === content) return;
    const barTop = panel.querySelector(".moduleBars").scrollTop;
    const listTop = panel.querySelector(".moduleNoteList").scrollTop;
    const focus = this.shadow.activeElement;
    replaceContent(panel, content);
    panel.querySelector(".moduleBars").scrollTop = barTop;
    if (!expand || this.moduleLimit > MODULE_BATCH) panel.querySelector(".moduleNoteList").scrollTop = listTop;
    if (focus?.dataset.action === "moduleDetail") {
      [...panel.querySelectorAll(".moduleBar")].find((button) => button.dataset.id === focus.dataset.id)
        ?.focus({ preventScroll: true });
    }
  }
  paintActivity(expand = false) {
    const panel = this.$("modalContent");
    const open = this.dialog.open && panel.querySelector(".inkDetailView");
    const now = Date.now();
    this.inkPeriod = Math.floor(new Date(now).getHours() / 4);
    if (!this.hasCard(11) && !expand && !open) return;
    const data = this.activity = activityMap(this.view, this.data, this.inkRange, now);
    if (!expand && !open) return;
    const content = activityDetail(data, this.inkSelection, this.inkLimit);
    if (!open) {
      const el = this.modal("书架足迹", content, true);
      el.deskHTML = content;
    } else {
      if (panel.deskHTML === content) return;
      const top = panel.querySelector(".inkMatrix").scrollTop;
      const listTop = panel.querySelector(".inkList").scrollTop;
      const focused = this.shadow.activeElement;
      replaceContent(panel, content);
      panel.querySelector(".inkMatrix").scrollTop = top;
      if (!expand || this.inkLimit > BATCH_SIZE) panel.querySelector(".inkList").scrollTop = listTop;
      if (focused?.dataset.action === "inkDetail") {
        [...panel.querySelectorAll('[data-action="inkDetail"]')].find((el) => el.dataset.id === focused.dataset.id)
          ?.focus({ preventScroll: true });
      }
    }
  }
  nav() {
    const brand = this.root.querySelector(".brand small");
    if (brand) brand.textContent = this.plugin.settings.workspaceName || "个人工作台";
    const active = this.view._embeddedNotePath ? "editor" : this.view.active || "home";
    const link = (a, title, i, id = "", badge = "") =>
      btn(
        a,
        (i ? icon(i) : '<i class="dot" style="--dot:#688b76"></i>') + span(title) + (badge ? small(badge) : ""),
        id,
        "navLink" + (a === active ? " selected" : ""),
        title
      );
    const tree = this.fileRows("");
    const focused = this.$("nav").classList.contains("shelfFocus");
    const focusTitle = focused ? "还原侧栏" : "展开书架";
    const files = '<div class="navgroup treeGroup"><h3 class="treeHeading">书架 <span>LIBRARY</span>' +
      `<button type="button" data-action="shelfFocus" class="treeIcon" aria-pressed="${focused}" aria-label="${focusTitle}" title="${focusTitle}">${icon(focused ? "restoreShelf" : "expandShelf")}</button>` +
      btn("newModule", icon("plus"), "", "treeIcon", "新建文件夹") +
      btn("manageShelf", icon("more"), "", "treeIcon", "管理书架") + '</h3><div class="vaultTree" role="region" aria-label="书架目录">' +
      (tree || '<button class="treeEmpty" type="button" data-action="newModule">新建文件夹</button>') + "</div></div>";
    const rhythm =
      link("home", this.plugin.settings.classicHome ? "首页" : "首页挂墙", "grid") +
      link("inbox", "收集箱", "inbox", "", this.view.inboxFiles?.().length) +
      link("history", "复盘与罗盘", "compass");
    const studio =
      link("notes", "灵感库", "bulb", "", this.view._cardCount) +
      link("canvas", "画布", "canvas", "", this.view.boardCount?.()) +
      link("journal", this.plugin.settings.secureJournalName || "拾光", "book") +
      link("social", "社媒运营", "radio");
    const groups = this.$("groups");
    const content = '<div class="navgroup rhythmGroup"><h3>节律 <span>RHYTHM</span></h3>' + rhythm + '</div>' + files +
      '<div class="navgroup studioGroup"><h3>工坊 <span>STUDIO</span></h3><div class="studioLinks">' + studio + '</div></div>';
    if (groups.deskHTML !== content) {
      const old = groups.querySelector(".vaultTree");
      if (old?.clientHeight) this.shelfTop = old.scrollTop;
      replaceContent(groups, content);
      this.view.renderNav?.(groups);
      const shelf = groups.querySelector(".vaultTree");
      if (shelf) {
        shelf.onscroll = () => { if (shelf.clientHeight) this.shelfTop = shelf.scrollTop; };
        this.restoreShelf();
      }
    }
    this.view._treeDirty = false;
  }
  restoreShelf() {
    const tree = this.$("groups").querySelector(".vaultTree");
    if (!tree?.clientHeight) return;
    tree.scrollTop = this.shelfTop || 0;
    const selected = tree.querySelector(".treeRow.selected");
    const key = selected?.querySelector(".treeLabel")?.dataset.id;
    if (selected && key !== this.shelfSelection) this.revealRow(selected, !selected.classList.contains("treeFile"));
    this.shelfSelection = key;
  }
  revealRow(row, expanded) {
    const tree = row.closest(".vaultTree");
    if (!tree?.clientHeight) return;
    const rect = row.getBoundingClientRect();
    const box = tree.getBoundingClientRect();
    const space = expanded ? Math.min(3 * rect.height, Math.max(0, box.height - rect.height)) : 0;
    // Reveal the next few children without scrolling the application or page.
    if (rect.top < box.top) tree.scrollTop += rect.top - box.top;
    else if (rect.bottom + space > box.bottom) tree.scrollTop += rect.bottom + space - box.bottom;
    this.shelfTop = tree.scrollTop;
  }
  toggleShelfFocus() {
    const groups = this.$("groups");
    const tree = groups.querySelector(".vaultTree");
    if (tree) {
      const limit = tree.scrollHeight - tree.clientHeight;
      if (limit > 0) this.shelfAtEnd = limit - tree.scrollTop < 2;
    }
    this.$("nav").classList.toggle("shelfFocus");
    this.nav();
    const resized = groups.querySelector(".vaultTree");
    if (resized && this.shelfAtEnd) {
      resized.scrollTop = resized.scrollHeight;
      this.shelfTop = resized.scrollTop;
    }
    groups.querySelector('[data-action="shelfFocus"]')?.focus({ preventScroll: true });
  }
  fileRows(path, depth = 0) {
    const indent = 'style="--depth:' + Math.min(depth, 6) + '"';
    const rows = [];
    for (const folder of treeFolders(this.view, path)) {
      const mod = this.view.moduleForFolder(folder.path);
      if (!mod) continue;
      const key = mod.id || mod.module || mod.name;
      const open = this.expanded.has(key);
      const label = mod.name || folder.name;
      const hint = (open ? "折叠 " : "展开 ") + folder.path;
      rows.push(
        '<div class="treeRow' + (key === this.view.active && !this.view._embeddedNotePath ? " selected" : "") + '" ' + indent + '>' +
        `<button type="button" data-action="toggleFolder" data-id="${escape(folder.path)}" class="treeIcon" aria-expanded="${open}" aria-label="${escape(hint)}">${icon("down")}</button>` +
        btn("openFolder", icon("folder") + span(label), folder.path, "treeLabel", "打开文件夹 · " + folder.path) +
        btn("newNote", icon("plus"), folderKey(folder.path), "treeIcon treeNew", "在 " + folder.path + " 新建笔记") +
        "</div>"
      );
      if (open) rows.push(this.fileRows(folder.path, depth + 1));
    }
    for (const file of treeFiles(this.view, path)) {
      const name = file.extension === "md" ? file.basename : file.name;
      rows.push('<div class="treeRow treeFile' + (file.path === this.view._embeddedNotePath ? " selected" : "") + '" ' + indent + '>' +
        btn("treeFile", icon("file") + span(name), file.path, "treeLabel", file.path) + "</div>");
    }
    return rows.join("");
  }
  paintLandscape() {
    const canvas = this.page ? null : this.root.querySelector(".modulePaper .moduleWash, #shelfCounts:not([hidden]) .moduleWash");
    if (this.landscapeEl !== canvas) {
      this.landscapeResize.disconnect();
      this.landscapeEl = canvas;
      if (canvas) this.landscapeResize.observe(canvas);
    }
    if (canvas) renderLandscape(canvas);
  }
  board(resizing = false) {
    if (this.page) return this.paintLandscape();
    if (this.$("shell").hidden || this.offscreen) return;
    const frame = this.$("wallFrame");
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    if (!width || !height) return;
    const stage = this.$("wallStage");
    const board = this.$("board");
    if (this.zoomedCard && !this.hasCard(this.zoomedCard)) this.zoomedCard = null;
    const layout = this.zoomedCard ? [{ id: this.zoomedCard, size: "M" }] : this.data.layout;
    const fit = fitWall(layout, width, height, this.host.clientHeight, this.wallFont);
    const { columns, rows } = fit;
    this.columns = columns;
    stage.style.width = fit.width + "px";
    stage.style.height = fit.height + "px";
    stage.style.setProperty("--wall-scale", fit.scale);
    board.dataset.compact = String(fit.scale < .88 || !!this.zoomedCard);
    board.dataset.zoomed = String(!!this.zoomedCard);
    const shape = JSON.stringify([columns, layout, this.data.rope]);
    if (resizing && this.shape === shape) return;
    if (this.shape !== shape) {
      this.shape = shape;
      this.cards.clear();
      board.dataset.cols = columns;
      board.dataset.rows = rows.length;
      board.style.setProperty("--columns", columns);
      board.style.setProperty("--rows", Math.max(rows.length, 1));
      setHtml(
        board,
        !rows.length ? '<div class="emptyWall">' +
          btn("layout", icon("plus") + "选择首页挂卡", "", "solid") + "</div>" : rows
          .map(
            (row, i) =>
              `<section class="strand">${Art.rope(i, this.data.rope)}${row
                .map((c) => {
                  const x = (c.col + c.span / 2) / columns;
                  const sag = (9 + 88 * x * (1 - x)) / 45;
                  return `<div class="clipSlot c${c.id} size-${c.size}" data-col="${c.col}" data-row="${i}" style="grid-column:span ${c.span};--sag:${sag.toFixed(3)}"><article class="paper" aria-label="纸卡 ${c.id}"><div class="paperTop"></div><div class="cardTitle"></div><div class="paperBody"></div><footer></footer></article><i class="clothespin" aria-hidden="true"></i></div>`;
                })
                .join("")}</section>`
          )
          .join("")
      );
      for (const card of layout) this.cards.set(card.id, board.querySelector(".c" + card.id + " .paper"));
      this.taskResize.disconnect();
      this.taskBox = null;
      if (this.cards.has(1)) this.taskResize.observe(this.cards.get(1).children[2]);
      this.trendVisibility?.disconnect();
      if (this.cards.has(3)) this.trendVisibility?.observe(this.cards.get(3));
      this.wind.attach();
    }
    for (const card of layout) {
      const el = this.cards.get(card.id);
      const html = paper(this, card, this.data.layout.findIndex((item) => item.id === card.id) + 1);
      if (el.deskHTML === html) continue;
      const parts = parseHtmlElements(this.host.ownerDocument, html);
      el.setAttribute("aria-label", parts[1].querySelector("h2").textContent);
      for (let i = 0; i < 4; i++) {
        el.children[i].replaceChildren(...Array.from(parts[i].childNodes || []));
      }
      el.deskHTML = html;
    }
    const pause = this.cards.get(3)?.querySelector(".trendPause");
    if (pause) {
      pause.title = this.data.trendPaused ? "继续趋势动效" : "暂停趋势动效";
      pause.setAttribute("aria-label", pause.title);
      this.root.classList.toggle("trends-paused", this.data.trendPaused);
    }
    this.paintLandscape();
    this.renderTimer();
  }
  zoomPaper(id) {
    if (!this.hasCard(id)) return;
    this.zoomedCard = this.zoomedCard === id ? null : id;
    this.board();
    this.cards.get(id)?.querySelector(".paperZoom")?.focus({ preventScroll: true });
  }
  tickTrends() {
    if (this.disposed || this.page || this.closeGallery || this.offscreen || this.trendsHidden || this.dialog.open ||
        this.motion?.matches || this.data.trendPaused) return;
    const card = this.cards.get(3);
    const stories = card?.querySelector(".trendStories");
    if (stories && !card.matches(":hover, :focus-within")) advanceTrends(stories);
  }
  renderTimer() {
    if (this.page) return;
    const t = this.store.state.timer;
    const left = Math.ceil((t.end ? Math.max(0, t.end - Date.now()) : t.remaining) / 1000);
    const label = this.$("timerText");
    if (!label) return;
    label.textContent = String(Math.floor(left / 60)).padStart(2, "0") + ":" + String(left % 60).padStart(2, "0");
    const start = this.root.querySelector('[data-action="start"]');
    const title = t.end ? "暂停" : t.remaining < 1500000 ? "继续" : "专注";
    replaceContent(start, icon(t.end ? "pause" : "play") + title);
    start.setAttribute("aria-label", title + "计时");
  }
  hidePanels() {
    const previous = this.root.classList.contains("showNav")
      ? ".mobileMenu"
      : this.root.classList.contains("showTimeline")
        ? "#tools [data-action=timeline]"
        : null;
    this.root.classList.remove("showNav", "showTimeline");
    if (previous) this.root.querySelector(previous)?.focus?.({ preventScroll: true });
    this.$("scrim").hidden = true;
    this.$("modeMenu").hidden = true;
  }
  syncMascotClearance() {
    const timeline = this.$("timeline");
    const surface = this.$("surface");
    const dock = this.plugin.mascot?.dockEl;
    if (!dock || dock.ownerDocument !== timeline.ownerDocument) {
      timeline.style.setProperty("--pet-clearance", "0px");
      surface.dataset.petEdge = "";
      surface.style.setProperty("--pet-left", "0px");
      surface.style.setProperty("--pet-right", "0px");
      surface.style.setProperty("--pet-bottom", "0px");
      return;
    }
    const pet = dock.getBoundingClientRect();
    const rail = timeline.getBoundingClientRect();
    // Only shift the controls if the user actually parked the pet beside them.
    // Keep the saved dock coordinates unchanged across split panes and resizes.
    const center = rail.left + rail.width / 2;
    const near = pet.width && rail.width && pet.left >= center && pet.left < rail.right &&
      pet.top < rail.bottom - 42 && pet.bottom > rail.bottom - 138;
    const shift = near ? Math.max(0, center + 48 - pet.left) : 0;
    timeline.style.setProperty("--pet-clearance", shift + "px");
    // Leave a strip for a dock at the lower edge when the timeline is a drawer.
    // Use the longer axis so a short screen doesn't lose more vertical space.
    const wall = surface.getBoundingClientRect();
    const atFoot = pet.width && pet.left < wall.right && pet.right > wall.left &&
      pet.bottom >= wall.bottom - 90 && pet.top < wall.bottom;
    const left = pet.right - wall.left + 4;
    const right = wall.right - pet.left + 4;
    const edge = Math.min(left, right) < wall.width * .4 ? (left < right ? "left" : "right") : "";
    const side = atFoot && wall.width > wall.height && edge;
    const below = atFoot && !side;
    surface.style.setProperty("--pet-left", (side === "left" ? left : 0) + "px");
    surface.style.setProperty("--pet-right", (side === "right" ? right : 0) + "px");
    const clearance = below ? Math.min(wall.height * .55, wall.bottom - pet.top + 4) : 0;
    surface.style.setProperty("--pet-bottom", clearance + "px");
    surface.dataset.petEdge = below ? edge || "center" : "";
  }
  togglePanel(nav) {
    const id = nav ? "Nav" : "Timeline";
    const open = this.root.classList.contains("show" + id);
    this.hidePanels();
    if (this.host.clientWidth <= (nav ? 1000 : 1220)) {
      this.root.classList.toggle("show" + id, !open);
      this.$("scrim").hidden = open;
    } else {
      const collapsed = this.root.classList.toggle("no" + id);
      if (nav) {
        this.view.navCollapsed = this.plugin.settings.navCollapsed = collapsed;
        void this.plugin.persistSettings?.();
      } else this.view.timeline?.saveSettingsPatch({ collapsed });
    }
    if (nav) this.restoreShelf();
  }
  async photos() {
    if (this.closeGallery) return;
    if (this.view.active === "journal" && this.view.journal?.isFolderUnlocked()) {
      await this.view.journal.lock("已离开拾光日记，重新进入时请解锁。");
      if (!this.active) return;
    }
    this.hidePanels();
    this.wind.pause();
    const container = this.$("memory");
    container.hidden = false;
    this.$("shell").hidden = true;
    const s = this.data;
    this.closeGallery = mountPhotoWall(container, this.plugin, {
      theme: s.theme,
      rope: s.rope,
      wind: s.wind && !this.motion?.matches,
      gust: s.gust,
      sun: s.sun,
      onClose: () => this.exitPhotos()
    });
  }
  exitPhotos() {
    this.closeGallery?.();
    this.closeGallery = null;
    this.$("memory").hidden = true;
    this.$("shell").hidden = false;
    this.shape = null;
    this.wind.attach();
    this.refresh();
  }
  async finance() {
    this.close();
    this.hidePanels();
    if (!await this.ensureFinanceFolder() || !this.active) return;
    openInvestmentJournal(this.plugin, () => this.store.notify());
  }
  modes() {
    const menu = this.$("modeMenu");
    const options = folderOptions(this.view);
    const research = this.plugin.moduleFolder ? this.plugin.moduleFolder("research") : suggestedFolder(options, "科研");
    setHtml(
      menu,
      modes
        .filter((m) => m !== "理财" || this.data.layout.some((item) => item.id === 8))
        .map((m) =>
          btn(
            "mode",
            span(m) +
              small(m === "收集箱" ? "根目录 /i" :
                Object.keys(commands)
                  .filter((k) => commands[k] === m)
                  .map((k) => "/" + k)
                  .join("")
              ),
            m,
            m === this.draft.mode ? "chosen" : ""
          )
        )
        .join("") + options.slice(1).map(({ path, label }) => btn(
        "mode", icon("folder") + span(label) + (research === path ? small("/r") : ""),
        folderKey(path), "folderMode" + (this.draft.mode === folderKey(path) ? " chosen" : ""), label
      )).join("")
    );
    menu.hidden = false;
  }
  modeLabel() {
    const mode = this.draft.mode;
    const folder = mode.startsWith("dir:") ? mode.slice(4) : "";
    const label = folder ? folder.split("/").pop() : mode;
    const button = this.$("modeBtn");
    setHtml(button, icon(folder ? "folder" : mode === "灵感" ? "spark" : "tag") + span(label) + icon("down"));
    button.title = folder || (mode === "收集箱" ? "收集箱 · 仓库根目录" : mode);
    this.$("capture").placeholder = folder ? "保存到 " + folder + "，回车新建笔记" :
      mode === "灵感" ? "随手记灵感，输入 / 使用指令" : "记录" + mode + "，回车保存";
  }
  async capture() {
    const draft = this.draft;
    let value = draft.capture.trim(),
      mode = draft.mode;
    if (!value) {
      this.$("capture").focus();
      return;
    }
    if (value.startsWith("/")) {
      const m = value.match(/^\/(\S+)\s*(.*)$/);
      if (!m || !Object.hasOwn(commands, m[1])) return this.modes();
      mode = commands[m[1]];
      value = m[2].trim();
      if (mode === "科研") {
        const target = this.plugin.ensureModuleFolder ?
          await this.plugin.ensureModuleFolder("research") : suggestedFolder(folderOptions(this.view), mode);
        if (this.plugin.ensureModuleFolder && (!target || !this.active)) return;
        if (target) mode = folderKey(target);
        else {
          const original = draft.capture;
          return this.noteForm(value.slice(0, 50), value, "科研", () => {
            if (draft.capture === original) draft.capture = "";
          });
        }
      }
      if (mode === "理财") {
        this.$("capture").value = draft.capture = "";
        return this.finance();
      }
      if (!value) {
        this.$("capture").value = draft.capture = "";
        return this.changeMode(mode);
      }
    }
    const original = draft.capture;
    if (mode === "待办") {
      if (!(await this.view.addTodoItem(value))) return;
      this.taskOffset = 0;
    } else if (mode === "灵感") {
      if (await this.saveIdea(value) === false) return;
    }
    else if (mode === "等待反馈") await this.addWaiting(value);
    else await this.createNote(value.split("\n")[0].slice(0, 50), value, mode, false);
    if (draft.capture === original) this.$("capture").value = draft.capture = "";
    this.hidePanels();
    this.toast("已保存至 " + (mode.startsWith("dir:") ? mode.slice(4) : mode));
    this.refresh();
  }
  changeMode(mode) {
    this.hidePanels();
    if (mode === "理财") {
      this.$("capture").value = this.draft.capture = "";
      return this.finance();
    }
    this.draft.mode = mode;
    this.modeLabel();
    this.$("capture").value = this.draft.capture = this.draft.capture.replace(/^\/\S*\s*/, "");
    this.$("capture").focus();
  }
  keydown(e) {
    if (e.isComposing || e.keyCode === 229 || this.closeGallery) return;
    if (e.key === "Escape") {
      if (!this.dialog.open) {
        if (this.zoomedCard && !this.root.matches(".showNav,.showTimeline") && this.$("modeMenu").hidden) {
          this.zoomPaper(this.zoomedCard);
        } else this.hidePanels();
      }
      e.stopPropagation();
      return;
    }
    if (this.dialog.open) {
      e.stopPropagation();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      e.stopPropagation();
      this.search();
      return;
    }
    if (e.key === "Enter" && ["capture", "mood"].includes(e.target.id)) {
      e.preventDefault();
      e.stopPropagation();
      const name = e.target.id;
      if (name === "capture" && (e.metaKey || e.ctrlKey)) {
        void this.action("newNote");
        return;
      }
      void this.action(name);
    } else if (e.key === "/" && !e.target.matches("textarea,input,select")) {
      e.preventDefault();
      this.$("capture").focus();
      this.modes();
    }
  }
  click(e) {
    if (!e.target.closest(".capture")) this.$("modeMenu").hidden = true;
    const el = e.target.closest("[data-action]");
    if (el?.dataset.action === "trendPause" && e.detail) el.blur();
    if (el && !el.disabled) void this.action(el.dataset.action, el.dataset.id || "", el);
  }
  async action(name, id = "", el) {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      await this.run(async () => {
        switch (name) {
          case "close":
            return this.close();
          case "zoomPaper":
            return this.zoomPaper(Number(id));
          case "home":
            this.hidePanels();
            if (this.page) return this.view.go("home");
            if (this.zoomedCard) this.zoomPaper(this.zoomedCard);
            return;
          case "manageShelf":
            this.hidePanels();
            return this.view.openModuleManager();
          case "activityRail": {
            const open = this.$("timeline").classList.toggle("detailed");
            el.setAttribute("aria-pressed", String(open));
            el.querySelector("span").textContent = open ? "返回今日记录" : "近期动态与今日时间轴";
            return this.view.showDeskActivity(open);
          }
          case "timeline":
            return this.togglePanel(false);
          case "nav":
            return this.togglePanel(true);
          case "schedule":
            return openSchedule(this);
          case "calPrev":
          case "calNext":
          case "calToday":
            return this.changeMonth(name);
          case "calDay":
            return openSchedule(this, id);
          case "moduleDetail":
          case "moduleReset":
            this.moduleSelection = name === "moduleReset" ? "" : id;
            this.moduleLimit = MODULE_BATCH;
            return this.paintModules(true);
          case "moduleMore":
            this.moduleLimit += MODULE_BATCH;
            return this.paintModules(true);
          case "photo":
            return this.photos();
          case "finance":
            return this.finance();
          case "modes":
            if (this.$("modeMenu").hidden) return this.modes();
            this.$("modeMenu").hidden = true;
            return;
          case "mode":
            return this.changeMode(id);
          case "capture":
            return this.capture();
          case "sun":
            return this.commit((s) => {
              s.sun = !s.sun;
            });
          case "wind":
            return this.commit((s) => {
              s.wind = !s.wind;
            });
          case "start":
          case "reset":
            return this.commit((s) => timerAction(s, name));
          case "energy":
            return this.commit((s) => {
              s.energy[this.day] = Number(id);
            });
          case "mood": {
            const value = this.draft.mood.trim();
            if (!value) return;
            await this.commit((s) => addEvent(s, value, "日常"));
            this.$("mood").value = this.draft.mood = "";
            return;
          }
          case "history":
            return this.modal("全部记录", timeline(this, true), true);
          case "inkRange": {
            if (!["today", "week"].includes(id)) return;
            this.inkRange = id;
            this.inkSelection = "";
            this.inkLimit = BATCH_SIZE;
            const area = this.dialog.open ? this.$("modalContent") : this.cards.get(11);
            this.paintActivity();
            this.board();
            area?.querySelector(`[data-action="inkRange"][data-id="${id}"]`)?.focus({ preventScroll: true });
            return;
          }
          case "inkReset":
          case "inkDetail":
            this.inkSelection = name === "inkReset" ? "" : id;
            this.inkLimit = BATCH_SIZE;
            this.paintActivity(true);
            return;
          case "inkMore":
            this.inkLimit += BATCH_SIZE;
            this.paintActivity(true);
            return;
          case "treeFile": {
            const file = treeFile(this.view, id);
            if (!file) return this.toast("文件已移动或不可用");
            if (this.view._embeddedNotePath === file.path) return this.hidePanels();
            if (file.extension !== "md") return this.plugin.openNativeFile(file);
            return this.view.openFile(file);
          }
          case "openFolder":
          case "toggleFolder": {
            const mod = folderNode(this.view, id) && this.view.moduleForFolder(id);
            if (!mod) return this.toast("文件夹已移动或不可用");
            const key = mod.id || mod.module || mod.name;
            if (name === "openFolder") {
              this.expanded.add(key);
              return this.view.go(key);
            }
            if (this.expanded.has(key)) this.expanded.delete(key);
            else this.expanded.add(key);
            this.nav();
            const toggle = [...this.$("groups").querySelectorAll('[data-action="toggleFolder"]')].find((b) => b.dataset.id === id);
            toggle?.focus({ preventScroll: true });
            if (toggle) this.revealRow(toggle.closest(".treeRow"), this.expanded.has(key));
            return;
          }
          case "shelfFocus":
            return this.toggleShelfFocus();
          case "bindings":
            this.close();
            this.hidePanels();
            return this.plugin.openFolderBindings();
          case "module":
          case "inbox":
          case "notes":
          case "canvas":
          case "social":
          case "journal":
            this.close();
            return this.view.go(name === "module" ? id : name);
          case "settings":
            this.close();
            return this.view.openSettings();
          case "assistant":
            this.close();
            this.plugin.mascot?.openDeskChat();
            return;
          default:
            return this.handle(name, id, el);
        }
      });
    } finally {
      this.busy = false;
    }
  }
}

function ideaKey(c) {
  let hash = 0;
  for (const ch of [c.file.path, c.date, c.time, c.id || c.text].join("|"))
    hash = (Math.imul(31, hash) + ch.charCodeAt(0)) | 0;
  return String(hash >>> 0);
}
function ideaRank(c, day) {
  return (c.tags.includes("灵感") ? 2 : 0) + (daysFrom(c.date, day) <= -7 ? 1 : 0);
}
function dailyIdea(ideas, day) {
  if (!ideas.length) return null;
  const rank = ideaRank(ideas[0], day);
  const pool = ideas.filter((c) => ideaRank(c, day) === rank);
  return pool[Math.floor(Date.parse(day) / 86400000) % pool.length];
}
module.exports = { SunDesk, ideaKey, ideaRank, dailyIdea };
