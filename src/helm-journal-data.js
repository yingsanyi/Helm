/* =====================================================================
   Helm · 拾光日记数据引擎（纯函数模块，零 Obsidian DOM 依赖）
   负责：
   1. 日记 YAML Frontmatter 无损解析与更新（date / mood / weather / tags）
   2. 从文件名 / Frontmatter / 文件时间推断标准日期键与中文星期
   3. 生成月历网格、按月分组时间轴、连续记录与成长统计、「那年今日」回顾
   4. 提供灵感引导提问与日记模板
   ===================================================================== */

const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const WEEKDAYS_FULL_ZH = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

const BLUR_LOCK_MODES = [
  { id: "immediate", label: "切屏立即锁定（最高隐私）", shortLabel: "切屏即锁", delayMs: 0 },
  { id: "delay_30s", label: "切屏 30 秒后锁定", shortLabel: "切屏 30 秒锁", delayMs: 30 * 1000 },
  { id: "delay_3m", label: "切屏 3 分钟后锁定（推荐）", shortLabel: "切屏 3 分钟锁", delayMs: 3 * 60 * 1000 },
  { id: "delay_10m", label: "切屏 10 分钟后锁定", shortLabel: "切屏 10 分钟锁", delayMs: 10 * 60 * 1000 },
  { id: "never", label: "切屏不锁定（仅超时或手动）", shortLabel: "切屏不锁定", delayMs: -1 }
];

const DEFAULT_BLUR_LOCK_MODE = "delay_3m";

function normalizeBlurLockMode(value) {
  const key = String(value || "").trim().toLowerCase();
  const hit = BLUR_LOCK_MODES.find((m) => m.id === key);
  return hit ? hit.id : DEFAULT_BLUR_LOCK_MODE;
}

function getBlurLockMode(value) {
  const id = normalizeBlurLockMode(value);
  return BLUR_LOCK_MODES.find((m) => m.id === id) || BLUR_LOCK_MODES[2];
}

const DIARY_MOODS = [
  { id: "充实", label: "充实", symbol: "✨", aliases: [] },
  { id: "平静", label: "平静", symbol: "🌿", aliases: [] },
  { id: "开心", label: "开心", symbol: "😄", aliases: ["喜悦", "愉快"] },
  { id: "灵感", label: "灵感", symbol: "💡", aliases: ["思考"] },
  { id: "微澜", label: "微澜", symbol: "🌊", aliases: [] },
  { id: "冲劲", label: "冲劲", symbol: "🔥", aliases: ["专注"] },
  { id: "犯困", label: "犯困", symbol: "😴", aliases: ["疲惫", "困倦"] },
  { id: "低落", label: "低落", symbol: "🌧️", aliases: ["难过"] }
];

const DIARY_WEATHERS = [
  { id: "晴", label: "晴", symbol: "☀️" },
  { id: "多云", label: "多云", symbol: "⛅" },
  { id: "阴", label: "阴", symbol: "☁️" },
  { id: "雨", label: "雨", symbol: "🌧️" },
  { id: "雪", label: "雪", symbol: "❄️" },
  { id: "晚风", label: "晚风", symbol: "🌙" }
];

const DIARY_STICKER_GROUPS = [
  {
    id: "mood",
    label: "情绪",
    items: ["✨", "🌿", "😄", "🥹", "🥳", "😌", "🤔", "💡", "🌊", "🔥", "💪", "😴", "😮‍💨", "🌧️", "🫶", "🌈"]
  },
  {
    id: "life",
    label: "日常",
    items: ["☕", "🍵", "🍜", "🍰", "📚", "💻", "🎧", "🚶", "🏃", "🛏️", "🎬", "📷", "🎵", "🪴", "🚴", "🌙"]
  },
  {
    id: "growth",
    label: "成长",
    items: ["🎯", "✅", "⭐", "🏆", "📌", "🔖", "🧠", "📝", "🚀", "🧭", "🔑", "📈", "🧩", "🌱", "🎉", "🏅"]
  },
  {
    id: "stamps",
    label: "趣味印章",
    isStamp: true,
    items: [
      "(ง •̀_•́)ง",
      "(｡•̀ᴗ-)✧",
      "(*^▽^*)",
      "(￣o￣) . z Z",
      "(´-ω-`)",
      "☕ 摸鱼充电中",
      "🎉 小小里程碑",
      "💡 灵光一闪",
      "🌙 今日收工",
      "🔋 电量回满"
    ]
  }
];

function findDiaryMood(value) {
  const key = String(value || "").trim();
  if (!key) return null;
  return DIARY_MOODS.find((m) => m.id === key || (Array.isArray(m.aliases) && m.aliases.includes(key))) || null;
}

function findDiaryWeather(value) {
  const key = String(value || "").trim();
  if (!key) return null;
  return DIARY_WEATHERS.find((w) => w.id === key) || null;
}

const DIARY_PROMPTS = [
  "✨ 今天最值得记住的一件小事是什么？",
  "💡 今天有哪些新的认知、灵感或微小突破？",
  "🌿 此刻的情绪状态如何？是什么触发了它？",
  "🎯 今天完成了哪件让自己感到踏实的事情？",
  "🫶 如果给今天的自己写一句鼓励或复盘，会说什么？",
  "🚀 明天最想专注做好的一件事是什么？"
];

function pad2(n) {
  return String(Number(n) || 0).padStart(2, "0");
}

function formatDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function parseDateKey(key) {
  const m = String(key || "").trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

function formatDisplayDate(dateKey) {
  const d = parseDateKey(dateKey);
  if (!d) return { year: "", month: "", day: "", weekday: "", weekdayFull: "", full: dateKey || "" };
  const year = String(d.getFullYear());
  const month = String(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const wd = d.getDay();
  return {
    year,
    month,
    day,
    weekday: WEEKDAYS_ZH[wd],
    weekdayFull: WEEKDAYS_FULL_ZH[wd],
    full: year + "年" + month + "月" + Number(day) + "日 · " + WEEKDAYS_FULL_ZH[wd]
  };
}

function formatTimeShort(ts) {
  const d = new Date(Number(ts) || 0);
  if (!ts || Number.isNaN(d.getTime())) return "";
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

function stripQuotes(val) {
  const s = String(val || "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

/**
 * 无损拆分 YAML Frontmatter 与正文，并解析常用日记字段（date / mood / weather / tags / title）。
 */
function parseDiaryFrontmatter(rawText) {
  const raw = String(rawText || "");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const match = raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return { hasFrontmatter: false, fmRaw: "", body: raw, eol, meta: { date: "", mood: "", weather: "", title: "", tags: [] } };
  }
  const fmRaw = match[1];
  const body = raw.slice(match[0].length);
  const meta = { date: "", mood: "", weather: "", title: "", tags: [] };
  const lines = fmRaw.split(/\r?\n/);

  let inTagsList = false;
  for (const line of lines) {
    if (inTagsList) {
      const item = line.match(/^\s*-\s+(.+?)\s*$/);
      if (item) {
        const tag = stripQuotes(item[1]).replace(/^#/, "");
        if (tag) meta.tags.push(tag);
        continue;
      }
      inTagsList = false;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim();
    if (key === "date") meta.date = stripQuotes(val);
    else if (key === "mood") meta.mood = stripQuotes(val);
    else if (key === "weather") meta.weather = stripQuotes(val);
    else if (key === "title") meta.title = stripQuotes(val);
    else if (key === "tags" || key === "tag") {
      if (!val) {
        inTagsList = true;
      } else if (val.startsWith("[") && val.endsWith("]")) {
        val
          .slice(1, -1)
          .split(",")
          .map((t) => stripQuotes(t).replace(/^#/, ""))
          .filter(Boolean)
          .forEach((t) => meta.tags.push(t));
      } else {
        val
          .split(/[,\s]+/)
          .map((t) => stripQuotes(t).replace(/^#/, ""))
          .filter(Boolean)
          .forEach((t) => meta.tags.push(t));
      }
    }
  }

  return { hasFrontmatter: true, fmRaw, body, eol, meta };
}

/**
 * 无损更新日记 YAML Frontmatter 中的指定字段（date / mood / weather），不破坏其余字段与正文。
 */
function updateDiaryFrontmatter(rawText, patch) {
  const parsed = parseDiaryFrontmatter(rawText);
  const eol = parsed.eol || "\n";
  const updates = Object.entries(patch || {}).filter(([k]) => /^[A-Za-z0-9_-]+$/.test(k));
  if (!updates.length) return String(rawText || "");

  const lines = parsed.hasFrontmatter && parsed.fmRaw ? parsed.fmRaw.split(/\r?\n/) : [];
  for (const [key, rawValue] of updates) {
    const val = String(rawValue == null ? "" : rawValue).trim();
    const re = new RegExp("^" + key + "\\s*:", "i");
    const idx = lines.findIndex((l) => re.test(l));
    if (!val) {
      if (idx >= 0) lines.splice(idx, 1);
    } else if (idx >= 0) {
      lines[idx] = key + ": " + val;
    } else {
      lines.push(key + ": " + val);
    }
  }

  if (!lines.length) {
    return parsed.body;
  }
  const cleanBody = parsed.body.replace(/^\r?\n/, "");
  return "---" + eol + lines.join(eol) + eol + "---" + eol + (cleanBody ? cleanBody : "");
}

function inferDateKeyFromName(name) {
  const base = String(name || "");
  let m = base.match(/(\d{4})[-_./年](\d{1,2})[-_./月](\d{1,2})/);
  if (m) {
    const d = parseDateKey(m[1] + "-" + m[2] + "-" + m[3]);
    if (d) return formatDateKey(d);
  }
  m = base.match(/(?:^|\D)(\d{4})(\d{2})(\d{2})(?:\D|$)/);
  if (m) {
    const d = parseDateKey(m[1] + "-" + m[2] + "-" + m[3]);
    if (d) return formatDateKey(d);
  }
  return "";
}

function extractBodyTags(body) {
  const found = [];
  const seen = new Set();
  const text = String(body || "").replace(/```[\s\S]*?```/g, "");
  const re = /(?:^|[\s，。；、])#([^\s#`[\](){}<>,.;:!?，。；：！？]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const tag = m[1].trim();
    if (tag && !/^\d+$/.test(tag) && !seen.has(tag)) {
      seen.add(tag);
      found.push(tag);
    }
  }
  return found;
}

function cleanPlainExcerpt(body, titleText, maxLen = 96) {
  const lines = String(body || "").split(/\r?\n/);
  const parts = [];
  let inCode = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^```|^~~~/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (/^---+$|^\*\*\*+$|^___+$/.test(line)) continue;
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && !parts.length && h1[1].trim() === titleText) continue;
    const cleaned = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+[.)]\s+/, "")
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "[图片]")
      .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/(\*\*|~~|==|\+\+|\*|_)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) parts.push(cleaned);
    if (parts.join(" ").length >= maxLen + 16) break;
  }
  const merged = parts.join(" ");
  if (merged.length <= maxLen) return merged;
  return merged.slice(0, maxLen).trim() + "…";
}

function countDiaryChars(body) {
  const text = String(body || "")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*/g, ""))
    .replace(/[#>*_`~\[\]()\-]/g, "")
    .replace(/\s+/g, "");
  return text.length;
}

/**
 * 提取单篇拾光日记的完整展示元数据。
 */
function extractDiaryEntryMeta(file, content) {
  const parsed = parseDiaryFrontmatter(content);
  const basename = file && file.basename ? String(file.basename) : String((file && file.name) || "").replace(/\.md$/i, "");
  const mtime = Number(file && file.stat && file.stat.mtime) || 0;
  const ctime = Number(file && file.stat && file.stat.ctime) || mtime;

  let dateKey = "";
  const fmDate = parsed.meta.date ? parseDateKey(parsed.meta.date) : null;
  if (fmDate) dateKey = formatDateKey(fmDate);
  if (!dateKey) dateKey = inferDateKeyFromName(basename);
  if (!dateKey && (ctime || mtime)) dateKey = formatDateKey(new Date(ctime || mtime));
  if (!dateKey) dateKey = formatDateKey(new Date());

  const h1Match = parsed.body.match(/^\s*#\s+(.+?)\s*$/m);
  const title = parsed.meta.title || (h1Match ? h1Match[1].trim() : "") || basename || dateKey;

  const allTags = [];
  const tagSeen = new Set();
  for (const t of parsed.meta.tags.concat(extractBodyTags(parsed.body))) {
    if (!tagSeen.has(t)) {
      tagSeen.add(t);
      allTags.push(t);
    }
  }

  const charCount = countDiaryChars(parsed.body);
  const display = formatDisplayDate(dateKey);
  const excerpt = cleanPlainExcerpt(parsed.body, title, 92);
  const parsedDate = parseDateKey(dateKey);
  const sortStamp = parsedDate ? parsedDate.getTime() : (mtime || ctime || 0);

  return {
    file,
    path: file ? file.path : "",
    basename,
    title,
    dateKey,
    display,
    timeLabel: formatTimeShort(mtime || ctime),
    mtime,
    ctime,
    sortStamp,
    mood: parsed.meta.mood || "",
    weather: parsed.meta.weather || "",
    tags: allTags,
    charCount,
    excerpt,
    body: parsed.body
  };
}

/**
 * 生成周一至周日的 6×7 月历网格，并附带每日日记篇数与密度等级（0-3）。
 */
function buildCalendarMonth(year, month, entriesByDate, todayKey) {
  const y = Number(year);
  const m = Number(month); // 1..12
  const firstDay = new Date(y, m - 1, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  const startDate = new Date(y, m - 1, 1 - startOffset);
  const map = entriesByDate instanceof Map ? entriesByDate : new Map();

  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
    const key = formatDateKey(cur);
    const list = map.get(key) || [];
    const totalChars = list.reduce((sum, item) => sum + (item.charCount || 0), 0);
    let density = 0;
    if (list.length > 0) {
      if (list.length >= 2 || totalChars >= 600) density = 3;
      else if (totalChars >= 200) density = 2;
      else density = 1;
    }
    const primaryMood = list[0] ? findDiaryMood(list[0].mood) : null;
    cells.push({
      dateKey: key,
      day: cur.getDate(),
      isCurrentMonth: cur.getMonth() === m - 1,
      isToday: key === todayKey,
      count: list.length,
      density,
      mood: list[0] ? list[0].mood : "",
      moodSymbol: primaryMood ? primaryMood.symbol : ""
    });
  }

  return {
    year: y,
    month: m,
    label: y + "年 " + m + "月",
    cells
  };
}

function groupEntriesByMonth(entries) {
  const sorted = (entries || []).slice().sort((a, b) => {
    if (b.dateKey !== a.dateKey) return b.dateKey.localeCompare(a.dateKey);
    return (b.mtime || 0) - (a.mtime || 0);
  });
  const groups = [];
  const map = new Map();
  for (const entry of sorted) {
    const monthKey = String(entry.dateKey || "").slice(0, 7) || "未归档";
    let group = map.get(monthKey);
    if (!group) {
      const parts = monthKey.split("-");
      const label = parts.length === 2 ? parts[0] + "年 " + Number(parts[1]) + "月" : monthKey;
      group = { monthKey, label, entries: [] };
      map.set(monthKey, group);
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}

function addDays(dateKey, delta) {
  const d = parseDateKey(dateKey);
  if (!d) return "";
  d.setDate(d.getDate() + delta);
  return formatDateKey(d);
}

/**
 * 计算个人成长统计：总篇数、累计字数、记录天数、当前连续天数、本月篇数与「那年今日」。
 */
function computeGrowthStats(entries, todayKey) {
  const list = Array.isArray(entries) ? entries : [];
  const today = todayKey || formatDateKey(new Date());
  const daySet = new Set();
  let totalChars = 0;
  let thisMonthCount = 0;
  const monthPrefix = today.slice(0, 7);
  const mmdd = today.slice(5, 10);
  const onThisDay = [];

  for (const item of list) {
    if (item.dateKey) daySet.add(item.dateKey);
    totalChars += Number(item.charCount) || 0;
    if (item.dateKey && item.dateKey.startsWith(monthPrefix)) thisMonthCount += 1;
    if (item.dateKey && item.dateKey !== today && item.dateKey.slice(5, 10) === mmdd) {
      onThisDay.push(item);
    }
  }

  // 计算当前连续记录天数（今天未写时顺延从昨天起算，避免刚醒来就清零打击积极性）
  let currentStreak = 0;
  let cursor = daySet.has(today) ? today : addDays(today, -1);
  while (cursor && daySet.has(cursor)) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  // 计算历史最长连续记录天数
  const sortedDays = Array.from(daySet).sort();
  let longestStreak = 0;
  let run = 0;
  let prev = "";
  for (const day of sortedDays) {
    if (prev && addDays(prev, 1) === day) run += 1;
    else run = 1;
    if (run > longestStreak) longestStreak = run;
    prev = day;
  }

  return {
    totalEntries: list.length,
    totalChars,
    activeDays: daySet.size,
    currentStreak,
    longestStreak,
    thisMonthCount,
    onThisDay
  };
}

function buildNewDiaryTemplate(dateKey, options) {
  const key = dateKey || formatDateKey(new Date());
  const opts = options || {};
  const mood = opts.mood || "平静";
  const weather = opts.weather || "晴";
  const title = opts.title || formatDisplayDate(key).full;
  return [
    "---",
    "date: " + key,
    "mood: " + mood,
    "weather: " + weather,
    "---",
    "",
    "# " + title,
    "",
    ""
  ].join("\n");
}

module.exports = {
  WEEKDAYS_ZH,
  WEEKDAYS_FULL_ZH,
  BLUR_LOCK_MODES,
  DEFAULT_BLUR_LOCK_MODE,
  normalizeBlurLockMode,
  getBlurLockMode,
  DIARY_MOODS,
  DIARY_WEATHERS,
  DIARY_STICKER_GROUPS,
  findDiaryMood,
  findDiaryWeather,
  DIARY_PROMPTS,
  formatDateKey,
  parseDateKey,
  formatDisplayDate,
  parseDiaryFrontmatter,
  updateDiaryFrontmatter,
  inferDateKeyFromName,
  extractDiaryEntryMeta,
  buildCalendarMonth,
  groupEntriesByMonth,
  computeGrowthStats,
  buildNewDiaryTemplate
};
