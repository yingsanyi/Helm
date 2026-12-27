// Import only normalized facts. Raw report rows, URLs and filenames stay in the dialog.
const { parseCsv, parseXlsx, parseLegacyXls } = require("./document-preview.js");

const METRIC_FIELDS = {
  "播放量": ["播放", "播放数", "播放次数", "视频播放量", "views", "plays"],
  "阅读量": ["阅读", "阅读数", "浏览量", "观看数", "观看量", "图文阅读量", "reads"],
  "曝光量": ["曝光", "曝光数", "展现量", "impressions"],
  "点赞量": ["点赞", "点赞数", "获赞数", "喜欢数", "赞", "likes"],
  "评论量": ["评论", "评论数", "comments"],
  "收藏量": ["收藏", "收藏数", "saves", "favorites"],
  "分享量": ["分享", "分享数", "转发", "转发数", "转发量", "shares"],
  "投币量": ["投币", "投币数", "硬币数", "coins"],
  "弹幕量": ["弹幕", "弹幕数", "danmaku"],
  "新增关注": ["涨粉", "涨粉数", "涨粉量", "新增粉丝数", "新增粉丝", "粉丝增长", "增粉", "新增关注数", "new_followers"],
  "有效咨询": ["咨询", "咨询量", "咨询数", "有效咨询数", "有效咨询量", "leads"],
  "报名量": ["报名", "报名数", "报名人数", "signups"],
  "完播率": ["视频完播率", "完播率(%)", "completion_rate"]
};
const METRICS = Object.keys(METRIC_FIELDS);
// These codes are persisted across devices, so retain them when a display label changes.
const METRIC_CODES = {
  "播放量": "view", "阅读量": "read", "曝光量": "impression", "点赞量": "like",
  "评论量": "comment", "收藏量": "save", "分享量": "share", "投币量": "coin",
  "弹幕量": "chat", "新增关注": "follow", "有效咨询": "lead", "报名量": "signup", "完播率": "completion"
};
const FIELD_LABELS = {
  brand: "品牌", platform: "平台", account: "账号", publicationId: "发布记录编号",
  externalId: "作品 ID", url: "作品链接", title: "作品标题（核对用）", day: "统计日期", mode: "统计口径"
};
const ID_FIELDS = {
  brand: ["品牌名称", "brand"], platform: ["发布平台", "platform"],
  account: ["账户", "账号名称", "账号名", "作者昵称", "账号ID", "账号昵称", "昵称", "account", "account_id"],
  publicationId: ["发布记录ID", "发布编号", "Helm编号", "publication_id"],
  externalId: ["作品编号", "视频ID", "笔记ID", "稿件ID", "BVID", "外部ID", "item_id", "post_id", "external_id"],
  url: ["链接", "视频链接", "笔记链接", "稿件链接", "作品地址", "url", "link"],
  title: ["标题", "作品标题", "笔记标题", "视频标题", "稿件标题", "title"],
  day: ["数据日期", "截止日期", "统计截止日期", "统计时间", "日期", "day", "date"],
  mode: ["口径", "统计类型", "mode"]
};
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_FACTS = 10000;
const LIMITS = { strict: true, maxRows: MAX_FACTS + 1, maxColumns: 100 };
const text = (value) => String(value ?? "").trim();
const header = (value) => text(value).normalize("NFKC").replace(/[\s_-]/g, "").toLowerCase();
const labels = new Map();
for (const [key, aliases] of Object.entries({ ...ID_FIELDS, ...METRIC_FIELDS })) {
  for (const name of [key, FIELD_LABELS[key] || key, ...aliases]) labels.set(header(name), key);
}
function columnName(value) {
  return labels.get(header(value)) || "";
}
function metricName(value) {
  const key = columnName(value);
  return METRICS.includes(key) ? key : "";
}

function csvTemplate() {
  return "\uFEFF" + [...Object.values(FIELD_LABELS), ...METRICS].join(",") + "\r\n";
}

function parseDay(value) {
  const s = text(value);
  // Excel's 1900 date system has a fictitious February 29. Support modern reporting dates.
  if (/^\d{5}(?:\.\d+)?$/.test(s)) return new Date((Math.floor(Number(s)) - 25569) * 86400000).toISOString().slice(0, 10);
  const parts = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]\d\d?:\d\d(?::\d\d(?:\.\d+)?)?Z?)?$/);
  if (!parts) throw new Error("统计日期应为年-月-日。");
  const day = [parts[1], parts[2].padStart(2, "0"), parts[3].padStart(2, "0")].join("-");
  const utc = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) throw new Error("统计日期不存在。");
  return day;
}

function parseMode(value) {
  const mode = text(value).toLowerCase();
  if (["total", "累计", "累积", "总量", "累计值"].includes(mode)) return "total";
  if (["daily", "每日", "单日", "日增", "每日新增", "当日新增", "增量", "单日增量"].includes(mode)) return "daily";
  throw new Error("口径应为累计或单日增量。");
}

function parseValue(metric, input) {
  const raw = text(input).normalize("NFKC");
  if (/^(?:[-—–]+|暂无数据|暂无|N\/A)?$/i.test(raw)) return null;
  const percent = metric === "完播率";
  const s = percent ? raw.replace(/%$/, "") : raw;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?[万亿]?$/.test(s)) throw new Error(metric + "格式错误。");
  const unit = s.endsWith("万") ? 1e4 : s.endsWith("亿") ? 1e8 : 1;
  const value = Number(s.replace(/[万亿,]/g, "")) * unit;
  if (percent) {
    if (value > 100 || unit !== 1) throw new Error("完播率请填写 0 到 100 的百分数。");
    return value;
  }
  const n = Math.round(value);
  if (!Number.isSafeInteger(n) || Math.abs(n - value) > 1e-7) throw new Error(metric + "应为有效的非负整数。");
  return n;
}

function readReport(name, buffer) {
  const ext = text(name).split(".").pop().toLowerCase();
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!bytes.length || bytes.byteLength > MAX_IMPORT_BYTES) throw new Error("请选择非空且不超过 25 MB 的报表。");
  let book;
  if (ext === "csv" || ext === "tsv") {
    const opts = { ...LIMITS, delimiter: ext === "tsv" ? "\t" : undefined };
    let content;
    try {
      const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8";
      content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      content = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    }
    book = { sheets: [{ name: "数据", ...parseCsv(content, opts) }] };
  } else if (ext === "xlsx") {
    book = parseXlsx(bytes, LIMITS);
  } else if (ext === "xls") {
    book = parseLegacyXls(bytes, LIMITS);
  } else {
    throw new Error("请选择 CSV、TSV、XLSX 或 XLS 报表。");
  }
  if (book.truncatedSheets || book.sheets.some((s) => s.truncated)) {
    throw new Error("报表超出限制（24 张表，每表含表头 10,001 行、100 列）。请先拆分报表，未导入任何数据。");
  }
  if (book.sheets.some((s) => s.rows.some((row) => row.some((cell) => text(cell).length > 8192)))) {
    throw new Error("有单元格超出 8,192 字，请移除长文本后导入。");
  }
  return book.sheets;
}

function platformKey(name) {
  const value = header(name);
  if (["b站", "哔哩哔哩", "bilibili"].includes(value)) return "B站";
  if (["小红书", "xhs", "xiaohongshu"].includes(value)) return "小红书";
  if (["抖音", "douyin"].includes(value)) return "抖音";
  return value;
}

// Only known work URLs yield a platform post ID. Never follow short URLs or reuse their credentials.
function urlKeys(value) {
  const result = [];
  let url;
  try { url = new URL(value); } catch { return result; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return result;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  if (!path) return result;
  const known = [
    ["小红书", "xiaohongshu.com", /^\/(?:explore|discovery\/item)\/([\w-]+)$/],
    ["抖音", "douyin.com", /^\/(?:video|note)\/(\d+)$/],
    ["B站", "bilibili.com", /^\/video\/((?:BV|av)\w+)$/]
  ];
  for (const [platform, domain, re] of known) {
    const id = (host === domain || host === "m." + domain) && path.match(re)?.[1];
    if (id) result.push("post:" + platform + ":" + id);
  }
  result.push("url:" + host + path + url.search);
  return result;
}

function matcher(state, publications) {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const brands = new Map(state.brands.map((b) => [b.id, b]));
  const index = new Map();
  const add = (key, p) => {
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(p);
  };
  for (const p of publications) {
    const a = accounts.get(p.accountId);
    if (p.status !== "published" || a?.brandId !== p.brandId || a.platform !== p.platform) continue;
    add("record:" + p.id, p);
    if (p.externalId) {
      add("id:" + p.externalId, p);
      add("post:" + platformKey(p.platform) + ":" + p.externalId, p);
    }
    for (const key of urlKeys(p.url)) {
      add(key, p);
      if (key.startsWith("post:")) add("id:" + key.split(":")[2], p);
    }
  }
  return (record) => {
    const lookups = [];
    if (record.publicationId) lookups.push(["record:" + record.publicationId]);
    if (record.externalId) {
      if (/^[\d.]+e[+-]?\d+$/i.test(record.externalId)) throw new Error("作品 ID 疑似丢失精度，请使用原始文本或完整链接。");
      lookups.push(["id:" + record.externalId]);
    }
    if (record.url) lookups.push(urlKeys(record.url));
    if (!lookups.length) throw new Error("缺少作品 ID 或链接。标题仅供核对。");
    const hits = lookups.map((keys) => new Set(keys.flatMap((k) => Array.from(index.get(k) || []))));
    const found = [...hits[0]].filter((p) => {
      const account = accounts.get(p.accountId);
      const brand = brands.get(p.brandId);
      if (record.brand && ![p.brandId, brand?.name].includes(record.brand)) return false;
      if (record.platform && platformKey(record.platform) !== platformKey(p.platform)) return false;
      if (record.account && ![account.id, account.name, account.identity].includes(record.account)) return false;
      return hits.every((h) => h.has(p));
    });
    if (found.length !== 1) throw new Error(found.length ? "匹配多条作品，请补充账号或发布记录编号。" : "账号或作品未匹配，请核对已发布记录。");
    return found[0];
  };
}

function parseReportRows(state, publications, sheet, { columns, headerIndex = 0, day, mode }) {
  const selected = columns.filter(Boolean);
  if (!selected.some((k) => METRICS.includes(k))) throw new Error("请至少匹配一个指标列。");
  if (!selected.some((k) => ["publicationId", "externalId", "url"].includes(k))) {
    throw new Error("请匹配作品 ID、作品链接或发布记录编号。仅按标题无法准确识别作品。");
  }
  if (new Set(selected).size !== selected.length) throw new Error("一个字段只能匹配一列，请忽略重复列。");
  const resolve = matcher(state, publications);
  const rows = [], issues = [];
  for (let i = headerIndex + 1; i < sheet.rows.length; i++) {
    const raw = sheet.rows[i];
    if (!raw.some((cell) => text(cell))) continue;
    const row = sheet.rowNumbers?.[i] || i + 1;
    const fields = Object.create(null);
    columns.forEach((key, j) => { if (key) fields[key] = text(raw[j]); });
    try {
      if (raw.length > columns.length && raw.slice(columns.length).some((cell) => text(cell))) {
        throw new Error("数据列数超过表头，请核对分隔符。");
      }
      const pub = resolve(fields);
      const when = parseDay(fields.day || day);
      const kind = parseMode(fields.mode || mode);
      const items = [];
      for (const metric of METRICS) {
        const value = parseValue(metric, fields[metric]);
        if (value !== null) items.push({ publicationId: pub.id, brandId: pub.brandId, accountId: pub.accountId, metric, day: when, mode: kind, value, row });
      }
      if (!items.length) throw new Error("缺少可用指标。");
      rows.push(...items);
    } catch (error) {
      issues.push({ row, message: error.message });
    }
    if (rows.length > MAX_FACTS) throw new Error("本批超过 10,000 个指标值，请拆分后导入。");
  }
  return { rows, issues };
}

const factKey = (m) => JSON.stringify([m.brandId, m.accountId, m.publicationId, m.day, m.mode, m.metric]);

// An offline import on a second device must branch the same logical record.
// The publication ID already pins the platform, account and brand.
function metricId(m, id) {
  const value = ["metric", m.publicationId, m.day.replace(/-/g, ""), m.mode, METRIC_CODES[m.metric]].join("_");
  return value.length <= 100 ? value : id("metric");
}

function planFacts(state, rows) {
  if (!rows.length || rows.length > MAX_FACTS) throw new Error("本次需要 1 至 10,000 个有效指标值。");
  for (const m of rows) {
    if (!METRICS.includes(m.metric) || !Number.isFinite(m.value) || parseValue(m.metric, m.value) !== m.value ||
        parseDay(m.day) !== m.day || parseMode(m.mode) !== m.mode) {
      throw new Error("请核对指标、数值、日期和统计口径。");
    }
  }
  return groupFacts(state.metrics, rows);
}

function groupFacts(existing, rows) {
  const grouped = new Map();
  const current = new Map(existing.map((m) => [factKey(m), m]));
  let duplicates = 0;
  for (const m of rows) {
    const key = factKey(m);
    const prev = current.get(key);
    if (prev?.value === m.value) { duplicates++; continue; }
    if (!grouped.has(key)) grouped.set(key, { key, prev, choices: [] });
    const entry = grouped.get(key);
    if (entry.choices.some((choice) => choice.value === m.value)) duplicates++;
    else entry.choices.push(m);
  }
  const entries = [...grouped.values()];
  const conflicts = entries.filter((g) => g.prev || g.choices.length > 1);
  return { entries, conflicts, duplicates, newCount: entries.length - conflicts.length };
}

const reversible = source => source === "import" || source === "page";

function applyFacts(state, plan, selected, source, id, at) {
  const pubs = new Map(state.publications.map((p) => [p.id, p]));
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const current = new Map(state.metrics.map((m, i) => [factKey(m), i]));
  const batchId = id("batch");
  const changes = [];
  for (const { key, prev, choices } of plan.entries) {
    const m = prev || choices.length > 1 ? choices[selected.get(key)] : choices[0];
    if (!m) continue;
    const p = pubs.get(m.publicationId);
    const a = accounts.get(m.accountId);
    const index = current.get(key);
    const old = state.metrics[index];
    if (a?.deleted || p?.status !== "published" || p.accountId !== m.accountId || p.brandId !== m.brandId ||
        a?.brandId !== m.brandId || a.platform !== p.platform || old?.id !== prev?.id ||
        old?.value !== prev?.value || old?.batchId !== prev?.batchId) {
      throw new Error("账号、作品或指标已变更，请重新预览。");
    }
    const { brandId, accountId, publicationId, metric, day, mode, value } = m;
    // Only a report or page import may be undone. A later manual correction or official
    // update severs this chain. [] identifies a value introduced by this batch.
    const previous = reversible(source) ? { priorValues: previousValues(old) } : {};
    changes.push({ index, fact: {
      brandId, accountId, publicationId, metric, day, mode, value,
      id: prev ? prev.id : metricId(m, id), createdAt: at, source, batchId, ...previous
    } });
  }
  if (!changes.length) throw new Error("没有需要保存的指标。");
  for (const { index, fact } of changes) {
    if (index === undefined) state.metrics.push(fact);
    else state.metrics[index] = fact;
  }
  return changes.length;
}

// Keep only the value and provenance. No report contents or file references.
function previousValues(old) {
  if (!old) return [];
  const { source, batchId, value, createdAt } = old;
  const item = { source, batchId, value, createdAt };
  if (!reversible(source) || !Array.isArray(old.priorValues)) return [item];
  return [...old.priorValues, { ...item, reversible: true }];
}

function importBatches(state, brandId) {
  const batches = new Map();
  for (const m of [...state.metrics, ...(state.accountMetrics || [])]) {
    // Older versions didn't record the previous value. Never guess that such
    // an import created a new observation and delete it.
    if (m.brandId !== brandId || !reversible(m.source) || !Array.isArray(m.priorValues)) continue;
    const list = [...m.priorValues.filter((v) => v.reversible && reversible(v.source)), m];
    for (const v of list) {
      if (!v.batchId) continue;
      if (!batches.has(v.batchId)) batches.set(v.batchId, { id: v.batchId, at: v.createdAt, size: 0 });
      batches.get(v.batchId).size++;
    }
  }
  return [...batches.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

function planUndo(state, brandId, batchId) {
  const changes = [];
  if (!brandId || !batchId) return changes;
  for (const current of [...state.metrics, ...(state.accountMetrics || [])]) {
    if (current.brandId !== brandId || !reversible(current.source) || !Array.isArray(current.priorValues)) continue;
    const prior = current.priorValues;
    if (current.batchId === batchId) {
      let restored = null;
      if (prior.length) {
        const last = prior[prior.length - 1];
        const signed = !current.publicationId && current.metric === "净增粉丝" && current.mode === "daily";
        if (!["manual", "official", "import", "page"].includes(last.source) || !Number.isFinite(last.value) ||
            (last.value < 0 && !signed)) {
          throw new Error("原始指标来源不完整，已停止撤销。");
        }
        const { priorValues, ...point } = current;
        restored = { ...point, value: last.value, source: last.source, batchId: last.batchId, createdAt: last.createdAt };
        if (last.reversible && reversible(last.source)) restored.priorValues = prior.slice(0, -1);
      }
      changes.push({ current, restored, action: restored ? "restore" : "remove" });
    } else {
      // Removing A before B must not make a later undo of B resurrect A.
      const remaining = prior.filter((v) => !(v.reversible && reversible(v.source) && v.batchId === batchId));
      if (remaining.length !== prior.length) {
        changes.push({ current, restored: { ...current, priorValues: remaining }, action: "keep" });
      }
    }
  }
  return changes;
}

function undoImport(state, brandId, batchId) {
  const changes = planUndo(state, brandId, batchId);
  if (!changes.length) throw new Error("该批次已撤销或指标已有更新，请重新核对。");
  const updates = new Map(changes.map((c) => [c.current, c.restored]));
  for (const table of ["metrics", "accountMetrics"]) {
    if (state[table]) state[table] = state[table].map((m) => updates.has(m) ? updates.get(m) : m).filter(Boolean);
  }
}

module.exports = {
  METRICS, FIELD_LABELS, MAX_IMPORT_BYTES, metricName, columnName, parseDay, parseMode, parseValue,
  MAX_FACTS, matcher, urlKeys, platformKey, groupFacts, previousValues,
  readReport, parseReportRows, planFacts, applyFacts, factKey, csvTemplate, importBatches, planUndo, undoImport
};
