/* =====================================================================
   Helm · 整体视图右侧时间线（动态 + 今日双模式）
   1. 纯函数引擎（可完整单元测试）：
      - 配置标准化、自动避让判定（内嵌笔记 / 拾光 / 画布 / 预览自动让出空间）
      - 全库动态聚合与按日分组（严格遵守 Helm 隐私隔离，绝不读取加密/排除目录）
      - 今日时间块自然输入解析（如 "19:30 整理专利附图" / "14:00-15:30 评审"）
      - 本地时间块存储（timeline-schedule.json）增删改查与当前时刻线位置计算
   2. UI 控制器 HelmTimelinePanel：
      - 与左侧 .cl-nav 完全对称的浮起圆角右侧面板，支持一键折叠与拖拽调宽
      - 「动态」模式：按日聚合笔记 / 待办 / 速记卡片 / 画布，支持筛选与点击直达
      - 「今日」模式：按小时排布今日时间块、实时“现在”红/绿指示线、一键将待办排入时间轴
   ===================================================================== */

const { Notice, setIcon } = require("obsidian");
const { UNDATED, isTaskFileAllowed, makeTaskRef, todoToggleLine } = require("./helm-tasks.js");

const SCHEDULE_FILE_NAME = "timeline-schedule.json";
const MAX_STORED_DAYS = 120;
const MAX_BLOCKS_PER_DAY = 80;
const schedules = new WeakMap();

const TIMELINE_MODES = ["activity", "today"];
const TIMELINE_FILTERS = [
  { id: "all", label: "全部" },
  { id: "note", label: "笔记" },
  { id: "todo", label: "待办" },
  { id: "card", label: "卡片" },
  { id: "board", label: "画布" }
];

const TIMELINE_CATEGORIES = [
  { id: "focus", label: "专注" },
  { id: "meeting", label: "日程" },
  { id: "idea", label: "灵感" },
  { id: "life", label: "生活" }
];

const DEFAULT_TIMELINE_SETTINGS = {
  collapsed: false,
  width: 276,
  mode: "activity",
  filter: "all"
};

const WEEKDAYS_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/* ---------------- 基础日期与配置纯函数 ---------------- */

function pad2(n) {
  return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(2, "0");
}

function formatDayKey(input) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
  }
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function parseDayKeyToDate(dayKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || "").trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function shiftDayKey(dayKey, deltaDays) {
  const base = parseDayKeyToDate(dayKey) || new Date();
  base.setHours(0, 0, 0, 0);
  base.setDate(base.getDate() + (Number(deltaDays) || 0));
  return formatDayKey(base);
}

function formatTimeHM(input) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  if (Number.isNaN(d.getTime())) return "00:00";
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

function formatDayBanner(dayKey, nowInput) {
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
  const todayKey = formatDayKey(now);
  const yestKey = shiftDayKey(todayKey, -1);
  const tomKey = shiftDayKey(todayKey, 1);
  const d = parseDayKeyToDate(dayKey);
  if (!d) return { primary: String(dayKey || "近期"), secondary: "", isToday: false };
  const md = (d.getMonth() + 1) + "月" + d.getDate() + "日";
  const wk = WEEKDAYS_CN[d.getDay()] || "";
  if (dayKey === todayKey) return { primary: "今天", secondary: md + " · " + wk, isToday: true };
  if (dayKey === yestKey) return { primary: "昨天", secondary: md + " · " + wk, isToday: false };
  if (dayKey === tomKey) return { primary: "明天", secondary: md + " · " + wk, isToday: false };
  const yearPrefix = d.getFullYear() !== now.getFullYear() ? d.getFullYear() + "年" : "";
  return { primary: yearPrefix + md, secondary: wk, isToday: false };
}

function normalizeTimelineSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const widthNum = Number(src.width);
  const width = Number.isFinite(widthNum)
    ? Math.max(228, Math.min(380, Math.round(widthNum)))
    : DEFAULT_TIMELINE_SETTINGS.width;
  const mode = TIMELINE_MODES.includes(src.mode) ? src.mode : DEFAULT_TIMELINE_SETTINGS.mode;
  const validFilters = TIMELINE_FILTERS.map((f) => f.id);
  const filter = validFilters.includes(src.filter) ? src.filter : DEFAULT_TIMELINE_SETTINGS.filter;
  return {
    collapsed: Boolean(src.collapsed),
    width,
    mode,
    filter
  };
}

/**
 * 判定当前工作台状态是否应当自动避让右侧时间线，确保写作 / 画布 / 私密空间享有全宽画布。
 */
function shouldAutoHideTimeline(state) {
  const s = state && typeof state === "object" ? state : {};
  if (s.hasEmbeddedNote) return true;
  if (s.hasOfficePreview) return true;
  const active = String(s.active || "home");
  if (active === "journal" || active === "canvas") return true;
  return false;
}

/* ---------------- 时间块解析与本地存储纯函数 ---------------- */

function parseTimeToMinutes(raw) {
  const m = /^(\d{1,2})[:：](\d{1,2})$/.exec(String(raw || "").trim());
  if (!m) return -1;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min)) return -1;
  if (h < 0 || h > 23 || min < 0 || min > 59) return -1;
  return h * 60 + min;
}

function formatMinutesToTime(totalMin) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(Number(totalMin) || 0)));
  return pad2(Math.floor(clamped / 60)) + ":" + pad2(clamped % 60);
}

function suggestNextTimeSlot(nowInput) {
  const d = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
  const mins = d.getHours() * 60 + d.getMinutes();
  const next = Math.min(23 * 60 + 30, Math.ceil((mins + 1) / 30) * 30);
  return formatMinutesToTime(next);
}

function normalizeTimeSlot(raw, fallbackTime) {
  const mins = parseTimeToMinutes(raw);
  if (mins >= 0) return formatMinutesToTime(mins);
  const fbMins = parseTimeToMinutes(fallbackTime);
  if (fbMins >= 0) return formatMinutesToTime(fbMins);
  return suggestNextTimeSlot(new Date());
}

/**
 * 支持快捷输入：
 * - "19:30 整理专利附图" -> startTime: "19:30", endTime: "", title: "整理专利附图"
 * - "14:00-15:30 组会评审" -> startTime: "14:00", endTime: "15:30", title: "组会评审"
 * - "写周报" -> startTime: defaultStartTime, endTime: "", title: "写周报"
 */
function parseQuickScheduleInput(rawText, defaultStartTime) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  const fallback = normalizeTimeSlot(defaultStartTime, "09:00");
  const rangeRe = /^(\d{1,2}[:：]\d{1,2})\s*[-–—~～至]\s*(\d{1,2}[:：]\d{1,2})\s+(.+)$/;
  const rangeMatch = rangeRe.exec(text);
  if (rangeMatch) {
    const startMin = parseTimeToMinutes(rangeMatch[1]);
    const endMin = parseTimeToMinutes(rangeMatch[2]);
    if (startMin >= 0 && endMin >= 0) {
      return {
        startTime: formatMinutesToTime(startMin),
        endTime: endMin > startMin ? formatMinutesToTime(endMin) : "",
        title: rangeMatch[3].trim().slice(0, 120)
      };
    }
  }
  const singleRe = /^(\d{1,2}[:：]\d{1,2})\s+(.+)$/;
  const singleMatch = singleRe.exec(text);
  if (singleMatch) {
    const startMin = parseTimeToMinutes(singleMatch[1]);
    if (startMin >= 0) {
      return {
        startTime: formatMinutesToTime(startMin),
        endTime: "",
        title: singleMatch[2].trim().slice(0, 120)
      };
    }
  }
  return {
    startTime: fallback,
    endTime: "",
    title: text.slice(0, 120)
  };
}

function normalizeCategory(raw) {
  const id = String(raw || "").trim().toLowerCase();
  return TIMELINE_CATEGORIES.some((c) => c.id === id) ? id : "focus";
}

function sortScheduleBlocks(blocks) {
  return blocks.slice().sort((a, b) => {
    const ma = parseTimeToMinutes(a.startTime);
    const mb = parseTimeToMinutes(b.startTime);
    if (ma !== mb) return ma - mb;
    return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
  });
}

function normalizeScheduleBlock(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim().slice(0, 120);
  if (!title) return null;
  const startTime = normalizeTimeSlot(raw.startTime, "09:00");
  const endMin = parseTimeToMinutes(raw.endTime);
  const startMin = parseTimeToMinutes(startTime);
  const endTime = endMin > startMin ? formatMinutesToTime(endMin) : "";
  const id = String(raw.id || "").trim() || ("tl-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7));
  return {
    id,
    ...(/^[0-9a-f]{16}$/.test(raw.taskKey) ? { taskKey: raw.taskKey } : {}),
    ...(raw.taskDay === UNDATED || /^\d{4}-\d\d-\d\d$/.test(raw.taskDay) ? { taskDay: raw.taskDay } : {}),
    startTime,
    endTime,
    title,
    category: normalizeCategory(raw.category),
    done: Boolean(raw.done),
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now()
  };
}

function normalizeScheduleStore(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawDays = src.days && typeof src.days === "object" ? src.days : {};
  const validKeys = Object.keys(rawDays)
    .filter((k) => Boolean(parseDayKeyToDate(k)))
    .sort()
    .slice(-MAX_STORED_DAYS);
  const days = {};
  for (const key of validKeys) {
    const seen = new Set();
    const list = [];
    for (const item of Array.isArray(rawDays[key]) ? rawDays[key] : []) {
      const norm = normalizeScheduleBlock(item);
      if (!norm || seen.has(norm.id)) continue;
      seen.add(norm.id);
      list.push(norm);
    }
    if (list.length) {
      days[key] = sortScheduleBlocks(list).slice(0, MAX_BLOCKS_PER_DAY);
    }
  }
  return { version: 1, days };
}

function addScheduleBlock(store, dayKey, input) {
  const base = normalizeScheduleStore(store);
  const key = parseDayKeyToDate(dayKey) ? dayKey : formatDayKey(new Date());
  const block = normalizeScheduleBlock(input);
  if (!block) return { store: base, block: null };
  const existing = Array.isArray(base.days[key]) ? base.days[key] : [];
  if (existing.length >= MAX_BLOCKS_PER_DAY || existing.some((item) => item.id === block.id)) {
    return { store: base, block: null };
  }
  if (!existing.length && Object.keys(base.days).length >= MAX_STORED_DAYS && key < Object.keys(base.days)[0]) {
    return { store: base, block: null };
  }
  const nextDays = Object.assign({}, base.days, {
    [key]: sortScheduleBlocks(existing.concat([block])).slice(0, MAX_BLOCKS_PER_DAY)
  });
  return { store: normalizeScheduleStore({ version: 1, days: nextDays }), block };
}

// 旧版只能从当天排入。保留原指纹，跨日排期另记来源日期，避免同名任务互相占用。
function unscheduledTasks(tasks, blocks, day) {
  const keys = new Set(blocks.filter((block) => block.taskKey).map((block) =>
    (block.taskDay || day) + ":" + block.taskKey));
  return tasks.filter((item) => {
    const ref = !item.done && makeTaskRef(item.day ?? day, item);
    return ref?.day && !keys.has(ref.day + ":" + ref.fingerprint);
  });
}

function scheduleTaskDay(task, day) {
  return task.day === UNDATED ? "无日期" : task.day && task.day !== day ? task.day : "今天";
}

function toggleScheduleBlock(store, dayKey, id) {
  const base = normalizeScheduleStore(store);
  const list = base.days[dayKey];
  if (!Array.isArray(list)) return base;
  const nextList = list.map((b) => (b.id === id ? Object.assign({}, b, { done: !b.done }) : b));
  return normalizeScheduleStore({ version: 1, days: Object.assign({}, base.days, { [dayKey]: nextList }) });
}

function updateScheduleBlock(store, dayKey, id, patch) {
  const base = normalizeScheduleStore(store);
  const list = base.days[dayKey];
  if (!Array.isArray(list)) return base;
  const nextList = list
    .map((b) => (b.id === id ? normalizeScheduleBlock(Object.assign({}, b, patch, { id: b.id, createdAt: b.createdAt })) : b))
    .filter(Boolean);
  return normalizeScheduleStore({ version: 1, days: Object.assign({}, base.days, { [dayKey]: nextList }) });
}

function deleteScheduleBlock(store, dayKey, id) {
  const base = normalizeScheduleStore(store);
  const list = base.days[dayKey];
  if (!Array.isArray(list)) return base;
  const nextList = list.filter((b) => b.id !== id);
  const nextDays = Object.assign({}, base.days);
  if (nextList.length) nextDays[dayKey] = nextList;
  else delete nextDays[dayKey];
  return normalizeScheduleStore({ version: 1, days: nextDays });
}

/**
 * 计算实时“现在 HH:mm”指示线在按时间排序的时间块列表中的插入索引（0..blocks.length）。
 */
function computeNowMarkerPosition(blocks, nowMinutes) {
  const list = Array.isArray(blocks) ? blocks : [];
  const target = Math.max(0, Math.min(1439, Number(nowMinutes) || 0));
  for (let i = 0; i < list.length; i += 1) {
    const m = parseTimeToMinutes(list[i] && list[i].startTime);
    if (m > target) return i;
  }
  return list.length;
}

/* ---------------- 全库动态时间线聚合（严格隐私隔离） ---------------- */

function normalizePathSlashes(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function isPrivacySafeTimelinePath(filePath, excludedFolders, secureFolder) {
  const clean = normalizePathSlashes(filePath);
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (lower.startsWith(".obsidian/") || lower.startsWith(".trash/")) return false;
  if (lower.endsWith(".helm-enc") || lower.endsWith(".helm-file-enc") || lower.endsWith(".helm-workspace")) return false;
  const sec = normalizePathSlashes(secureFolder).toLowerCase();
  if (sec && (lower === sec || lower.startsWith(sec + "/"))) return false;
  for (const rawEx of Array.isArray(excludedFolders) ? excludedFolders : []) {
    const ex = normalizePathSlashes(rawEx).toLowerCase();
    if (ex && (lower === ex || lower.startsWith(ex + "/"))) return false;
  }
  return true;
}

function parseCardSortKeyToTs(sortKey, fallbackTs) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(sortKey || "").trim());
  if (!m) return Number(fallbackTs) || Date.now();
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    m[4] ? Number(m[4]) : 12,
    m[5] ? Number(m[5]) : 0,
    0,
    0
  );
  return Number.isNaN(d.getTime()) ? (Number(fallbackTs) || Date.now()) : d.getTime();
}

function folderLabelOf(filePath) {
  const clean = normalizePathSlashes(filePath);
  const idx = clean.lastIndexOf("/");
  if (idx < 0) return "根目录";
  return clean.slice(0, idx);
}

/**
 * 聚合笔记、待办、速记卡片与画布为按日分组的动态时间线。
 */
function buildActivityTimeline(input) {
  const opts = input && typeof input === "object" ? input : {};
  const nowTs = Number.isFinite(Number(opts.nowTs)) ? Number(opts.nowTs) : Date.now();
  const nowDate = new Date(nowTs);
  const filter = String(opts.filter || "all");
  const limit = Math.max(8, Number(opts.limit) || 40);
  const excludedFolders = Array.isArray(opts.excludedFolders) ? opts.excludedFolders : [];
  const secureFolder = String(opts.secureFolder || "");

  const allEvents = [];
  const counts = { all: 0, note: 0, todo: 0, card: 0, board: 0 };

  // 1) 普通 Markdown 笔记
  for (const file of Array.isArray(opts.notes) ? opts.notes : []) {
    if (!file || !file.path) continue;
    if (!isPrivacySafeTimelinePath(file.path, excludedFolders, secureFolder)) continue;
    const ts = Number((file.stat && (file.stat.mtime || file.stat.ctime)) || 0);
    if (!ts) continue;
    counts.note += 1;
    allEvents.push({
      id: "note:" + file.path,
      kind: "note",
      kindLabel: "笔记",
      title: String(file.basename || file.name || file.path).replace(/\.md$/i, ""),
      subtitle: folderLabelOf(file.path),
      timestamp: ts,
      dayKey: formatDayKey(ts),
      timeText: formatTimeHM(ts),
      file
    });
  }

  // 2) 今日/近期待办条目
  for (const td of Array.isArray(opts.todos) ? opts.todos : []) {
    if (!td || !td.text) continue;
    if (td.path && !isPrivacySafeTimelinePath(td.path, excludedFolders, secureFolder)) continue;
    const dayKey = td.day;
    const dayDate = parseDayKeyToDate(dayKey);
    if (!dayDate || formatDayKey(dayDate) !== dayKey) continue;
    // 今日待办排在今天顶部附近便于随时勾选，往日待办落在对应日期
    const isToday = dayKey === formatDayKey(nowDate);
    const ts = Number(td.timestamp) || (isToday ? nowTs - (td.done ? 60000 : 1000) - (Number(td.order) || 0) : dayDate.getTime() + 18 * 3600000 - (Number(td.order) || 0) * 1000);
    counts.todo += 1;
    allEvents.push({
      id: "todo:" + dayKey + ":" + (td.line != null ? td.line : td.text),
      kind: "todo",
      kindLabel: td.done ? "已完成" : "待办",
      title: String(td.text),
      subtitle: td.done ? "待办清单 · 已完成" : "待办清单",
      timestamp: ts,
      dayKey,
      timeText: td.timeText || (isToday ? "今日" : "待办"),
      done: Boolean(td.done),
      todoPath: td.path,
      todoBlockId: td.blockId,
      todoLine: td.line,
      todoDay: dayKey
    });
  }

  // 3) 速记卡片
  for (const card of Array.isArray(opts.cards) ? opts.cards : []) {
    if (!card) continue;
    const cardPath = card.file && card.file.path ? card.file.path : "";
    if (cardPath && !isPrivacySafeTimelinePath(cardPath, excludedFolders, secureFolder)) continue;
    const rawBody = String(card.body || card.preview || card.text || "").replace(/\s+/g, " ").trim();
    if (!rawBody) continue;
    const ts = parseCardSortKeyToTs(card.sortKey, card.file && card.file.stat && card.file.stat.mtime);
    counts.card += 1;
    allEvents.push({
      id: "card:" + (card.id || card.sortKey || rawBody.slice(0, 16)),
      kind: "card",
      kindLabel: "卡片",
      title: rawBody.slice(0, 64),
      subtitle: Array.isArray(card.tags) && card.tags.length ? card.tags.slice(0, 2).map((t) => "#" + String(t).replace(/^#/, "")).join(" ") : "速记卡片",
      timestamp: ts,
      dayKey: formatDayKey(ts),
      timeText: formatTimeHM(ts),
      card
    });
  }

  // 4) 白板画布
  for (const board of Array.isArray(opts.boards) ? opts.boards : []) {
    if (!board || !board.path) continue;
    if (!isPrivacySafeTimelinePath(board.path, excludedFolders, secureFolder)) continue;
    const ts = Number((board.stat && (board.stat.mtime || board.stat.ctime)) || 0);
    if (!ts) continue;
    counts.board += 1;
    allEvents.push({
      id: "board:" + board.path,
      kind: "board",
      kindLabel: "画布",
      title: String(board.basename || board.name || board.path).replace(/\.(?:helm|canvas)$/i, ""),
      subtitle: folderLabelOf(board.path),
      timestamp: ts,
      dayKey: formatDayKey(ts),
      timeText: formatTimeHM(ts),
      file: board
    });
  }

  counts.all = counts.note + counts.todo + counts.card + counts.board;

  const filtered = filter === "all" ? allEvents : allEvents.filter((e) => e.kind === filter);
  filtered.sort((a, b) => b.timestamp - a.timestamp);
  const sliced = filtered.slice(0, limit);

  const groupMap = new Map();
  for (const ev of sliced) {
    if (!groupMap.has(ev.dayKey)) {
      const banner = formatDayBanner(ev.dayKey, nowDate);
      groupMap.set(ev.dayKey, {
        dayKey: ev.dayKey,
        primary: banner.primary,
        secondary: banner.secondary,
        isToday: banner.isToday,
        items: []
      });
    }
    groupMap.get(ev.dayKey).items.push(ev);
  }

  return {
    groups: Array.from(groupMap.values()),
    counts,
    totalCount: filtered.length,
    hasMore: filtered.length > sliced.length
  };
}

/* ---------------- 右侧时间线面板 UI 控制器 ---------------- */

class HelmTimelinePanel {
  constructor(app, plugin, hostView) {
    this.app = app;
    this.plugin = plugin;
    this.hostView = hostView;

    this.railEl = null;
    this.restoreBtnEl = null;
    this.bodyEl = null;
    this.modeBtns = {};
    this.dateBadgeEl = null;

    // 同一个插件的分屏共用排期数据和写入队列。
    this.schedule = schedules.get(plugin) || {
      store: normalizeScheduleStore(null), loaded: false, loading: null, tail: Promise.resolve(), listeners: new Set()
    };
    if (plugin) schedules.set(plugin, this.schedule);
    this.selectedDayKey = formatDayKey(new Date());
    this.selectedCategory = "focus";
    this.activityLimit = 36;
    this.editingBlockId = "";
    this._nowTimer = null;
    this._dragCleanup = null;
    this._renderSeq = 0;
  }

  getSettings() {
    const raw = this.plugin && this.plugin.settings ? this.plugin.settings.timeline : null;
    const norm = normalizeTimelineSettings(raw);
    if (this.plugin && this.plugin.settings) this.plugin.settings.timeline = norm;
    return norm;
  }

  saveSettingsPatch(patch) {
    const next = normalizeTimelineSettings(Object.assign({}, this.getSettings(), patch || {}));
    if (this.plugin && this.plugin.settings) {
      this.plugin.settings.timeline = next;
      if (typeof this.plugin.persistSettings === "function") {
        void this.plugin.persistSettings();
      }
    }
    return next;
  }

  getScheduleFilePath() {
    const manifestDir = this.plugin && this.plugin.manifest && this.plugin.manifest.dir;
    if (manifestDir) return String(manifestDir).replace(/\\/g, "/").replace(/\/+$/, "") + "/" + SCHEDULE_FILE_NAME;
    const configDir = this.app && this.app.vault && this.app.vault.configDir;
    const base = String(configDir || ".obsidian").replace(/\\/g, "/").replace(/\/+$/, "");
    return base + "/plugins/helm/" + SCHEDULE_FILE_NAME;
  }

  get scheduleStore() {
    return this.schedule.store;
  }

  set scheduleStore(value) {
    this.schedule.store = value;
  }

  onScheduleSaved(listener) {
    this.schedule.listeners.add(listener);
    return () => this.schedule.listeners.delete(listener);
  }

  async ensureScheduleLoaded() {
    if (this.schedule.loaded) return true;
    if (!this.schedule.loading) {
      this.schedule.loading = this.loadScheduleStore()
        .catch(() => false)
        .finally(() => { this.schedule.loading = null; });
    }
    return this.schedule.loading;
  }

  async loadScheduleStore() {
    let raw = null;
    const adapter = this.app?.vault?.adapter;
    const filePath = this.getScheduleFilePath();
    if (adapter?.read && (!adapter.exists || await adapter.exists(filePath))) {
      raw = JSON.parse(await adapter.read(filePath));
      if (!raw || raw.version !== 1 || !raw.days || typeof raw.days !== "object" || Array.isArray(raw.days)) return false;
    } else if (this.plugin?.readHostData) {
      raw = (await this.plugin.readHostData())?.timelineSchedule;
    }
    this.scheduleStore = normalizeScheduleStore(raw);
    this.schedule.saved = this.scheduleStore;
    this.schedule.loaded = true;
    return true;
  }

  async saveScheduleStore() {
    if (!this.schedule.loaded) return false;
    const next = this.scheduleStore;
    const adapter = this.app?.vault?.adapter;
    const filePath = this.getScheduleFilePath();
    this.schedule.tail = this.schedule.tail.then(async () => {
      try {
        if (adapter?.write) {
          await adapter.write(filePath, JSON.stringify(next, null, 2));
        } else {
          const data = await this.plugin.readHostData();
          const old = data.timelineSchedule;
          data.timelineSchedule = next;
          try {
            await this.plugin.writeHostData();
          } catch (error) {
            data.timelineSchedule = old;
            throw error;
          }
        }
        this.schedule.saved = next;
      } catch (_) {
        if (this.scheduleStore === next) this.scheduleStore = this.schedule.saved;
        if (this.bodyEl?.isConnected) new Notice("排期保存失败，请重试。");
        return false;
      }
      for (const listener of this.schedule.listeners) {
        try { listener(next); } catch (_) { /* A view closing cannot roll back a successful save. */ }
      }
      return true;
    });
    return this.schedule.tail;
  }

  isAutoHidden() {
    if (this.railEl?.parentElement?.classList.contains("helm-desk-activity")) return false;
    if (!this.hostView) return false;
    return shouldAutoHideTimeline({
      active: this.hostView.active,
      hasEmbeddedNote: Boolean(this.hostView._embeddedNotePath),
      hasOfficePreview: Boolean(this.hostView._officePreviewPath)
    });
  }

  applyVisibility(appEl) {
    const root = appEl || (this.hostView && this.hostView.appEl);
    if (!root) return;
    const settings = this.getSettings();
    const autoHidden = this.isAutoHidden();
    root.style.setProperty("--helm-tl-w", settings.width + "px");
    root.classList.toggle("is-tl-collapsed", Boolean(settings.collapsed));
    root.classList.toggle("is-tl-auto-hidden", autoHidden);
  }

  setCollapsed(flag) {
    this.saveSettingsPatch({ collapsed: Boolean(flag) });
    this.applyVisibility();
    if (this.hostView && typeof this.hostView.applyLayout === "function") {
      this.hostView.applyLayout();
    }
    if (!flag && this.railEl && this.railEl.isConnected) {
      void this.refreshContent();
    }
  }

  toggleCollapsed() {
    const cur = this.getSettings().collapsed;
    this.setCollapsed(!cur);
  }

  mount(appEl, mainEl) {
    this.unmountDomOnly();
    if (!appEl || !mainEl) return;

    const settings = this.getSettings();
    const doc = appEl.ownerDocument || document;
    const inDesk = appEl.classList.contains("helm-desk-activity");

    // 1) 主区右上角恢复按钮（收起后显示，与左侧 .cl-navrestore 完全对称）
    if (!inDesk) {
      const restore = mainEl.createDiv({ cls: "helm-tl-restore" });
      restore.setAttribute("aria-label", "展开右侧时间线");
      restore.title = "展开右侧时间线";
      if (typeof setIcon === "function") setIcon(restore, "clock");
      restore.onclick = () => this.setCollapsed(false);
      this.restoreBtnEl = restore;
    }

    // 2) 右侧浮起圆角时间线面板
    const rail = appEl.createEl("aside", {
      cls: "helm-tl-rail",
      attr: { "aria-label": "工作台时间线" }
    });
    this.railEl = rail;

    // 左侧拖拽调宽条
    const resizer = rail.createDiv({ cls: "helm-tl-resizer", attr: { title: "拖动调整时间线宽度" } });
    const onResizeDown = (evt) => {
      if (evt.button !== 0) return;
      evt.preventDefault();
      const startX = evt.clientX;
      const startW = rail.getBoundingClientRect().width || this.getSettings().width;
      resizer.classList.add("is-dragging");
      let latestW = startW;
      const onMove = (e) => {
        latestW = Math.max(228, Math.min(380, Math.round(startW - (e.clientX - startX))));
        appEl.style.setProperty("--helm-tl-w", latestW + "px");
      };
      const onUp = () => {
        resizer.classList.remove("is-dragging");
        doc.removeEventListener("mousemove", onMove);
        doc.removeEventListener("mouseup", onUp);
        this._dragCleanup = null;
        this.saveSettingsPatch({ width: latestW });
        if (this.hostView && typeof this.hostView.applyLayout === "function") {
          this.hostView.applyLayout();
        }
      };
      doc.addEventListener("mousemove", onMove);
      doc.addEventListener("mouseup", onUp);
      this._dragCleanup = onUp;
    };
    resizer.addEventListener("mousedown", onResizeDown);

    // 顶部栏
    const head = rail.createDiv({ cls: "helm-tl-head" });
    const headLeft = head.createDiv({ cls: "helm-tl-head-l" });
    const ico = headLeft.createSpan({ cls: "helm-tl-head-ico" });
    if (typeof setIcon === "function") setIcon(ico, "clock");
    headLeft.createSpan({ cls: "helm-tl-head-title", text: "时间线" });
    const todayBanner = formatDayBanner(formatDayKey(new Date()), new Date());
    this.dateBadgeEl = headLeft.createSpan({ cls: "helm-tl-datepill", text: todayBanner.secondary });

    const headRight = head.createDiv({ cls: "helm-tl-head-r" });
    const refreshBtn = headRight.createEl("button", {
      cls: "clickable-icon helm-tl-iconbtn",
      attr: { type: "button", title: "刷新时间线", "aria-label": "刷新时间线" }
    });
    if (typeof setIcon === "function") setIcon(refreshBtn, "refresh-cw");
    refreshBtn.onclick = () => {
      void this.refreshContent({ force: true });
    };

    const foldBtn = headRight.createEl("button", {
      cls: "clickable-icon helm-tl-iconbtn",
      attr: { type: "button", title: "收起时间线", "aria-label": "收起时间线" }
    });
    if (typeof setIcon === "function") setIcon(foldBtn, "chevrons-right");
    foldBtn.onclick = () => this.setCollapsed(true);

    // 双模式切换（动态 / 今日）
    const modeBar = rail.createDiv({ cls: "helm-tl-seg" });
    this.modeBtns = {};
    const addModeBtn = (id, label, iconName) => {
      const btn = modeBar.createEl("button", {
        cls: "helm-tl-seg-btn" + (settings.mode === id ? " is-active" : ""),
        attr: { type: "button" }
      });
      const bIco = btn.createSpan({ cls: "helm-tl-seg-ico" });
      if (typeof setIcon === "function") setIcon(bIco, iconName);
      btn.createSpan({ text: label });
      btn.onclick = () => {
        if (this.getSettings().mode === id) return;
        this.saveSettingsPatch({ mode: id });
        this.paintModeButtons();
        void this.refreshContent({ force: true });
      };
      this.modeBtns[id] = btn;
    };
    addModeBtn("activity", "近期动态", "activity");
    addModeBtn("today", "今日时间轴", "calendar-clock");

    // 内容主体区
    this.bodyEl = rail.createDiv({ cls: "helm-tl-body" });

    this.applyVisibility(appEl);
    this.startNowTimer();

    if (inDesk || (!settings.collapsed && !this.isAutoHidden())) {
      void this.refreshContent({ force: true });
    }
  }

  paintModeButtons() {
    const mode = this.getSettings().mode;
    for (const [id, btn] of Object.entries(this.modeBtns)) {
      if (btn) btn.classList.toggle("is-active", id === mode);
    }
  }

  startNowTimer() {
    this.stopNowTimer();
    this._nowTimer = window.setInterval(() => {
      if (!this.railEl || !this.railEl.isConnected) return;
      if (this.getSettings().collapsed || this.isAutoHidden()) return;
      if (this.getSettings().mode === "today" && this.selectedDayKey === formatDayKey(new Date())) {
        // 仅在不打断用户输入时刷新实时“现在”指示线
        if (!this.isUserTypingInside()) {
          void this.refreshContent();
        }
      }
    }, 60000);
  }

  stopNowTimer() {
    if (this._nowTimer) {
      window.clearInterval(this._nowTimer);
      this._nowTimer = null;
    }
  }

  isUserTypingInside() {
    if (!this.railEl) return false;
    const active = document.activeElement;
    if (!active || !this.railEl.contains(active)) return false;
    const tag = String(active.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA";
  }

  async refreshContent(options) {
    const opts = options || {};
    if (!this.bodyEl || !this.bodyEl.isConnected) return;
    if (!opts.force && this.isUserTypingInside()) return;

    const seq = ++this._renderSeq;
    const settings = this.getSettings();
    if (this.dateBadgeEl && this.dateBadgeEl.isConnected) {
      this.dateBadgeEl.setText(formatDayBanner(formatDayKey(new Date()), new Date()).secondary);
    }

    if (settings.mode === "today") {
      await this.renderTodayMode(seq);
    } else {
      await this.renderActivityMode(seq);
    }
  }

  async collectActivityData() {
    const hv = this.hostView;
    const notes = hv && typeof hv.vaultFiles === "function" ? hv.vaultFiles() : [];
    const boards = hv && typeof hv.getBoardFiles === "function" ? hv.getBoardFiles() : [];
    let cards = [];
    if (hv && typeof hv.getRecentCards === "function") {
      try {
        cards = await hv.getRecentCards(18);
      } catch (e) {
        cards = [];
      }
    }
    const todoState = await this.visibleTodoState();
    const todos = (todoState?.items || []).filter((it) => it.day !== UNDATED).map((it, idx) => ({
      text: it.text,
      done: Boolean(it.done),
      line: it.line,
      blockId: it.blockId,
      path: todoState.path,
      day: it.day ?? todoState.day,
      order: idx
    }));
    const settings = this.plugin?.settings || {};
    const excludedFolders = this.plugin?.getPrivacyExcludedFolders?.() || settings.privacy?.excludedFolders || [];
    return {
      notes: notes.filter((file) => isTaskFileAllowed(this.plugin, file)),
      boards,
      cards: cards.filter((card) => isTaskFileAllowed(this.plugin, card.file)),
      todos,
      excludedFolders,
      secureFolder: settings.secureJournalFolder || ""
    };
  }

  canShowTodoSource(path) {
    if (!path || this.hostView?.todoFilePath?.() !== path) return false;
    return isTaskFileAllowed(this.plugin, this.app.vault.getAbstractFileByPath(path));
  }

  async visibleTodoState(day) {
    try {
      const state = await this.hostView?.loadTodoState?.();
      if (Array.isArray(state?.items) && (!day || state.day === day) && this.canShowTodoSource(state.path)) return state;
    } catch (_) { /* ignore */ }
    return null;
  }

  // 打开表单后，其他窗格可能已经换绑笔记、隐藏待办，或把同一条排入了今天。
  async scheduleTaskLink(path, day, task) {
    const state = await this.visibleTodoState(day);
    if (!state || state.path !== path) return null;
    const available = unscheduledTasks(state.items, this.scheduleStore.days[day] || [], day);
    const matches = available.filter((item) => item.day === task.day && item.text === task.text);
    if (matches.length !== 1) return null;
    const ref = makeTaskRef(task.day ?? day, task);
    if (!ref) return null;
    return ref.day === day ? { taskKey: ref.fingerprint } : { taskKey: ref.fingerprint, taskDay: ref.day };
  }

  async renderActivityMode(seq) {
    const data = await this.collectActivityData();
    if (seq !== this._renderSeq || !this.bodyEl || !this.bodyEl.isConnected) return;

    const settings = this.getSettings();
    const keepScroll = this.bodyEl.querySelector(".helm-tl-scroll")?.scrollTop || 0;
    const result = buildActivityTimeline({
      notes: data.notes,
      todos: data.todos,
      cards: data.cards,
      boards: data.boards,
      excludedFolders: data.excludedFolders,
      secureFolder: data.secureFolder,
      filter: settings.filter,
      limit: this.activityLimit,
      nowTs: Date.now()
    });

    this.bodyEl.empty();

    // 筛选条
    const filterBar = this.bodyEl.createDiv({ cls: "helm-tl-filters" });
    for (const f of TIMELINE_FILTERS) {
      const btn = filterBar.createEl("button", {
        cls: "helm-tl-filter-btn" + (settings.filter === f.id ? " is-active" : ""),
        attr: { type: "button" }
      });
      btn.createSpan({ text: f.label });
      const c = result.counts[f.id] || 0;
      if (f.id !== "all" && c > 0) {
        btn.createSpan({ cls: "helm-tl-filter-cnt", text: String(c) });
      }
      btn.onclick = () => {
        if (this.getSettings().filter === f.id) return;
        this.activityLimit = 36;
        this.saveSettingsPatch({ filter: f.id });
        void this.refreshContent({ force: true });
      };
    }

    const scroll = this.bodyEl.createDiv({ cls: "helm-tl-scroll" });

    if (!result.groups.length) {
      const empty = scroll.createDiv({ cls: "helm-tl-empty" });
      empty.createDiv({ cls: "helm-tl-empty-t", text: "暂无动态记录" });
      empty.createDiv({ cls: "helm-tl-empty-s", text: "编辑笔记、记录速记卡片或勾选待办后，这里会自动按时间聚合。" });
      return;
    }

    for (const group of result.groups) {
      const sec = scroll.createDiv({ cls: "helm-tl-daygroup" + (group.isToday ? " is-today" : "") });
      const head = sec.createDiv({ cls: "helm-tl-dayhead" });
      const headL = head.createDiv({ cls: "helm-tl-dayhead-l" });
      headL.createSpan({ cls: "helm-tl-dayprimary", text: group.primary });
      if (group.secondary) headL.createSpan({ cls: "helm-tl-daysec", text: group.secondary });
      head.createSpan({ cls: "helm-tl-daycnt", text: String(group.items.length) });

      const list = sec.createDiv({ cls: "helm-tl-spine-list" });
      for (const item of group.items) {
        const row = list.createDiv({
          cls: "helm-tl-event is-kind-" + item.kind + (item.done ? " is-done" : "")
        });

        // 节点：待办可直接勾选，其余为语义色圆点
        if (item.kind === "todo" && item.todoLine != null) {
          const checkBtn = row.createEl("button", {
            cls: "helm-tl-node is-check" + (item.done ? " is-checked" : ""),
            attr: { type: "button", title: item.done ? "标记为未完成" : "标记为已完成", "aria-label": "切换待办状态" }
          });
          checkBtn.onclick = async (evt) => {
            evt.stopPropagation();
            await this.toggleTodoFromTimeline(item);
          };
        } else {
          row.createSpan({ cls: "helm-tl-node" });
        }

        const card = row.createDiv({ cls: "helm-tl-ecard" });
        const topLine = card.createDiv({ cls: "helm-tl-etop" });
        topLine.createSpan({ cls: "helm-tl-etime", text: item.timeText });
        topLine.createSpan({ cls: "helm-tl-ekind is-kind-" + item.kind, text: item.kindLabel });

        card.createDiv({ cls: "helm-tl-etitle", text: item.title, attr: { title: item.title } });
        if (item.subtitle) {
          card.createDiv({ cls: "helm-tl-esub", text: item.subtitle, attr: { title: item.subtitle } });
        }

        row.onclick = () => this.openActivityEvent(item);
      }
    }

    if (result.hasMore) {
      const moreWrap = scroll.createDiv({ cls: "helm-tl-morewrap" });
      const moreBtn = moreWrap.createEl("button", {
        cls: "helm-tl-morebtn",
        text: "展开更多（余 " + (result.totalCount - Math.min(result.totalCount, this.activityLimit)) + " 条）",
        attr: { type: "button" }
      });
      moreBtn.onclick = () => {
        this.activityLimit += 30;
        void this.refreshContent({ force: true });
      };
    }

    if (keepScroll > 0) scroll.scrollTop = keepScroll;
  }

  async toggleTodoFromTimeline(item) {
    const hv = this.hostView;
    if (!hv || typeof hv.writeTodoDoc !== "function") return;
    try {
      const state = await this.visibleTodoState();
      const ok = state && state.path === item.todoPath && item.todoDay &&
        state.items.some((t) => (t.day ?? state.day) === item.todoDay && t.text === item.title && t.done === item.done) &&
        await hv.writeTodoDoc((data) => todoToggleLine(data, item.todoDay, {
          text: item.title, done: item.done, line: item.todoLine, blockId: item.todoBlockId
        }), item.todoPath);
      if (!ok) new Notice("无法确认原待办，请检查重名或未保存的修改后重选。");
      if (typeof hv.refresh === "function") hv.refresh();
      await this.refreshContent({ force: true });
    } catch (e) {
      new Notice("切换待办状态失败");
    }
  }

  openActivityEvent(item) {
    const hv = this.hostView;
    if (!hv || !item) return;
    if (item.kind === "note" && item.file) {
      hv.openFile(item.file);
    } else if (item.kind === "board" && item.file) {
      hv.openFile(item.file);
    } else if (item.kind === "card" && item.card) {
      if (typeof hv.openCardInNotes === "function") hv.openCardInNotes(item.card);
      else if (typeof hv.openCard === "function") hv.openCard(item.card);
    } else if (item.kind === "todo") {
      if (typeof hv.openTodoNote === "function") void hv.openTodoNote();
    }
  }

  async renderTodayMode(seq) {
    if (!await this.ensureScheduleLoaded()) {
      if (seq === this._renderSeq && this.bodyEl?.isConnected) this.bodyEl.setText("排期读取失败，原记录已保留。请刷新后重试。");
      return;
    }
    const todayKey = formatDayKey(new Date());
    const todoState = this.selectedDayKey === todayKey ? await this.visibleTodoState(todayKey) : null;
    if (seq !== this._renderSeq || !this.bodyEl || !this.bodyEl.isConnected) return;

    const keepScroll = this.bodyEl.querySelector(".helm-tl-scroll")?.scrollTop || 0;
    const now = new Date();
    const banner = formatDayBanner(this.selectedDayKey, now);
    const blocks = Array.isArray(this.scheduleStore.days[this.selectedDayKey])
      ? this.scheduleStore.days[this.selectedDayKey]
      : [];
    const doneCount = blocks.filter((b) => b.done).length;

    this.bodyEl.empty();

    // 1) 日期切换栏
    const navBar = this.bodyEl.createDiv({ cls: "helm-tl-daynav" });
    const prevBtn = navBar.createEl("button", {
      cls: "clickable-icon helm-tl-daybtn",
      attr: { type: "button", title: "前一天", "aria-label": "前一天" }
    });
    if (typeof setIcon === "function") setIcon(prevBtn, "chevron-left");
    prevBtn.onclick = () => {
      this.selectedDayKey = shiftDayKey(this.selectedDayKey, -1);
      this.editingBlockId = "";
      void this.refreshContent({ force: true });
    };

    const labelBox = navBar.createDiv({ cls: "helm-tl-daylabel" });
    labelBox.createSpan({ cls: "helm-tl-daylabel-main", text: banner.primary });
    if (banner.secondary) labelBox.createSpan({ cls: "helm-tl-daylabel-sub", text: banner.secondary });

    const nextBtn = navBar.createEl("button", {
      cls: "clickable-icon helm-tl-daybtn",
      attr: { type: "button", title: "后一天", "aria-label": "后一天" }
    });
    if (typeof setIcon === "function") setIcon(nextBtn, "chevron-right");
    nextBtn.onclick = () => {
      this.selectedDayKey = shiftDayKey(this.selectedDayKey, 1);
      this.editingBlockId = "";
      void this.refreshContent({ force: true });
    };

    if (!banner.isToday) {
      const jumpToday = navBar.createEl("button", {
        cls: "helm-tl-todayjump",
        text: "回今天",
        attr: { type: "button" }
      });
      jumpToday.onclick = () => {
        this.selectedDayKey = todayKey;
        this.editingBlockId = "";
        void this.refreshContent({ force: true });
      };
    }

    // 2) 进度概览条
    if (blocks.length > 0) {
      const prog = this.bodyEl.createDiv({ cls: "helm-tl-prog" });
      const bar = prog.createDiv({ cls: "helm-tl-progbar" });
      const fill = bar.createSpan({ cls: "helm-tl-progfill" });
      fill.style.width = Math.round((doneCount / blocks.length) * 100) + "%";
      prog.createSpan({ cls: "helm-tl-progtxt", text: doneCount + " / " + blocks.length + " 已完成" });
    }

    // 3) 快捷排期输入框（时间 + 内容 + 分类圆点）
    const composer = this.bodyEl.createDiv({ cls: "helm-tl-composer" });
    const rowTop = composer.createDiv({ cls: "helm-tl-comp-top" });
    const defaultSlot = suggestNextTimeSlot(now);
    const timeInput = rowTop.createEl("input", {
      cls: "helm-tl-timeinput",
      attr: { type: "text", value: defaultSlot, maxlength: "5", placeholder: "09:30", "aria-label": "开始时间" }
    });
    const textInput = rowTop.createEl("input", {
      cls: "helm-tl-textinput",
      attr: { type: "text", placeholder: "计划内容（如 19:30 整理附图）…", "aria-label": "添加时间块" }
    });
    const addBtn = rowTop.createEl("button", {
      cls: "helm-tl-addbtn",
      attr: { type: "button", title: "加入时间轴", "aria-label": "加入时间轴" }
    });
    if (typeof setIcon === "function") setIcon(addBtn, "plus");

    const catRow = composer.createDiv({ cls: "helm-tl-cats" });
    for (const cat of TIMELINE_CATEGORIES) {
      const pill = catRow.createEl("button", {
        cls: "helm-tl-catbtn is-cat-" + cat.id + (this.selectedCategory === cat.id ? " is-active" : ""),
        attr: { type: "button" }
      });
      pill.createSpan({ cls: "helm-tl-catdot" });
      pill.createSpan({ text: cat.label });
      pill.onclick = () => {
        this.selectedCategory = cat.id;
        catRow.querySelectorAll(".helm-tl-catbtn").forEach((el) => el.classList.remove("is-active"));
        pill.classList.add("is-active");
      };
    }

    const submitNewBlock = async () => {
      const parsed = parseQuickScheduleInput(textInput.value, timeInput.value || defaultSlot);
      if (!parsed || !parsed.title) {
        textInput.focus();
        return;
      }
      const res = addScheduleBlock(this.scheduleStore, this.selectedDayKey, {
        startTime: parsed.startTime,
        endTime: parsed.endTime,
        title: parsed.title,
        category: this.selectedCategory,
        done: false
      });
      if (!res.block) {
        new Notice("该日期无法再添加排期。");
        return;
      }
      this.scheduleStore = res.store;
      await this.saveScheduleStore();
      await this.refreshContent({ force: true });
      const nextInput = this.bodyEl && this.bodyEl.querySelector(".helm-tl-textinput");
      if (nextInput) nextInput.focus();
    };

    addBtn.onclick = () => { void submitNewBlock(); };
    textInput.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        void submitNewBlock();
      }
    });
    timeInput.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        textInput.focus();
      }
    });

    // 4) 纵向时间轴列表 + 实时“现在”红/绿线
    const scroll = this.bodyEl.createDiv({ cls: "helm-tl-scroll" });
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const nowPos = banner.isToday ? computeNowMarkerPosition(blocks, nowMin) : -1;

    const renderNowLine = (parent) => {
      const line = parent.createDiv({ cls: "helm-tl-nowline" });
      line.createSpan({ cls: "helm-tl-nowbadge", text: "现在 " + formatTimeHM(now) });
      line.createSpan({ cls: "helm-tl-nowrule" });
    };

    if (!blocks.length) {
      if (banner.isToday) renderNowLine(scroll);
      const empty = scroll.createDiv({ cls: "helm-tl-empty" });
      empty.createDiv({ cls: "helm-tl-empty-t", text: banner.isToday ? "今天还没有安排时间块" : "这一天没有时间块记录" });
      empty.createDiv({ cls: "helm-tl-empty-s", text: "在上方输入如「19:30 撰写背景技术」或点击下方待办一键排入。" });
    } else {
      const list = scroll.createDiv({ cls: "helm-tl-sched-list" });
      for (let i = 0; i < blocks.length; i += 1) {
        if (i === nowPos) renderNowLine(list);
        const blk = blocks[i];
        const isPast = banner.isToday && parseTimeToMinutes(blk.startTime) < nowMin && !blk.done;
        const row = list.createDiv({
          cls: "helm-tl-block is-cat-" + blk.category + (blk.done ? " is-done" : "") + (isPast ? " is-past" : "")
        });

        const timeCol = row.createDiv({ cls: "helm-tl-btime" });
        timeCol.createSpan({ cls: "helm-tl-bstart", text: blk.startTime });
        if (blk.endTime) timeCol.createSpan({ cls: "helm-tl-bend", text: blk.endTime });

        const checkBtn = row.createEl("button", {
          cls: "helm-tl-bnode" + (blk.done ? " is-checked" : ""),
          attr: { type: "button", title: blk.done ? "取消完成" : "标记完成", "aria-label": "切换完成状态" }
        });
        checkBtn.onclick = async (evt) => {
          evt.stopPropagation();
          this.scheduleStore = toggleScheduleBlock(this.scheduleStore, this.selectedDayKey, blk.id);
          await this.saveScheduleStore();
          await this.refreshContent({ force: true });
        };

        const card = row.createDiv({ cls: "helm-tl-bcard" });
        if (this.editingBlockId === blk.id) {
          const editRow = card.createDiv({ cls: "helm-tl-bedit" });
          const eTime = editRow.createEl("input", {
            cls: "helm-tl-bedit-time",
            attr: { type: "text", value: blk.endTime ? blk.startTime + "-" + blk.endTime : blk.startTime }
          });
          const eTitle = editRow.createEl("input", {
            cls: "helm-tl-bedit-title",
            attr: { type: "text", value: blk.title }
          });
          const commitEdit = async () => {
            const rawCombined = String(eTime.value || "").trim() + " " + String(eTitle.value || "").trim();
            const parsed = parseQuickScheduleInput(rawCombined, blk.startTime);
            this.editingBlockId = "";
            if (parsed && parsed.title) {
              this.scheduleStore = updateScheduleBlock(this.scheduleStore, this.selectedDayKey, blk.id, {
                startTime: parsed.startTime,
                endTime: parsed.endTime,
                title: parsed.title
              });
              await this.saveScheduleStore();
            }
            await this.refreshContent({ force: true });
          };
          eTitle.addEventListener("keydown", (evt) => {
            if (evt.key === "Enter") { evt.preventDefault(); void commitEdit(); }
            if (evt.key === "Escape") { this.editingBlockId = ""; void this.refreshContent({ force: true }); }
          });
          eTime.addEventListener("keydown", (evt) => {
            if (evt.key === "Enter") { evt.preventDefault(); void commitEdit(); }
            if (evt.key === "Escape") { this.editingBlockId = ""; void this.refreshContent({ force: true }); }
          });
          const okBtn = editRow.createEl("button", { cls: "helm-tl-bedit-ok", text: "存", attr: { type: "button" } });
          okBtn.onclick = () => { void commitEdit(); };
          window.setTimeout(() => { if (eTitle.isConnected) eTitle.focus(); }, 10);
        } else {
          const body = card.createDiv({ cls: "helm-tl-bmain" });
          body.createDiv({ cls: "helm-tl-btitle", text: blk.title, attr: { title: blk.title } });
          const catObj = TIMELINE_CATEGORIES.find((c) => c.id === blk.category);
          if (catObj) body.createSpan({ cls: "helm-tl-bcat is-cat-" + blk.category, text: catObj.label });

          const acts = card.createDiv({ cls: "helm-tl-bacts" });
          const editBtn = acts.createEl("button", {
            cls: "clickable-icon helm-tl-bact",
            attr: { type: "button", title: "编辑时间或内容", "aria-label": "编辑" }
          });
          if (typeof setIcon === "function") setIcon(editBtn, "pencil");
          editBtn.onclick = (evt) => {
            evt.stopPropagation();
            this.editingBlockId = blk.id;
            void this.refreshContent({ force: true });
          };

          const delBtn = acts.createEl("button", {
            cls: "clickable-icon helm-tl-bact is-danger",
            attr: { type: "button", title: "删除时间块", "aria-label": "删除" }
          });
          if (typeof setIcon === "function") setIcon(delBtn, "x");
          delBtn.onclick = async (evt) => {
            evt.stopPropagation();
            this.scheduleStore = deleteScheduleBlock(this.scheduleStore, this.selectedDayKey, blk.id);
            await this.saveScheduleStore();
            await this.refreshContent({ force: true });
          };
        }
      }
      if (nowPos === blocks.length) renderNowLine(list);
    }

    // 5) 未排期待办快速导入区
    const unscheduledTodos = unscheduledTasks(todoState?.items || [], blocks, todayKey);
    if (banner.isToday && unscheduledTodos.length > 0) {
      const tray = scroll.createDiv({ cls: "helm-tl-todotray" });
      const tHead = tray.createDiv({ cls: "helm-tl-todotray-head" });
      tHead.createSpan({ text: "未排期待办" });
      tHead.createSpan({ cls: "helm-tl-todotray-cnt", text: String(unscheduledTodos.length) });
      for (const td of unscheduledTodos.slice(0, 6)) {
        const tRow = tray.createDiv({ cls: "helm-tl-todotray-item" });
        const label = scheduleTaskDay(td, todayKey) + " · " + td.text;
        tRow.createSpan({ cls: "helm-tl-todotray-txt", text: label, attr: { title: label } });
        const schedBtn = tRow.createEl("button", {
          cls: "helm-tl-todotray-btn",
          text: "+ 排入",
          attr: { type: "button", title: "安排到今天的时间轴" }
        });
        schedBtn.onclick = async () => {
          const previous = this.scheduleStore;
          const link = await this.scheduleTaskLink(todoState.path, todayKey, td);
          if (seq !== this._renderSeq || !schedBtn.isConnected || this.selectedDayKey !== todayKey) return;
          if (!link || previous !== this.scheduleStore) {
            new Notice("待办或排期已变化，请重新选择。");
            return this.refreshContent({ force: true });
          }
          const slot = suggestNextTimeSlot(new Date());
          const res = addScheduleBlock(this.scheduleStore, todayKey, {
            startTime: slot,
            title: td.text,
            ...link,
            category: "focus",
            done: false
          });
          if (!res.block) {
            new Notice("该日期无法再添加排期。");
            return;
          }
          this.scheduleStore = res.store;
          await this.saveScheduleStore();
          await this.refreshContent({ force: true });
        };
      }
    }

    if (keepScroll > 0) scroll.scrollTop = keepScroll;
  }

  unmountDomOnly() {
    this.stopNowTimer();
    if (this._dragCleanup) {
      this._dragCleanup();
      this._dragCleanup = null;
    }
    if (this.railEl && this.railEl.parentNode) {
      this.railEl.parentNode.removeChild(this.railEl);
    }
    if (this.restoreBtnEl && this.restoreBtnEl.parentNode) {
      this.restoreBtnEl.parentNode.removeChild(this.restoreBtnEl);
    }
    this.railEl = null;
    this.restoreBtnEl = null;
    this.bodyEl = null;
    this.modeBtns = {};
    this.dateBadgeEl = null;
  }

  destroy() {
    this.unmountDomOnly();
  }
}

module.exports = {
  SCHEDULE_FILE_NAME,
  TIMELINE_MODES,
  TIMELINE_FILTERS,
  TIMELINE_CATEGORIES,
  DEFAULT_TIMELINE_SETTINGS,
  formatDayKey,
  shiftDayKey,
  formatTimeHM,
  formatDayBanner,
  normalizeTimelineSettings,
  shouldAutoHideTimeline,
  parseTimeToMinutes,
  formatMinutesToTime,
  suggestNextTimeSlot,
  normalizeTimeSlot,
  parseQuickScheduleInput,
  normalizeScheduleStore,
  unscheduledTasks,
  scheduleTaskDay,
  addScheduleBlock,
  toggleScheduleBlock,
  updateScheduleBlock,
  deleteScheduleBlock,
  computeNowMarkerPosition,
  isPrivacySafeTimelinePath,
  buildActivityTimeline,
  HelmTimelinePanel
};
