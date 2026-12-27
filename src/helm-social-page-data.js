// The guest supplies short, visible label/value pairs only. Treat every field
// as untrusted. Neither diagnostics nor candidates echo arbitrary page text.
const { parseDay, parseValue, platformKey } = require("./helm-social-import.js");

const PLATFORMS = ["小红书", "抖音", "B站"];
const LABELS = new Map();
for (const [metric, terms] of Object.entries({
  "粉丝数": ["粉丝"],
  "净增粉丝": ["净增粉丝", "净增粉", "净涨粉丝", "净涨粉", "粉丝净增", "粉丝净增长", "净增关注"],
  "新增关注": ["新增关注", "新增粉丝", "新增粉", "涨粉", "增粉", "粉丝新增", "新粉丝"],
  "互动量": ["互动"],
  "播放量": ["播放", "视频播放", "作品播放"],
  "阅读量": ["阅读", "浏览", "图文阅读"],
  "曝光量": ["曝光", "展现"],
  "点赞量": ["赞", "获赞", "点赞", "喜欢"],
  "收藏量": ["收藏"],
  "分享量": ["分享", "转发"],
  "评论量": ["评论"]
})) for (const term of terms) LABELS.set(term, metric);

const PLATFORM_LABELS = {
  "小红书": new Map([["笔记阅读", "阅读量"], ["笔记浏览", "阅读量"], ["笔记观看", "阅读量"],
    ["观看", "阅读量"], ["笔记曝光", "曝光量"]]),
  "抖音": new Map([["稿件播放", "播放量"]]),
  "B站": new Map([["稿件播放", "播放量"], ["弹幕", "弹幕量"], ["投币", "投币量"]])
};

const TIME = /^(今日|今天|昨日|昨天|\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)/;
const RANGE = /(?:近|过去|最近|上|本)(?:\d+|[一二三四五六七八九十百两]+)?(?:天|日|周|月|季度?|年|小时)|\d(?:日|天|小时)|至\d{4}|[~～—]|环比|同比|对比|较昨|日均/;
const OMIT_PERIOD = "已跳过多日汇总、比较值或统计范围不明的数据。请切换到单日或累计视图。";
const OMIT_NUMBER = "部分数值缺失或格式不明确，已跳过。";
const OMIT_CONFLICT = "同一指标出现不同数值，已跳过冲突项。请在单一统计视图中重试。";

function text(value, limit) {
  if (typeof value !== "string" || value.length > limit || value.includes("\0") || /\p{Cf}/u.test(value)) return null;
  return value.normalize("NFKC").trim();
}

function dateHint(raw) {
  if (raw === "今日" || raw === "今天") return "今日";
  if (raw === "昨日" || raw === "昨天") return "昨日";
  if (!raw) return "";
  try { return parseDay(raw); } catch { return null; }
}

function contextOf(raw) {
  // Never turn an aggregate for a rolling period into a single calendar day.
  if (!raw) return { day: "", mode: "" };
  const context = raw.replace(/\s+/g, "").replace(/(?:数据|表现)$/, "")
    .replace(/^(?:数据时间:|统计周期:|统计日期:|数据概览|数据统计|数据总览|核心数据)/, "");
  if (/^(?:累计|累积|总计|历史累计)$/.test(context)) return { day: "", mode: "total" };
  if (/^(?:单日|当日|日增|单日增量)$/.test(context)) return { day: "", mode: "daily" };
  const input = context.replace(/^(?:数据)?截[止至]/, "");
  const matched = input.match(TIME)?.[0];
  const day = dateHint(matched);
  if (!day || input !== matched) return null;
  return { day, mode: input === context ? "" : "total" };
}

function validUnit(metric, count) {
  if (count === "人" || count === "位") return ["粉丝数", "净增粉丝", "新增关注"].includes(metric);
  if (count === "枚") return metric === "投币量";
  if (count === "条") return metric === "评论量" || metric === "弹幕量";
  if (count === "次") return metric !== "粉丝数" && metric !== "净增粉丝";
  return true;
}

function readLabel(platform, raw) {
  let name = raw.replace(/\s+/g, "").replace(/:$/, "");
  const date = name.match(TIME)?.[0] || "";
  name = name.slice(date.length);
  const unit = name.match(/\(([万亿]?)([个次人位枚条]?)\)$/);
  if (unit) name = name.slice(0, -unit[0].length);
  const prefix = name.match(/^(累计|累积|总计|总|当日|单日|日增|新增)/)?.[0] || "";
  name = name.slice(prefix.length);
  const suffix = name.match(/(?:总数|总量|人数|次数|枚数|条数|量|数)$/)?.[0] || "";
  name = name.slice(0, name.length - suffix.length);
  const increase = prefix === "新增" || prefix === "日增";
  if (increase && /^(?:粉丝|粉|关注)$/.test(name)) name = "新增关注";
  const metric = LABELS.get(name) || PLATFORM_LABELS[platform].get(name);
  if (!metric) return null;
  if (!validUnit(metric, suffix[0]) || !validUnit(metric, unit?.[2])) return null;
  const total = /^(?:累计|累积|总)/.test(prefix) || suffix.startsWith("总");
  const daily = increase || /^(?:当日|单日)$/.test(prefix);
  if (total && daily) return null;
  return { metric, label: raw.replace(/\s+/g, ""), unit: unit?.[1] || "", day: dateHint(date),
    mode: total ? "total" : daily ? "daily" : "" };
}

function numberOf(raw, { metric, unit }, mode) {
  const input = text(typeof raw === "number" ? String(raw) : raw, 32);
  if (!input) return null;
  const parts = input.match(/^([+−-]?)([\d,.]+)\s*([万亿]?)\s*([人位个条次枚]?)$/);
  if (!parts) return null;
  const [, sign, digits, suffix, count] = parts;
  if (unit && suffix && suffix !== unit) return null;
  if (!validUnit(metric, count)) return null;
  if (sign && (mode !== "daily" || (sign !== "+" && metric !== "净增粉丝"))) return null;
  const scale = suffix || unit;
  let n;
  try { n = parseValue(metric, digits + scale); } catch { return null; }
  if (!Number.isSafeInteger(n)) return null;
  return { value: sign && sign !== "+" && n ? -n : n, approximate: !!scale };
}

function parsePageMetrics(platform, cards) {
  const key = typeof platform === "string" ? platformKey(platform) : "";
  if (!PLATFORMS.includes(key)) return { items: [], issues: ["此平台暂不支持读取账号指标。"] };
  if (!Array.isArray(cards) || cards.length > 256) return { items: [], issues: ["页面数据异常，请打开账号概览后重试。"] };
  const found = new Map();
  const issues = new Set();
  for (const card of cards) {
    const raw = text(card?.label, 40);
    if (!raw) continue;
    const parsed = readLabel(key, raw);
    if (!parsed) {
      if (RANGE.test(raw)) issues.add(OMIT_PERIOD);
      continue;
    }
    const context = text(card.context ?? "", 48);
    const scope = context === null ? null : contextOf(context);
    const { metric, label } = parsed;
    const fixed = metric === "粉丝数" ? "total" : metric === "净增粉丝" ? "daily" : "";
    if (!scope || parsed.day === null || (scope.day && parsed.day && scope.day !== parsed.day) ||
        new Set([parsed.mode, scope.mode, fixed].filter(Boolean)).size > 1) {
      issues.add(OMIT_PERIOD);
      continue;
    }
    const day = parsed.day || scope.day;
    const explicit = parsed.mode || scope.mode || fixed;
    const mode = explicit || (day || metric === "新增关注" ? "daily" : "total");
    const count = numberOf(card.value, parsed, mode);
    if (!count) {
      issues.add(OMIT_NUMBER);
      continue;
    }
    const item = { metric, ...count, mode, label, hint: day || (explicit === "total" ? "累计" : ""),
      needsReview: !day || (!explicit && /^\d/.test(day)) || count.approximate };
    const id = [metric, mode, day].join("|");
    const prev = found.get(id);
    if (prev === null) continue;
    if (prev && prev.value !== item.value) {
      found.set(id, null);
      issues.add(OMIT_CONFLICT);
    } else if (!prev || (prev.approximate && !item.approximate)) found.set(id, item);
  }
  const items = [...found.values()].filter(Boolean);
  if (!items.length && !issues.size) issues.add("没有识别到账号指标，请打开创作后台的账号数据概览。");
  return { items, issues: [...issues] };
}

module.exports = { parsePageMetrics };
