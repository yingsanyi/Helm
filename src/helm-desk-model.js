const { isAiExcludedSource } = require("./privacy-boundary.js");
const { createId } = require("./id-utils.js");

const { HELM_THEMES, getHelmTheme } = require("./helm-themes.js");
const THEMES = HELM_THEMES.map((theme) => theme.name);
const ROPES = ["棉绳", "织带", "滚珠链", "皮绳"];
const PHASES = ["构思", "实验", "撰写", "审稿", "完成"];
const SESSION = 25 * 60 * 1000;
const FIFTH_CARDS = { low: "低空前沿", finance: "理财微瞰与决策" };
const SIXTH_CARDS = { modules: "模块分布", calendar: "月历", recent: "继续编辑", curve: "笔记活动曲线" };
const pad = (value) => String(value).padStart(2, "0");

function localDay(now = Date.now(), delta = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() + delta);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}

function daysFrom(date, today = localDay()) {
  return Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
}

function radar(state, today = localDay()) {
  const projects = state.projects.filter((p) => p.phase < 4 && p.deadline && daysFrom(p.deadline, today) <= 14);
  const waiting = state.waiting.filter((w) => !w.closed && daysFrom(w.since, today) <= -5);
  return { projects, waiting, count: projects.length + waiting.length };
}

function columnCount(width) {
  return width >= 836 ? 3 : width >= 595 ? 2 : 1;
}

function defaultLayout() {
  return [1, 2, 3, 4, 5, 6].map((id) => ({ id, size: "M" }));
}

function normalizeLayout(value) {
  if (!Array.isArray(value)) return defaultLayout();
  const seen = new Set();
  for (const row of value) {
    if (
      !Number.isInteger(row?.id) ||
      row.id < 1 ||
      row.id > 6 ||
      seen.has(row.id) ||
      !["S", "M", "L"].includes(row.size)
    )
      return defaultLayout();
    seen.add(row.id);
  }
  return [{ id: 1, size: "M" }, ...value.filter((row) => row.id !== 1).map(({ id, size }) => ({ id, size }))];
}

// M matches the supplied three-across layout. A large card can span two slots.
function packRows(layout, columns) {
  const rows = [];
  let used = 0;
  for (const card of layout) {
    const span = card.size === "L" && columns > 1 ? 2 : 1;
    if (!used || used + span > columns) {
      rows.push([]);
      used = 0;
    }
    rows.at(-1).push({ ...card, col: used, span });
    used += span;
  }
  return rows;
}

function inside(path, dir) {
  if (!dir || !path || typeof dir !== "string" || typeof path !== "string") return false;
  const base = dir.replace(/^\/+|\/+$/g, "").toLowerCase();
  const value = path.toLowerCase();
  return value === base || value.startsWith(base + "/");
}

function excluded(plugin, path) {
  const s = plugin.settings;
  return (
    !path ||
    typeof path !== "string" ||
    path.split("/").some((part) => part.startsWith(".")) ||
    inside(path, s.sunPhotoFolder) ||
    inside(path, s.secureJournalFolder) ||
    (s.privacy?.excludedFolders || []).some((dir) => inside(path, dir))
  );
}

function visibleNote(plugin, file) {
  if (!file || file.extension !== "md" || excluded(plugin, file.path)) return false;
  const meta = plugin.app.metadataCache.getFileCache(file);
  return !isAiExcludedSource(file.path, meta?.frontmatter, [], !!meta);
}

function eligiblePath(plugin, path) {
  return typeof path === "string" && !!path && visibleNote(plugin, plugin.app.vault.getAbstractFileByPath(path));
}

// A temporary index rebuild hides source data without removing its associations.
function shouldForget(plugin, file) {
  if (!file) return false;
  if (excluded(plugin, file.path)) return true;
  if (file.extension !== "md") return false;
  const meta = plugin.app.metadataCache.getFileCache(file);
  return !!meta && isAiExcludedSource(file.path, meta.frontmatter, [], true);
}

function deskData(raw, reduced = false) {
  const v = raw?.version === 1 ? raw : {};
  const list = (k) =>
    Array.isArray(v[k]) ? v[k].filter((o) => o && typeof o === "object" && !Array.isArray(o)) : [];
  return {
    version: 1,
    theme: getHelmTheme(v.theme).name,
    rope: ROPES.includes(v.rope) ? v.rope : ROPES[0],
    sun: v.sun !== false,
    wind: !reduced && v.wind !== false,
    gust: !!v.gust,
    layout: normalizeLayout(v.layout),
    thirdCard: v.thirdCard === "books" ? "books" : "trends",
    fifthCard: v.fifthCard === "finance" ? "finance" : "low",
    trendPaused: v.trendPaused === true,
    sixthCard: Object.hasOwn(SIXTH_CARDS, v.sixthCard) ? v.sixthCard : "modules",
    recent: list("recent")
      .filter((r) => Number.isFinite(r.at))
      .slice(0, 32),
    projects: list("projects").filter((p) => Number.isInteger(p.phase) && !!PHASES[p.phase]),
    books: list("books").slice(0, 3),
    waiting: list("waiting").filter((w) => typeof w.due === "string" && typeof w.since === "string"),
    events: list("events")
      .filter((e) => Number.isFinite(e.at) && typeof e.text === "string")
      .slice(0, 1200),
    energy: { ...v.energy },
    ideas: { ...v.ideas },
    focus: v.focus && typeof v.focus.day === "string" ? v.focus : null,
    timer:
      Number.isFinite(v.timer?.remaining) && v.timer.remaining > 0 && v.timer.remaining <= SESSION
        ? { remaining: v.timer.remaining, end: Number.isFinite(v.timer.end) ? v.timer.end : 0 }
        : { remaining: SESSION, end: 0 }
  };
}

function addEvent(state, text, type = "日常", path = "", now = Date.now()) {
  state.events.unshift({ text, type, path, at: now });
  state.events = state.events.slice(0, 1200);
}

function timerAction(state, action, now = Date.now()) {
  const t = state.timer;
  if (t.end && now >= t.end) {
    addEvent(state, "完成一次 25 分钟专注", "专注", "", t.end);
    t.remaining = SESSION;
    t.end = 0;
    return true;
  }
  if (action === "tick") return false;
  if (action === "reset") {
    t.remaining = SESSION;
    t.end = 0;
  } else if (t.end) {
    t.remaining = Math.min(SESSION, t.end - now);
    t.end = 0;
  } else t.end = now + t.remaining;
  return true;
}

function recordAccess(state, path, now = Date.now()) {
  if (state.recent[0]?.path === path && now - state.recent[0].at < 1200) return false;
  state.recent = [{ path, at: now }, ...state.recent.filter((r) => r.path !== path)].slice(0, 32);
  addEvent(state, "打开笔记", "笔记", path, now);
  return true;
}

function remap(state, oldPath, newPath) {
  let changed = false;
  const map = (record) => {
    if (!record?.path || !(record.path === oldPath || record.path.startsWith(oldPath + "/"))) return true;
    changed = true;
    if (!newPath) return false;
    record.path = newPath + record.path.slice(oldPath.length);
    return true;
  };
  for (const key of ["recent", "projects", "books", "waiting", "events"]) state[key] = state[key].filter(map);
  if (!map(state.focus)) state.focus = null;
  return changed;
}

function readingWeek(state, today = localDay()) {
  const dow = new Date(today + "T12:00:00").getDay();
  const first = localDay(today + "T12:00:00", -((dow + 6) % 7));
  const items = state.events.filter((e) => e.type === "阅读" && localDay(e.at) >= first && localDay(e.at) <= today);
  return {
    count: new Set(items.map((e) => e.path)).size,
    minutes: items.reduce((sum, e) => sum + (Number(e.minutes) || 0), 0),
    items
  };
}

function viewData(plugin, state) {
  const check = (row) => !row.path || eligiblePath(plugin, row.path);
  return {
    ...state,
    recent: state.recent.filter((r) => eligiblePath(plugin, r.path)),
    projects: state.projects.filter((r) => eligiblePath(plugin, r.path)),
    books: state.books.filter((r) => eligiblePath(plugin, r.path)),
    waiting: state.waiting.filter(check),
    events: state.events.filter(check),
    focus: state.focus && check(state.focus) ? state.focus : null
  };
}

// One store per plugin, shared by split panes. Only committed user actions write.
class DeskStore {
  constructor(plugin, reduced = false) {
    this.plugin = plugin;
    const saved = plugin.hostData;
    this.state = deskData(saved?.sunDesk, reduced);
    if (!saved?.sunDesk?.theme) this.state.theme = getHelmTheme(saved?.theme).name;
    this.listeners = new Set();
    this.day = localDay();
    this.tail = Promise.resolve();
  }
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  notify() {
    for (const fn of this.listeners) fn();
  }
  change(mutator) {
    const operation = this.tail.then(async () => {
      const next = JSON.parse(JSON.stringify(this.state));
      if (mutator(next) === false) return false;
      const data = await this.plugin.readHostData();
      const old = data.sunDesk;
      if (old?.version != null && old.version !== 1) {
        throw Object.assign(new Error("Unsupported desk version"), {
          deskMessage: "检测到其他版本的工作台配置，旧数据已保留。"
        });
      }
      // Keep both settings in the same write. A split pane never sees an
      // uncommitted palette, even when a later preference write is queued.
      const previousTheme = data.theme;
      const theme = getHelmTheme(next.theme);
      next.theme = theme.name;
      data.sunDesk = next;
      data.theme = theme.id;
      try {
        await this.plugin.writeHostData();
      } catch (error) {
        data.sunDesk = old;
        if (previousTheme === undefined) delete data.theme;
        else data.theme = previousTheme;
        throw error;
      }
      this.state = next;
      this.notify();
      return true;
    });
    this.tail = operation.catch(() => {});
    return operation;
  }
  tick() {
    const today = localDay();
    if (this.day !== today) {
      this.day = today;
      this.notify();
    }
    if (this.state.timer.end && this.state.timer.end <= Date.now()) return this.change((s) => timerAction(s, "tick"));
  }
  access(file) {
    if (!visibleNote(this.plugin, file)) return;
    const path = file.path;
    return this.change((s) => eligiblePath(this.plugin, path) && recordAccess(s, path));
  }
  moved(from, to = "") {
    if (!from) return;
    return this.change((s) => remap(s, from, to && !excluded(this.plugin, to) ? to : ""));
  }
  prune() {
    const paths = new Set();
    for (const k of ["recent", "events", "waiting", "books", "projects"])
      for (const r of this.state[k]) if (r.path) paths.add(r.path);
    if (this.state.focus?.path) paths.add(this.state.focus.path);
    const invalid = [...paths].filter((p) =>
      shouldForget(this.plugin, this.plugin.app.vault.getAbstractFileByPath(p))
    );
    if (invalid.length)
      return this.change((s) => {
        for (const path of invalid) remap(s, path, "");
      });
  }
}

function newItem(fields) {
  return { id: createId("desk"), ...fields };
}

module.exports = {
  THEMES,
  FIFTH_CARDS,
  SIXTH_CARDS,
  ROPES,
  PHASES,
  SESSION,
  localDay,
  daysFrom,
  radar,
  columnCount,
  defaultLayout,
  normalizeLayout,
  packRows,
  inside,
  excluded,
  visibleNote,
  eligiblePath,
  shouldForget,
  deskData,
  addEvent,
  timerAction,
  recordAccess,
  remap,
  readingWeek,
  viewData,
  DeskStore,
  newItem
};
