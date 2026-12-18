const { deskTemplate, Art } = require("./helm-desk-art.js");
const { createDeskWind } = require("./helm-desk-wind.js");
const { openInvestmentJournal, isReviewDue } = require("./helm-investment-journal.js");
const { mountPhotoWall } = require("./helm-photo-wall.js");
const { openSchedule } = require("./helm-desk-schedule.js");
const {
  THEMES,
  localDay,
  daysFrom,
  visibleNote,
  eligiblePath,
  viewData,
  excluded,
  inside,
  packRows,
  columnCount,
  radar,
  timerAction,
  addEvent
} = require("./helm-desk-model.js");
const { todoScan, resolveTaskRef } = require("./helm-tasks.js");
const { icon, btn, mini, span, small, escape, timeline, paper } = require("./helm-desk-ui.js");
const { DeskDialogs } = require("./helm-desk-dialogs.js");
const styles = require("../build/helm-desk.css");

const modes = ["灵感", "待办", "等待反馈", "科研", "工作", "理财", "日常", "收集箱"];
const commands = { t: "待办", w: "等待反馈", r: "科研", f: "理财", i: "收集箱", s: "灵感" };
const themeKeys = ["warm", "gallery", "retro", "green"];

function replaceContent(el, html) {
  if (el.deskHTML === html) return;
  el.innerHTML = html;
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
    this.ideas = [];
    this.doc = {};
    this.cards = new Map();
    this.epoch = 0;
    this.data = viewData(this.plugin, this.store.state);
    this.draft = view.deskDraft ||= { mode: "灵感", capture: "", mood: "" };
  }
  mount(host) {
    this.host = host;
    this.shadow = host.attachShadow({ mode: "open" });
    this.win = host.ownerDocument.defaultView;
    const style = host.ownerDocument.createElement("style");
    style.textContent = styles;
    this.shadow.append(style);
    this.root = host.ownerDocument.createElement("div");
    this.root.className = "desk";
    this.root.innerHTML = deskTemplate.replace(
      '<span><i data-icon="image">',
      Art.landscape.replaceAll("mist", "coverMist") + '<span><i data-icon="image">'
    );
    this.shadow.append(this.root);
    this.$ = (id) => this.shadow.getElementById(id);
    this.shadow.querySelectorAll("[data-icon]").forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
    this.dialog = this.$("modal");
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.close();
    });
    this.wind = createDeskWind(this.shadow);
    this.$("capture").value = this.draft.capture;
    this.$("mood").value = this.draft.mood;
    this.modeLabel();
    this.$("timeline")
      .querySelector(".archive")
      .insertAdjacentHTML("beforebegin", mini("schedule", "今日排期", "", "mini scheduleLink"));
    this.$("scrim").onclick = () => this.hidePanels();
    this.root.addEventListener("click", (e) => this.click(e));
    this.root.addEventListener("keydown", (e) => this.keydown(e));
    this.$("capture").oninput = (e) => {
      const value = e.target.value;
      if (/^\/f(?:\s|$)/.test(value) && value.length > 2) {
        e.target.value = this.draft.capture = "";
        this.$("modeMenu").hidden = true;
        this.finance();
        return;
      }
      this.draft.capture = value;
      if (value.startsWith("/")) this.modes();
      else this.$("modeMenu").hidden = true;
    };
    this.$("mood").oninput = (e) => (this.draft.mood = e.target.value);
    this.$("mdImport").onchange = (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      void this.run(() => this.importNotes(files));
    };
    this.unsubscribe = this.store.subscribe(() => this.refresh());
    this.resize = new this.win.ResizeObserver(() => {
      const cols = columnCount(this.$("surface").clientWidth);
      if (this.columns !== cols) this.board();
      if (this.outerWidth !== host.clientWidth) {
        this.outerWidth = host.clientWidth;
        this.hidePanels();
      }
    });
    this.resize.observe(host);
    if (this.win.IntersectionObserver) {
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
    this.motion = this.win.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.onMotion = () => this.paint();
    this.motion?.addEventListener?.("change", this.onMotion);
    this.clock = this.win.setInterval(() => this.renderTimer(), 1000);
    this.refresh();
  }
  destroy() {
    this.disposed = true;
    this.epoch++;
    this.unsubscribe?.();
    this.resize?.disconnect();
    this.visibility?.disconnect();
    this.motion?.removeEventListener?.("change", this.onMotion);
    this.wind?.destroy();
    this.closeGallery?.();
    this.win.clearInterval(this.clock);
    this.win.clearTimeout(this.notice);
    if (this.dialog?.open) this.dialog.close();
    this.cards.clear();
  }
  title(path) {
    return this.app.vault.getAbstractFileByPath(path)?.basename || "笔记已移动";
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
    el.innerHTML = body;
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
  refresh() {
    if (!this.active) return;
    if (this.day !== localDay()) {
      this.choice = "";
      this.focus = null;
      this.tasks = [];
      this.close();
    }
    this.day = localDay();
    this.data = viewData(this.plugin, this.store.state);
    if (this.idea && !eligiblePath(this.plugin, this.idea.file.path)) this.idea = null;
    if (this.focus && !eligiblePath(this.plugin, this.focus.path)) this.focus = null;
    if (this.doc.exists && !eligiblePath(this.plugin, this.doc.path)) {
      this.tasks = [];
      this.items = [];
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
      if (f?.day === this.day && eligiblePath(this.plugin, f.path)) {
        const source =
          f.path === doc.path
            ? doc.text
            : await this.app.vault.cachedRead(this.app.vault.getAbstractFileByPath(f.path));
        const item = f.ref ? resolveTaskRef(source, f.ref) : f;
        if (item && eligiblePath(this.plugin, f.path)) focus = { ...item, ref: f.ref, path: f.path };
      }
      if (!this.active || seq !== this.epoch) return;
      this.doc = doc.exists && !eligiblePath(this.plugin, doc.path) ? { ...doc, text: "", blocked: true } : doc;
      this.data.waiting = this.data.waiting.map((w) => ({ ...w, text: this.waitingText(w, this.doc) }));
      this.items = todoScan(this.doc.text || "").flatMap((section) => section.items);
      this.tasks = this.items.filter((t) => t.day === this.day);
      this.focus = focus;
      this.brokenFocus = !focus && f?.day === this.day;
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
    this.root.classList.toggle("overcast", !s.sun);
    const wind = s.wind && !this.motion?.matches;
    this.root.classList.toggle("wind-on", wind);
    this.$("sunlight").setAttribute("aria-pressed", String(s.sun));
    this.$("breeze").setAttribute("aria-pressed", String(wind));
    this.$("breeze").querySelector("span").textContent = s.gust ? "阵风" : "微风";
    this.wind.strength(wind ? (s.gust ? 1.46 : 1) : 0);
    this.$("paletteDots").className = "colors " + themeKeys[THEMES.indexOf(s.theme)];
    this.$("paletteDots").innerHTML = "<i></i><i></i><i></i>";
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
    this.nav();
    this.board();
  }
  nav() {
    const link = (a, title, i, id = "", badge = "") =>
      btn(
        a,
        (i ? icon(i) : '<i class="dot" style="--dot:#688b76"></i>') + span(title) + (badge ? small(badge) : ""),
        id,
        "navLink" + (a === "home" ? " selected" : "")
      );
    const section = (cn, en, body) => `<div class="navgroup"><h3>${cn} <span>${en}</span></h3>${body}</div>`;
    const modules = this.view.getModules().filter((m) => !excluded(this.plugin, this.view.moduleTargetFolder(m)));
    const moduleLink = (m) => link("module", m.name || m.folder || m.module, "", m.id || m.module || m.name);
    const domains = ["科研", "工作", "日常"].map((domain) => {
      const mod = modules.find((m) => (m.name || m.folder) === domain);
      return mod ? moduleLink(mod) : link("domain", domain, "", domain);
    });
    domains.splice(2, 0, link("finance", "理财", "finance", "", isReviewDue(this.plugin) ? "有待复盘" : ""));
    const others = modules.filter((m) => !["科研", "工作", "日常"].includes(m.name || m.folder)).map(moduleLink);
    const rhythm =
      link("home", "首页挂墙", "grid") + link("inbox", "收集箱", "inbox") + link("history", "复盘与罗盘", "compass");
    const studio =
      link("notes", "灵感库", "bulb") +
      link("canvas", "画布", "canvas") +
      link("templates", "模板箱", "template") +
      link("more", "更多工具", "settings");
    replaceContent(
      this.$("groups"),
      section("节律", "RHYTHM", rhythm) +
        section("领域", "DOMAINS", domains.concat(others).join("")) +
        section("工坊", "STUDIO", studio)
    );
  }
  board() {
    if (this.$("shell").hidden || this.offscreen) return;
    const board = this.$("board");
    const columns = (this.columns = columnCount(this.$("surface").clientWidth));
    const rows = packRows(this.data.layout, columns);
    const shape = JSON.stringify([columns, this.data.layout, this.data.rope]);
    if (this.shape !== shape) {
      this.shape = shape;
      this.cards.clear();
      board.dataset.cols = columns;
      board.style.setProperty("--rows", rows.length);
      board.innerHTML = rows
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
        .join("");
      for (const card of this.data.layout) this.cards.set(card.id, board.querySelector(".c" + card.id + " .paper"));
      this.wind.attach();
    }
    for (const card of this.data.layout) {
      const el = this.cards.get(card.id);
      const html = paper(this, card);
      if (el.deskHTML === html) continue;
      const tmp = this.host.ownerDocument.createElement("template");
      tmp.innerHTML = html;
      const parts = tmp.content.children;
      el.setAttribute("aria-label", parts[1].querySelector("h2").textContent);
      for (let i = 0; i < 4; i++) replaceContent(el.children[i], parts[i].innerHTML);
      el.deskHTML = html;
    }
    this.renderTimer();
  }
  renderTimer() {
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
  togglePanel(nav) {
    const id = nav ? "Nav" : "Timeline";
    const open = this.root.classList.contains("show" + id);
    this.hidePanels();
    if (this.host.clientWidth <= (nav ? 1000 : 1220)) {
      this.root.classList.toggle("show" + id, !open);
      this.$("scrim").hidden = open;
    } else this.root.classList.toggle("no" + id);
  }
  photos() {
    if (this.closeGallery) return;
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
      onClose: () => {
        this.closeGallery?.();
        this.closeGallery = null;
        container.hidden = true;
        this.$("shell").hidden = false;
        this.shape = null;
        this.refresh();
      }
    });
  }
  finance() {
    this.close();
    this.hidePanels();
    openInvestmentJournal(this.plugin, () => this.store.notify());
  }
  modes() {
    const menu = this.$("modeMenu");
    menu.innerHTML = modes
      .map((m) =>
        btn(
          "mode",
          span(m) +
            small(
              Object.keys(commands)
                .filter((k) => commands[k] === m)
                .map((k) => "/" + k)
                .join("")
            ),
          m,
          m === this.draft.mode ? "chosen" : ""
        )
      )
      .join("");
    menu.hidden = false;
  }
  modeLabel() {
    const mode = this.draft.mode;
    this.$("modeBtn").innerHTML = icon(mode === "灵感" ? "spark" : "tag") + escape(mode) + icon("down");
    this.$("capture").placeholder = mode === "灵感" ? "随手记灵感，输入 / 使用指令" : "记录" + mode + "，回车保存";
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
    } else if (mode === "灵感") await this.saveIdea(value);
    else if (mode === "等待反馈") await this.addWaiting(value);
    else await this.createNote(value.split("\n")[0].slice(0, 50), value, mode, false);
    if (draft.capture === original) this.$("capture").value = draft.capture = "";
    this.hidePanels();
    this.toast("已保存至" + mode);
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
    if (e.isComposing || this.closeGallery) return;
    if (e.key === "Escape") {
      if (!this.dialog.open) this.hidePanels();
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
          case "home":
            this.hidePanels();
            this.$("surface").scrollTop = 0;
            return;
          case "timeline":
            return this.togglePanel(false);
          case "nav":
            return this.togglePanel(true);
          case "schedule":
            return openSchedule(this);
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
          case "module":
          case "inbox":
          case "notes":
          case "canvas":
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
