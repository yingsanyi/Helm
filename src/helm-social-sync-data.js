// Unified, local report reader. Keep workbook names, cell text and row numbers
// in the preview only. No operation in this module opens a URL or reads a file.
const {
  METRICS, MAX_FACTS, columnName, parseDay, parseMode, parseValue, matcher, platformKey, urlKeys,
  factKey, planFacts, applyFacts, groupFacts, previousValues
} = require("./helm-social-import.js");
const { publicUrl } = require("./helm-social-workflow.js");

const ACCOUNT_METRICS = ["粉丝数", "净增粉丝", "互动量", ...METRICS.filter((m) => m !== "完播率")];
const ACCOUNT_ONLY = ["粉丝数", "净增粉丝", "互动量"];
const FIXED_MODE = { "粉丝数": "total", "净增粉丝": "daily" };
const WORK_FIELDS = new Set(["publicationId", "externalId", "url", "title", "publishedAt"]);
const PLATFORM_HEADERS = new Map([
  ["抖音号", "抖音"], ["awemeid", "抖音"], ["小红书号", "小红书"], ["笔记id", "小红书"],
  ["bvid", "B站"], ["bv号", "B站"], ["up主uid", "B站"], ["b站uid", "B站"]
]);
const text = (s) => String(s ?? "").trim();
const norm = (s) => text(s).normalize("NFKC").replace(/[\s_-]/g, "").toLowerCase();
const fail = (message) => { throw new Error(message); };
const labels = new Map();
for (const [key, names] of Object.entries({
  "粉丝数": ["粉丝", "粉丝总数", "总粉丝数", "总粉丝量", "总粉丝", "粉丝总量", "粉丝量", "粉丝人数", "累计粉丝", "累计粉丝数", "期末粉丝数", "followers", "follower_count", "fans", "fans_count"],
  "净增粉丝": ["净增粉", "净涨粉", "净涨粉丝", "净增粉丝数", "净增粉丝量", "粉丝净增", "粉丝净增量", "粉丝净增长", "粉丝净增长数", "净增关注", "净增关注数", "net_followers", "net_fans"],
  "互动量": ["互动", "互动数", "互动次数", "总互动量", "总互动数", "互动总量", "interactions"],
  "新增关注": ["增粉数", "增粉量", "新增粉丝", "新增粉丝量", "涨粉人数", "新增粉丝人数", "新增粉", "新增关注量", "新增关注人数", "新关注", "新关注人数", "新粉丝", "新粉丝数", "粉丝新增", "粉丝新增量", "粉丝增长数", "new_fans"],
  "播放量": ["视频播放", "作品播放量", "播放总量", "稿件播放量", "播放次数", "播放量总计", "play_count", "view_count"],
  "阅读量": ["阅读次数", "浏览", "浏览数", "观看", "观看次数", "read_count"],
  "曝光量": ["展现", "展现数", "曝光次数", "show_count"],
  "点赞量": ["点赞次数", "获赞", "获赞量", "点赞总数", "赞数", "like_count", "digg_count"],
  "评论量": ["评论次数", "评论总数", "comment_count", "reply"],
  "分享量": ["分享次数", "转发次数", "share_count"],
  "收藏量": ["收藏次数", "收藏总数", "collect_count", "favorite"],
  "弹幕量": ["弹幕条数", "danmaku_count"],
  "投币量": ["投币枚数", "硬币", "coin"],
  "完播率": ["播放完成率", "完播比例"],
  account: ["博主昵称", "用户昵称", "账号名", "账户名称", "UP主昵称", "作者名称", "创作者昵称", "account_name", "nickname"],
  identity: ["账号ID", "用户ID", "账户ID", "抖音号", "小红书号", "UP主UID", "B站UID", "UID", "作者ID", "账号标识", "账号编号", "account_id", "user_id"],
  externalId: ["作品标识", "内容ID", "视频编号", "笔记编号", "稿件编号", "视频BVID", "BV号", "稿件BV号", "aweme_id", "video_id", "note_id"],
  title: ["作品", "作品名", "作品名称", "内容标题", "稿件名称", "视频名称", "笔记名称", "作品描述", "视频描述", "作品文案", "稿件", "视频文案", "稿件名", "笔记名"],
  url: ["视频地址", "稿件地址", "笔记地址", "作品URL", "内容链接", "分享链接", "笔记URL", "视频URL", "作品详情链接"],
  publishedAt: ["发布时间", "发布日期", "投稿时间", "投稿日期", "作品发布时间", "笔记发布时间", "视频发布时间", "published_at", "publish_time"],
  status: ["作品状态", "稿件状态", "发布状态", "审核状态", "笔记状态", "视频状态", "状态"],
  visibility: ["可见范围", "可见性", "是否公开", "谁可以看"],
  day: ["统计日", "数据时间", "数据统计日期", "统计截止时间", "数据截止时间", "时间", "stat_date", "date_time"]
})) for (const name of [key, ...names]) labels.set(norm(name), key);

function accountCsvTemplate() {
  return "\uFEFF" + ["平台", "账号", "统计日期", "统计口径", ...ACCOUNT_METRICS].join(",") + "\r\n";
}

function field(input) {
  const name = norm(input);
  const unit = name.match(/\(([万亿])(?:次|个|人|条|枚)?\)$/)?.[1];
  const s = name.replace(/\((?:[万亿]?(?:次|个|人|条|枚)|万|亿|次\/天|%)\)$/, "");
  const find = (name) => labels.get(name) || columnName(name);
  const key = find(s);
  if (key) return { key, unit };
  // "日增粉丝" counts additions. Removing the prefix first would mistakenly
  // turn it into a total follower snapshot.
  if (/^(?:(?:当日|今日|每日|单日)新增|日增)(?:粉丝|关注)(?:数|量|人数)?$/.test(s)) {
    return { key: "新增关注", mode: "daily", unit };
  }
  const prefix = s.match(/^(累计|累积|总|当日新增|每日新增|今日新增|单日|日增|当日|今日|每日|新增)(.+)$/);
  if (prefix) {
    const metric = find(prefix[2]);
    if (METRICS.includes(metric) || ACCOUNT_ONLY.includes(metric)) {
      return { key: metric, mode: /^[累总]/.test(prefix[1]) ? "total" : "daily", unit };
    }
  }
  return { key: "" };
}

function sheetFields(sheet) {
  if (!Array.isArray(sheet.rows) || sheet.truncated) fail("工作表未读完整，请先拆分报表。");
  // Exporters often insert a report name, an account and a blank line above the header.
  const candidates = sheet.rows.slice(0, 25).map((row, index) => {
    const cols = Array.from(row, field);
    const metrics = cols.filter(({ key }) => METRICS.includes(key) || ACCOUNT_ONLY.includes(key));
    return { index, cols, score: metrics.length ? cols.filter((c) => c.key).length : 0 };
  });
  const best = candidates.sort((a, b) => b.score - a.score)[0];
  if (!best?.score) fail("未找到可识别的统计表头。");
  const keys = best.cols.map((f) => f.key).filter(Boolean);
  const ids = keys.filter((key) => !METRICS.includes(key) && !ACCOUNT_ONLY.includes(key));
  if (new Set(ids).size !== ids.length) fail("表头中有重复的标识列，请核对后重试。");
  const platforms = new Set(sheet.rows[best.index].map(v => PLATFORM_HEADERS.get(norm(v))).filter(Boolean));
  if (platforms.size > 1) fail("表头包含多个平台的标识，请拆成单独的报表。");
  return { ...best, platform: [...platforms][0], works: keys.some((key) => WORK_FIELDS.has(key)) };
}

function normalizeDay(value) {
  const raw = text(value).normalize("NFKC");
  if (!raw) fail("缺少统计日期，请提供日期列或明确指定统计日。");
  return parseDay(raw.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"));
}

function publicationTime(input) {
  if (!input || /^[-—]+$/.test(input)) return "";
  if (/^\d{5}(?:\.\d+)?$/.test(input)) {
    const date = new Date(Math.round((Number(input) - 25569) * 86400000));
    return input.includes(".") ? date.toISOString() : date.toISOString().slice(0, 10);
  }
  const parts = text(input).match(/^(.+?)(?:[ T](\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d\d:?\d\d)?)?$/);
  const day = normalizeDay(parts?.[1]);
  if (!parts[2]) return day;
  const value = new Date(day + "T" + parts[2].replace(/^(\d):/, "0$1:") + (parts[3] || ""));
  if (!Number.isFinite(value.getTime())) fail("发布时间无效。");
  return value.toISOString();
}

function metricValue(metric, input, unit) {
  const raw = text(input).normalize("NFKC");
  const negative = metric === "净增粉丝" && /^[-−]\d/.test(raw);
  const digits = negative ? raw.slice(1) : raw.replace(/^\+(?=\d)/, "");
  const value = parseValue(metric, unit && /\d$/.test(digits) ? digits + unit : digits);
  return negative ? -value : value;
}

function scopeFor(state, account) {
  const current = state.accounts.find((a) => a.id === account?.id);
  const brand = state.brands.find((b) => b.id === current?.brandId);
  if (!brand || current.active === false || account.brandId !== current.brandId ||
      account.platform !== current.platform || (account.identity || "") !== (current.identity || "")) {
    fail("账号不存在、已停用或信息已发生变化。");
  }
  const platform = platformKey(current.platform);
  return function verify(fields) {
    if (fields.brand && ![brand.id, brand.name].includes(fields.brand)) fail("报表品牌与当前账号不符。");
    if (fields.platform && platformKey(fields.platform) !== platform) fail("报表平台与当前账号不符。");
    if (fields.identity && ![current.id, current.identity].includes(fields.identity)) fail("账号标识不匹配，请先核对账号设置。");
    if (fields.account && ![current.id, current.name, current.identity].includes(fields.account)) fail("报表账号与当前账号不符。");
    const label = fields.identity || fields.account;
    if (label && state.accounts.some((a) => !a.deleted && a.id !== current.id && (!fields.brand || a.brandId === current.brandId) &&
        (!fields.platform || platformKey(a.platform) === platform) &&
        (fields.identity ? a.identity === label : [a.name, a.identity].includes(label)))) {
      fail("存在同名账号或相同标识，请补充平台和账号标识。");
    }
  };
}

// The same deterministic local key lets the revision store surface concurrent
// imports on two computers. Matching still requires the real platform IDs.
function stableKey(...parts) {
  let a = 0x811c9dc5, b = 5381;
  for (const c of JSON.stringify(parts)) {
    a = Math.imul(a ^ c.codePointAt(0), 0x01000193);
    b = Math.imul(b, 33) ^ c.codePointAt(0);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

function postKeys(url, externalId) {
  const keys = urlKeys(url);
  const fromURL = keys.find((key) => key.startsWith("post:"))?.split(":")[2];
  return [...new Set([externalId, fromURL].filter(Boolean).map((id) => "id:" + id).concat(keys))];
}

function cleanWork(fields, account) {
  const record = { publicationId: fields.publicationId, externalId: fields.externalId || "", url: "" };
  const platform = platformKey(account.platform);
  // Spreadsheet exports may wrap the original ID as text to keep all digits.
  record.externalId = record.externalId.replace(/^="([\w-]+)"$/, "$1").replace(/^'(?=\d+$)/, "");
  if (record.externalId && (!/^[\w-]{1,150}$/.test(record.externalId) ||
      /^\d+(?:\.\d*)?e[+-]?\d+$/i.test(record.externalId))) fail("作品编号无效或已丢失精度，请使用原始文本编号。");
  if (fields.url) {
    if (!["小红书", "抖音", "B站"].includes(platform)) fail("该平台请使用作品编号匹配。");
    record.url = publicUrl(fields.url, platform);
    if (!record.url || record.url.length > 512) fail("作品链接无效，请核对平台和链接。");
    const key = urlKeys(record.url).find((k) => k.startsWith("post:"));
    const short = /^(?:www\.)?(xhslink\.com|v\.douyin\.com|b23\.tv)$/i.test(new URL(record.url).hostname);
    if (!key && !short) fail("请提供作品详情页链接。");
    const fromURL = key?.split(":")[2];
    if (record.externalId && fromURL && record.externalId !== fromURL) fail("作品编号与链接不一致。");
    if (!record.externalId && fromURL) record.externalId = fromURL;
  }
  if (!record.publicationId && !record.externalId && !record.url) fail("缺少作品编号或链接，不能仅按标题匹配。");
  return record;
}

function historicalPost(account, record, title, publishedAt) {
  if (!title || /^[-—]+$/.test(title) || title.length > 300 || /(?:https?:\/\/|[\r\n]|\[\[|<\/?\w+|(?:token|cookie|password|api[_-]?key)\s*[:=])/i.test(title)) {
    fail("未匹配的历史作品需要有效标题。");
  }
  const suffix = stableKey(account.platform, record.externalId || record.url);
  const common = {
    brandId: account.brandId, versionId: "sync-version-" + suffix, imported: true, title, body: "",
    sourcePaths: [], originPaths: [], assetPaths: [], shareIds: []
  };
  const work = { ...common, id: "sync-work-" + suffix, topicId: "", targetId: account.id };
  const pub = {
    ...common, id: "sync-release-" + suffix, workId: work.id, platform: account.platform, accountId: account.id,
    accountIdentity: account.identity || "", status: "published", publishedAt, url: record.url, externalId: record.externalId,
    cover: "", scheduledAt: "", tags: "", attempts: []
  };
  return { work, pub };
}

function publicationResolver(state, account, parsed) {
  const owned = state.publications.filter((p) => p.accountId === account.id && p.brandId === account.brandId);
  const find = matcher(state, owned);
  const prior = new Map();
  const staged = new Map();
  const ids = new Set([...state.publications, ...state.works].map((p) => p.id));
  for (const pub of state.publications) {
    if (platformKey(pub.platform) !== platformKey(account.platform)) continue;
    for (const key of postKeys(pub.url, pub.externalId)) {
      if (!prior.has(key)) prior.set(key, new Set());
      prior.get(key).add(pub.id);
    }
  }
  return (fields) => {
    if ((fields.status && !/^(?:正常|发布成功|已发布|公开|已公开|审核通过|已通过|已上线|published|public)$/i.test(fields.status)) ||
        (fields.visibility && !/^(?:是|公开|全部可见|所有人可见|公开可见|所有人|public)$/i.test(fields.visibility))) {
      fail("作品尚未确认公开，请先核对发布状态与可见范围。");
    }
    const record = cleanWork(fields, account);
    const keys = postKeys(record.url, record.externalId);
    const hits = new Set(keys.flatMap((key) => [...(prior.get(key) || [])]));
    if (record.publicationId || hits.size) {
      const pub = find(record);
      if (hits.size > 1 || (pub.accountIdentity && pub.accountIdentity !== account.identity)) {
        fail("作品归属不明确，请核对账号标识。");
      }
      return pub;
    }
    const batch = new Set(keys.map((key) => staged.get(key)).filter(Boolean));
    if (batch.size > 1) fail("本批次中作品编号与链接冲突。");
    const publishedAt = publicationTime(fields.publishedAt);
    let pub = [...batch][0];
    if (pub) {
      if ((pub.externalId && record.externalId && pub.externalId !== record.externalId) ||
          (pub.publishedAt && publishedAt && pub.publishedAt !== publishedAt)) fail("本批次中同一作品的标识或发布时间不一致。");
      if (!pub.publishedAt) pub.publishedAt = publishedAt;
      if (!pub.url) pub.url = record.url;
      if (!pub.externalId) pub.externalId = record.externalId;
    } else {
      const pair = historicalPost(account, record, fields.title, publishedAt);
      if (ids.has(pair.work.id) || ids.has(pair.pub.id)) fail("作品标识已被使用，请先核对发布记录。");
      ids.add(pair.work.id);
      ids.add(pair.pub.id);
      parsed.works.push(pair.work);
      parsed.publications.push(pair.pub);
      pub = pair.pub;
    }
    for (const key of keys) staged.set(key, pub);
    return pub;
  };
}

function parseSyncSheets(state, account, sheets, { day, mode = "total" } = {}) {
  const verify = scopeFor(state, account);
  const parsed = { rows: [], issues: [], works: [], publications: [] };
  const resolve = publicationResolver(state, account, parsed);
  for (const sheet of sheets) {
    const name = text(sheet.name).slice(0, 100);
    let head;
    try {
      head = sheetFields(sheet);
      if (head.platform) verify({ platform: head.platform });
      for (const row of sheet.rows.slice(0, head.index)) {
        const first = text(row[0]).split(/[:：]/);
        const key = field(first[0]).key;
        if (["account", "identity", "brand", "platform"].includes(key)) verify({ [key]: text(first[1] || row[1]) });
      }
    } catch (error) {
      parsed.issues.push({ sheet: name, row: 1, message: error.message });
      continue;
    }
    for (let i = head.index + 1; i < sheet.rows.length; i++) {
      const row = sheet.rowNumbers?.[i] || i + 1;
      const raw = sheet.rows[i];
      if (!raw.some((v) => text(v))) continue;
      try {
        if (raw.length > head.cols.length && raw.slice(head.cols.length).some((v) => text(v))) fail("数据列数超过表头。");
        const fields = Object.create(null);
        const values = [];
        head.cols.forEach(({ key, mode: explicit, unit }, j) => {
          if (!key) return;
          if (METRICS.includes(key) || ACCOUNT_ONLY.includes(key)) {
            const value = metricValue(key, raw[j], unit);
            if (value !== null) values.push({ metric: key, value, explicit });
          } else fields[key] = text(raw[j]);
        });
        if (!fields.platform) fields.platform = head.platform;
        verify(fields);
        if (!values.length) fail("缺少可用指标。");
        const when = normalizeDay(fields.day || day);
        const kind = parseMode(fields.mode || mode);
        if (values.some((v) => head.works ? ACCOUNT_ONLY.includes(v.metric) : v.metric === "完播率")) {
          fail("账号与作品指标混在同一行，请拆分到不同工作表。");
        }
        const p = head.works ? resolve(fields) : null;
        for (const { metric, value, explicit } of values) {
          parsed.rows.push({
            brandId: account.brandId, accountId: account.id, ...(p ? { publicationId: p.id } : {}),
            day: when, mode: FIXED_MODE[metric] || explicit || kind, metric, value, sheet: name, row,
            accountMatched: !!(fields.account || fields.identity)
          });
        }
      } catch (error) {
        parsed.issues.push({ sheet: name, row, message: error.message });
      }
      if (parsed.rows.length > MAX_FACTS) fail("本批超过 10,000 个指标值，请拆分后同步。");
    }
  }
  return parsed;
}

function validateAccountPoint(m) {
  if (!ACCOUNT_METRICS.includes(m.metric) || !Number.isSafeInteger(m.value) ||
      (m.value < 0 && m.metric !== "净增粉丝") || parseDay(m.day) !== m.day ||
      !["total", "daily"].includes(m.mode)) fail("请核对账号指标、数值、日期和口径。");
  if (m.metric === "粉丝数" && m.mode !== "total") fail("粉丝数只能使用累计口径。");
  if (m.metric === "净增粉丝" && m.mode !== "daily") fail("净增粉丝只能使用单日增量。");
}

function planSync(state, parsed) {
  const { rows, works = [], publications = [], issues = [] } = parsed;
  if (!Array.isArray(rows) || rows.length > MAX_FACTS) fail("每次同步最多写入 10,000 个指标值。");
  const account = rows.length ? state.accounts.find((a) => a.id === rows[0].accountId) : null;
  if (rows.length) scopeFor(state, account);
  const posts = new Map([...state.publications, ...publications].map((p) => [p.id, p]));
  const accountRows = [], workRows = [];
  for (const row of rows) {
    if (row.accountId !== account.id || row.brandId !== account.brandId) fail("每个批次只能同步一个账号。");
    if (row.publicationId) {
      const p = posts.get(row.publicationId);
      if (p?.status !== "published" || p.accountId !== account.id || p.brandId !== account.brandId ||
          p.platform !== account.platform || (p.accountIdentity && p.accountIdentity !== account.identity)) {
        fail("请核对作品的所属账号与发布状态。");
      }
      workRows.push(row);
    } else {
      validateAccountPoint(row);
      accountRows.push(row);
    }
  }
  const a = groupFacts(state.accountMetrics || [], accountRows);
  const w = workRows.length ? planFacts(state, workRows) : { entries: [], duplicates: 0, newCount: 0 };
  const entries = [...a.entries, ...w.entries];
  for (const entry of entries) if (entry.prev) entry.prev = { ...entry.prev };
  return {
    entries, conflicts: entries.filter((e) => e.prev || e.choices.length > 1),
    duplicates: a.duplicates + w.duplicates, newCount: a.newCount + w.newCount,
    works, publications, issues,
    account: account && { id: account.id, brandId: account.brandId, platform: account.platform, identity: account.identity || "" }
  };
}

function stageHistory(next, plan, wanted, at) {
  const { account } = plan;
  const works = new Map(plan.works.map((w) => [w.id, w]));
  const workIds = new Set(next.works.map((w) => w.id));
  const postIds = new Set(next.publications.map((p) => p.id));
  const linked = new Set(next.publications.filter((p) => p.platform === account.platform)
    .flatMap((p) => postKeys(p.url, p.externalId)));
  for (const pub of plan.publications) {
    if (!wanted.has(pub.id)) continue;
    const work = works.get(pub.workId);
    const keys = postKeys(pub.url, pub.externalId);
    if (!pub.imported || !work?.imported || !pub.title || pub.status !== "published" ||
        pub.platform !== account.platform || pub.accountId !== account.id || pub.brandId !== account.brandId ||
        work.brandId !== account.brandId || workIds.has(pub.workId) || postIds.has(pub.id) ||
        !keys.length || keys.some((key) => linked.has(key))) {
      fail("历史作品或其归属已变化，请重新预览。");
    }
    workIds.add(pub.workId);
    postIds.add(pub.id);
    for (const key of keys) linked.add(key);
    next.works.push({ ...work, createdAt: at, updatedAt: at });
    next.publications.push({ ...pub, createdAt: at, updatedAt: at });
  }
}

// Only explicit column choices may replace conflicting observations. Prepare all
// tables before assigning so a stale account or work never causes a partial import.
function applySync(state, plan, selected, source, id, at) {
  const chosen = selected || new Map();
  const entries = plan.entries.filter((e) => {
    if (!e.prev && e.choices.length === 1) return true;
    const index = chosen.get(e.key);
    return Number.isInteger(index) && !!e.choices[index];
  });
  if (!entries.length) return 0;
  if (!["manual", "import", "official", "page"].includes(source)) fail("数据来源无效。");
  scopeFor(state, plan.account);
  const batchId = id("batch");
  const next = {
    ...state, metrics: [...state.metrics], accountMetrics: [...(state.accountMetrics || [])],
    works: [...state.works], publications: [...state.publications]
  };
  const workEntries = entries.filter((e) => e.choices[0].publicationId);
  if (workEntries.length) {
    stageHistory(next, plan, new Set(workEntries.map((e) => e.choices[0].publicationId)), at);
    applyFacts(next, { entries: workEntries }, chosen, source, (prefix) => prefix === "batch" ? batchId : id(prefix), at);
  }
  const current = new Map(next.accountMetrics.map((m, i) => [factKey(m), i]));
  for (const { key, prev, choices } of entries) {
    const m = choices[prev || choices.length > 1 ? chosen.get(key) : 0];
    if (m.publicationId) continue;
    validateAccountPoint(m);
    const index = current.get(key);
    const old = next.accountMetrics[index];
    if (m.brandId !== plan.account.brandId || m.accountId !== plan.account.id || key !== factKey(m) ||
        old?.id !== prev?.id || old?.source !== prev?.source || old?.value !== prev?.value ||
        old?.batchId !== prev?.batchId) fail("账号指标已变化，请重新预览。");
    const { brandId, accountId, metric, value, day, mode } = m;
    const fact = {
      id: old?.id || "am-" + stableKey(key), brandId, accountId, metric, value, day, mode, source, batchId, createdAt: at
    };
    if (source === "import" || source === "page") fact.priorValues = previousValues(old);
    if (old) next.accountMetrics[index] = fact;
    else next.accountMetrics.push(fact);
  }
  Object.assign(state, next);
  return entries.length;
}

module.exports = { ACCOUNT_METRICS, accountCsvTemplate, parseSyncSheets, planSync, applySync };
