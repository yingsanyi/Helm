const { stripAsciiControl } = require("./dom-utils.js");
const NDRC = "https://zfxxgk.ndrc.gov.cn/web/";
const CAAC = "https://www.caac.gov.cn";
const TIMEOUT = 10000;
const MAX_CHARS = 512 * 1024;
const LIMIT = 8;
const TOPIC = /低空(?!风切变|无线电高度表)|无人驾驶航空|无人机|无人直升机|无人飞行器|电动垂直起降|eVTOL/i;
const EXCLUDE = /会议|召开|座谈|调研|举办|培训班|课题征集|招聘|采购|招标|新闻发布|研讨会|项目申报|答复函/;
const NDRC_ARTICLE = /^https:\/\/zfxxgk\.ndrc\.gov\.cn\/web\/iteminfo\.jsp\?id=[1-9]\d{0,9}$/;
const CAAC_ARTICLE = /^https:\/\/www\.caac\.gov\.cn\/(?:hdjl\/yjzj|xxgk\/fdzdgknr\/(?:gfxwj|zcfb|zfgw|zcjd|tzgg|mhgz|flfg|bzgf)(?:\/[a-z]{2,12})?)\/art\/20\d\d\/art_(?:[0-9a-f]{32}|\d{6,12})\.html$/;

function isPolicyUrl(url) {
  return typeof url === "string" && (NDRC_ARTICLE.test(url) || CAAC_ARTICLE.test(url));
}

// Fixed public queries used by the CAAC information disclosure and consultation
// pages. The CMS spells this parameter "bulidstatic". Never execute its scripts
// or request links found in the response.
function caacList(title) {
  const params = new URLSearchParams({
    parseType: "bulidstatic",
    ...(title ? { unitType: "ajax-xxgk" } : {}),
    webId: "K80A50hQWWMiQ0fSgpGOd", tplSetId: "amnivboUaoS4g1mqd2u8A",
    pageType: "column", tagId: title ? "政府信息公开检索" : "二级栏目_list1",
    editType: "null", pageId: title ? "DOezZMFu10VTHYdG98M94" : "AO8HKH6HSWKvWvxtLUtKc"
  });
  if (title) params.set("paramJson", JSON.stringify({ pageNo: 1, pageSize: 100, search: JSON.stringify({ title }) }));
  return CAAC + "/api-gateway/jpaas-publish-server/front/page/build/unit?" + params;
}

const feeds = [
  { name: "国家发展改革委低空司", url: NDRC + "dirlist.jsp?UnitId=131", ndrc: true },
  { name: "民航局无人机文件", url: caacList("无人") },
  { name: "民航局低空文件", url: caacList("低空") },
  { name: "民航局意见征集", url: caacList(), consultation: true }
];

function plain(value) {
  return stripAsciiControl(
    value.replace(/<[^<>]*>/g, "")
      .replace(/&(?:nbsp|emsp|ensp);/gi, " ").replace(/&amp;/gi, "&")
      .replace(/&#(x[\da-f]{1,6}|\d{1,7});/gi, (_, code) => {
        const n = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
        return n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
      }),
    { stripC1: true }
  )
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
}

function chinaDay(ms) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
}

function classify(title, url) {
  if (!TOPIC.test(title) || EXCLUDE.test(title)) return "";
  if (/征求|征询|意见稿|草案/.test(title) || url.includes("/hdjl/yjzj/")) return "征求意见";
  if (/解读|图读懂|答记者问/.test(title) || url.includes("/zcjd/")) return "政策解读";
  if (url.includes("/bzgf/xybz/")) return "行业标准";
  if (url.includes("/bzgf/gjbz/")) return "国家标准";
  if (/通知|公告|规定|意见|条例|办法|标准|规范|程序|细则|规则|指南|要求|方案|规划|指引|决定|通告|复函/.test(title)) return "政策发布";
  return "";
}

function describe(kind, title, number, body, date, url) {
  if (kind === "征求意见") {
    const stamp = /<span\s+class=["']progress-time["']>\s*(\d{13})\s*<\/span>/i.exec(body)?.[1];
    const deadline = stamp && chinaDay(Number(stamp));
    const group = /等([一二三四五六七八九十\d]+项民航行业标准)/.exec(title)?.[1];
    const scope = group ? group + "一并征求意见" : "公开征求意见";
    return deadline && deadline >= date
      ? scope + "，反馈截止日为 " + deadline + "。"
      : scope + "，反馈方式和期限见原文。";
  }
  const subject = /《([^《》]+)》/.exec(title)?.[1];
  if (kind === "政策解读") return subject ? "官方对《" + subject + "》的解读，具体条款以正式文件为准。" : "政策解读，具体条款以正式文件为准。";
  if (kind.endsWith("标准") && number) return (kind === "行业标准" ? "民航" : "") + kind + "编号为 " + number + "。";
  const category = url.startsWith(NDRC) ? "国家发展改革委低空司办理的文件" :
    url.includes("/gfxwj/") ? "民航局规范性文件" : "民航局公开文件";
  if (number) return category + "，文号为" + number.replace(/\s+号$/, "号") + "。";
  return category + "，内容涉及" + (subject || title.replace(/^关于/, "").replace(/的(?:通知|公告)$/, "")) + "。";
}

function parseList(html, feed, now) {
  const clean = html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|svg)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "");
  const today = chinaDay(now);
  const since = chinaDay(now - 365 * 86400000);
  const rows = [];
  let recognized = false;
  const blocks = feed.consultation ? clean.split(/<\/li\s*>/i, 301) : clean.split(/<\/tr\s*>/i, 301);
  for (const block of blocks.slice(0, -1)) {
    const start = block.search(feed.consultation ? /<li\b/i : /<tr\b/i);
    if (start < 0 || block.length - start > 8192) continue;
    const body = block.slice(start);
    const cells = [...body.matchAll(/<td\b[^<>]*>([\s\S]*?)<\/td\s*>/gi)].map((m) => m[1]);
    const link = /<a\b([^<>]*)>([\s\S]*?)<\/a\s*>/i.exec(feed.consultation ? body : cells[1] || "");
    if (!link) continue;
    const href = /\shref\s*=\s*["']([^"'<>]+)["']/i.exec(link[1])?.[1];
    if (!href) continue;
    const url = feed.ndrc ? NDRC + href : CAAC + href;
    if (!isPolicyUrl(url) || !!feed.consultation !== url.includes("/hdjl/yjzj/")) continue;
    // The table columns are 制发日期 / 发文日期. The consultation list has
    // separate publication and deadline fields, plus a short mobile date.
    const rawDate = feed.consultation ? /<span\s+class=["']date["']>([^<>]+)<\/span>/i.exec(body)?.[1] : cells[2];
    const date = plain(rawDate || "").replace(/^(\d{4})年(\d\d)月(\d\d)日$/, "$1-$2-$3");
    if (!/^20\d\d-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date) continue;
    recognized = true;
    if (date > today || date < since) continue;
    let title = plain(link[2]).replace(/^(?:进行中|已结束|发布\s*[|丨])\s*/, "");
    const reference = feed.ndrc && /[（(]([^()（）]{1,45}〔\d{4}〕\s*\d+\s*号)[)）]$/.exec(title);
    if (reference) title = title.slice(0, reference.index).trim();
    const number = reference ? reference[1] : plain(cells[3] || "");
    if (!title || title.length > 250 || number.length > 60 || /[<>]|https?:|javascript:|&(?:lt|gt);/i.test(title + number)) continue;
    const kind = classify(title, url);
    if (!kind) continue;
    const source = feed.ndrc ? "国家发展改革委" : "中国民航局";
    const summary = describe(kind, title, number, body, date, url);
    rows.push({ item: { title, url, date, source, kind, summary }, number });
  }
  return recognized ? rows : "未能识别栏目数据。";
}

async function fetchList(requestUrl, feed, now) {
  let timer;
  const timeout = new Error();
  try {
    const response = await Promise.race([
      requestUrl({ url: feed.url, method: "GET", headers: { Accept: feed.ndrc ? "text/html" : "application/json" }, throw: false }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeout), TIMEOUT); })
    ]);
    if (response?.status !== 200) return Number.isInteger(response?.status) ? "请求失败 (HTTP " + response.status + ")。" : "请求失败。";
    const text = response.text;
    if (typeof text !== "string") return "数据格式异常。";
    if (text.length > MAX_CHARS) return "响应过大。";
    if (feed.ndrc) return parseList(text, feed, now);
    const result = JSON.parse(text);
    if (result?.success !== true || typeof result.data?.html !== "string") return "数据格式异常。";
    return parseList(result.data.html, feed, now);
  } catch (err) {
    return err === timeout ? "请求超时。" : "暂时无法读取。";
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPolicies(requestUrl, now = Date.now()) {
  const results = await Promise.all(feeds.map((feed) => fetchList(requestUrl, feed, now)));
  const items = [], warnings = [], rows = [];
  results.forEach((result, index) => {
    if (typeof result === "string") warnings.push(feeds[index].name + result);
    else rows.push(...result);
  });
  // The CAAC search groups by category, and a joint circular can be published
  // by both agencies. Select the newest copy before limiting the visible set.
  const seen = new Set();
  for (const { item, number } of rows.sort((a, b) => b.item.date.localeCompare(a.item.date))) {
    const keys = [item.url, item.kind + item.title.replace(/\s/g, "")];
    if (number && /\d/.test(number)) keys.push(item.kind + number.replace(/\s/g, ""));
    if (keys.some((key) => seen.has(key))) continue;
    keys.forEach((key) => seen.add(key));
    items.push(item);
    if (items.length === LIMIT) break;
  }
  if (!items.length && !warnings.length) warnings.push("近一年暂无符合条件的低空政策。");
  return { items, warnings };
}

module.exports = { fetchPolicies, isPolicyUrl };
