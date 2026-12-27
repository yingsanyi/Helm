// These are public requests. Never pass a vault path, an AI profile, a cookie,
// or an address discovered in a response to the network client.
const { stripAsciiControl } = require("./dom-utils.js");
const GITHUB = "https://github.com/trending?since=daily";
const PAPERS = "https://huggingface.co/api/daily_papers?sort=trending";
const TIMEOUT = 12000;
const MAX_CHARS = 4 * 1024 * 1024;
const LIMIT = 100;
const NEWS_LIMIT = 8;
const PAPER_LIMIT = 2;
const FEED_SCAN_LIMIT = 40;
const NEWS_AGE = 7 * 24 * 60 * 60 * 1000;
const digits = new Intl.NumberFormat("en-US");
const AI_FEEDS = [
  { name: "The Verge", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", format: "atom", weight: 3, hosts: ["www.theverge.com"] },
  { name: "TechCrunch", url: "https://techcrunch.com/category/artificial-intelligence/feed/", format: "rss", weight: 3, hosts: ["techcrunch.com", "www.techcrunch.com"] },
  { name: "MIT Technology Review", url: "https://www.technologyreview.com/topic/artificial-intelligence/feed/", format: "rss", weight: 3, hosts: ["technologyreview.com", "www.technologyreview.com"] },
  { name: "OpenAI", url: "https://openai.com/news/rss.xml", format: "rss", weight: 2, hosts: ["openai.com", "www.openai.com"] },
  { name: "Google AI", url: "https://blog.google/technology/ai/rss/", format: "rss", weight: 2, hosts: ["blog.google"] }
];
const NEWS_HOSTS = new Set(AI_FEEDS.flatMap((feed) => feed.hosts));
const FEED_NAMES = new Set(AI_FEEDS.map((feed) => feed.name));
const TITLE_STOP_WORDS = new Set(["about", "after", "amid", "and", "are", "for", "from", "how", "into", "its", "new", "that", "the", "their", "this", "with", "will"]);
const TITLE_ACTION_WORDS = new Set([
  "announce", "announces", "announced", "announcing", "introduce", "introduces", "introduced", "introducing",
  "launch", "launches", "launched", "launching", "release", "releases", "released", "releasing",
  "unveil", "unveils", "unveiled", "unveiling", "debut", "debuts", "debuted", "debuting"
]);
const EVENT_HEADLINE = /\b(?:announce|announces|announced|announcing|introduce|introduces|introduced|introducing|launch|launches|launched|launching|release|releases|released|releasing|debut|debuts|debuted|debuting|unveil|unveils|unveiled|unveiling|claim|claims|claimed|acquisition|funding|investment|partner|partnership|merger|lawsuit|court|bill|law|regulation|ban|government|export|exports|crackdown|access|deploy|deployment|security|breach|safety|chip|data center|outage)\b|政策|监管|收购|融资|发布|上线|获准|禁令|调查|诉讼|芯片|出口|算力/i;
const COMMENTARY_HEADLINE = /^(?:why|how|what|when|where|who)\b|\b(?:opinion|analysis|explainer|deep dive|roundup|year in review|look back|future of)\b|^the year\b|观点|分析|盘点|展望|年度回顾/i;
const EVENT_CATEGORY_PRIORITY = new Map([
  ["release", 5], ["product", 5], ["policy", 5], ["regulation", 5], ["security", 5], ["safety", 5],
  ["science", 6], ["research", 6], ["funding", 4], ["investment", 4], ["acquisition", 4]
]);
const entities = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", copy: "©", reg: "®", middot: "·", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”"
};

function failure(message) {
  return Object.assign(new Error(message), { deskMessage: message });
}

function plain(value) {
  if (typeof value !== "string") return "";
  return stripAsciiControl(value.replace(/\s+/g, " "), { stripC1: true })
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "").trim();
}

function htmlText(value) {
  const text = (value || "").replace(/<[^<>]*>/g, " ");
  return plain(text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,10});/gi, (raw, code) => {
    if (!code.startsWith("#")) return entities[code.toLowerCase()] || raw;
    const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "�";
  }));
}

function href(attrs) {
  const attributes = /(?:^|\s)([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g;
  for (const [, name, double, single, bare] of attrs.matchAll(attributes)) {
    if (name.toLowerCase() === "href") return double ?? single ?? bare;
  }
  return "";
}

function count(value) {
  if (typeof value === "string" && /^\d{1,3}(?:,\d{3})+$|^\d+$/.test(value)) value = Number(value.replace(/,/g, ""));
  return Number.isSafeInteger(value) && value >= 0 ? digits.format(value) : "";
}

function isoDay(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return "";
  return new Date(value).toISOString().slice(0, 10);
}

function normalizeNewsUrl(value, hosts = NEWS_HOSTS) {
  if (typeof value !== "string" || value.length > 2048 || /[\s\p{Cc}\p{Cf}]/u.test(value)) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !hosts.has(url.hostname) || url.username || url.password || url.port ||
        url.search || url.hash || !url.pathname.startsWith("/")) return "";
    return "https://" + url.hostname + url.pathname;
  } catch (_) {
    return "";
  }
}

function newsId(url) {
  try {
    const parsed = new URL(url);
    return "event:" + parsed.hostname + parsed.pathname;
  } catch (_) {
    return "";
  }
}

function canonicalNewsLink(item) {
  const url = normalizeNewsUrl(item?.url);
  return url && item?.id === newsId(url) ? url : null;
}

function contentText(value) {
  const unwrapped = String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return plain(htmlText(htmlText(unwrapped)));
}

function xmlField(body, names) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp("<" + escaped + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + escaped + "\\s*>", "i").exec(body);
    if (match) return contentText(match[1]);
  }
  return "";
}

function atomHref(body) {
  for (const [, attrs] of body.matchAll(/<link\b([^<>]*)\/?\s*>/gi)) {
    const rel = /(?:^|\s)rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/i.exec(attrs);
    const relation = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? "alternate").toLowerCase();
    if (relation === "alternate") return href(attrs);
  }
  return "";
}

function validFeedDocument(text, feed) {
  if (typeof text !== "string" || !text.trim()) return false;
  const root = feed.format === "atom" ? "feed" : "rss";
  return new RegExp("<" + root + "\\b[^>]*>", "i").test(text) &&
    new RegExp("<\\/" + root + "\\s*>\\s*$", "i").test(text);
}

function feedRows(text, feed, now) {
  if (!validFeedDocument(text, feed)) return [];
  const tag = feed.format === "atom" ? "entry" : "item";
  const block = new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)<\\/" + tag + "\\s*>", "gi");
  const rows = [];
  let scanned = 0;
  for (const [, body] of text.matchAll(block)) {
    if (++scanned > FEED_SCAN_LIMIT) break;
    if (body.length > 65536) continue;
    const title = xmlField(body, ["title"]);
    const dateValue = xmlField(body, feed.format === "atom" ? ["published", "updated"] : ["pubDate", "dc:date"]);
    const timestamp = Date.parse(dateValue);
    const rawUrl = feed.format === "atom" ? atomHref(body) : xmlField(body, ["link"]);
    const url = normalizeNewsUrl(rawUrl, new Set(feed.hosts));
    if (!title || !Number.isFinite(timestamp) || timestamp > now + 24 * 60 * 60 * 1000 || now - timestamp > NEWS_AGE || !url) continue;
    const summary = xmlField(body, ["content:encoded", "content", "summary", "description"]).slice(0, 4000);
    rows.push({
      id: newsId(url), title: title.slice(0, 350), url, summary, kind: "event",
      category: xmlField(body, ["category"]).slice(0, 80),
      publishedAt: new Date(timestamp).toISOString(),
      sources: [{ name: feed.name, url }], weight: feed.weight
    });
  }
  return rows;
}

function titleTokens(value) {
  const tokens = new Set();
  const text = plain(value).normalize("NFKC").toLowerCase();
  const words = text.replace(/\p{Script=Han}/gu, " ").match(/[\p{L}\p{N}]+/gu) || [];
  for (const word of words) {
    const token = TITLE_ACTION_WORDS.has(word) ? "event-action" : word;
    if ((token.length > 2 || /^\d+$/.test(token)) && !TITLE_STOP_WORDS.has(token)) tokens.add(token);
  }
  for (const phrase of (text.match(/\p{Script=Han}+/gu) || [])) {
    for (let i = 0; i < phrase.length - 1; i++) tokens.add(phrase.slice(i, i + 2));
  }
  return tokens;
}

function sameEvent(left, right) {
  if (left.url === right.url) return true;
  const a = titleTokens(left.title), b = titleTokens(right.title);
  if (!a.size || !b.size) return false;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  const exact = left.title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const other = right.title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return exact === other || (shared >= 3 && shared / (a.size + b.size - shared) >= 0.78);
}

function headlinePriority(title) {
  const text = plain(title);
  return (EVENT_HEADLINE.test(text) ? 3 : 0) - (COMMENTARY_HEADLINE.test(text) ? 3 : 0);
}

function categoryPriority(category) {
  return EVENT_CATEGORY_PRIORITY.get(plain(category).normalize("NFKC").toLowerCase()) || 0;
}

function eventRows(items, now) {
  const candidates = [...new Map(items.map((item) => [item.url, item])).values()]
    .sort((a, b) => b.weight - a.weight || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const groups = [];
  for (const item of candidates) {
    const group = groups.find((entry) => sameEvent(entry.row, item));
    if (!group) {
      groups.push({ row: { ...item }, sources: item.sources.slice(), weight: item.weight,
        importance: categoryPriority(item.category), latest: Date.parse(item.publishedAt) });
      continue;
    }
    group.latest = Math.max(group.latest, Date.parse(item.publishedAt));
    group.weight = Math.max(group.weight, item.weight);
    group.importance = Math.max(group.importance, categoryPriority(item.category));
    if (!group.sources.some((source) => source.name === item.sources[0].name)) group.sources.push(item.sources[0]);
    if (item.summary.length > group.row.summary.length && item.weight >= group.row.weight) group.row = { ...item };
  }
  const freshness = (time) => {
    const age = now - time;
    return age < 24 * 60 * 60 * 1000 ? 4 : age < 3 * 24 * 60 * 60 * 1000 ? 3 : 1;
  };
  return groups.map((group) => ({
    ...group.row,
    id: newsId(group.row.url),
    sources: group.sources,
    publishedAt: new Date(group.latest).toISOString(),
    score: group.weight * 2 + freshness(group.latest) + Math.min(3, group.sources.length - 1) * 3 +
      group.importance + headlinePriority(group.row.title)
  })).sort((a, b) => b.score - a.score || Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, NEWS_LIMIT);
}

function githubRows(source, day) {
  // Read only text and selected attributes. No DOM insertion, script execution,
  // image requests, or relative URL resolution, including on mobile.
  const html = source.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|noscript|template|svg)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
  const rows = [];
  const seen = new Set();
  const repo = /^(?:https:\/\/github\.com)?\/([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9_.-]{1,100})\/?$/i;
  let rank = 0;
  for (const [, body, end] of html.matchAll(/<article\b[^<>]*>([\s\S]*?)(<\/article\s*>|$)/gi)) {
    if (!end || body.length > 65536) continue;
    const heading = /<h[12]\b[^<>]*>\s*<a\b([^<>]*)>/i.exec(body);
    if (!heading) continue;
    rank++;
    const match = repo.exec(href(heading[1]));
    if (!match || match[2] === "." || match[2] === "..") continue;
    const title = match[1] + "/" + match[2];
    const id = title.toLowerCase();
    if (seen.has(id)) continue;
    const summary = htmlText(/<p\b[^<>]*>([\s\S]*?)(?:<\/p\s*>|$)/i.exec(body)?.[1]);
    const language = htmlText(/<span\b[^<>]*\sitemprop\s*=\s*["']programmingLanguage["'][^<>]*>([^<>]*)<\/span\s*>/i.exec(body)?.[1]);
    const today = count(/([\d,]{1,22})\s+stars?\s+today\s*<\/span\s*>/i.exec(body)?.[1]);
    let stars = "";
    for (const [, attrs, label] of body.matchAll(/<a\b([^<>]*)>([\s\S]*?)(?:<\/a\s*>|$)/gi)) {
      const link = href(attrs).replace(/^https:\/\/github\.com/i, "").toLowerCase();
      if (link === "/" + id + "/stargazers") stars = count(htmlText(label));
    }
    const meta = ["#" + rank, today && "今日 +" + today + " ★", language, stars && "累计 " + stars + " ★",
      day && day + " UTC"].filter(Boolean).join(" · ");
    rows.push({ id, title, url: "https://github.com/" + title, summary, meta });
    seen.add(id);
    if (rows.length === LIMIT) break;
  }
  return rows;
}

function paperRows(data, startRank = 1, limit = LIMIT) {
  if (!Array.isArray(data)) return [];
  const rows = [];
  const seen = new Set();
  for (const [index, entry] of data.entries()) {
    const paper = entry?.paper || entry;
    const id = paper?.id;
    if (typeof id !== "string" || !/^\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d{0,2})?$/.test(id) || seen.has(id)) continue;
    const title = plain(paper.title) || plain(entry.title);
    if (!title) continue;
    const summary = plain(paper.summary) || plain(entry.summary);
    const authors = Array.isArray(paper.authors)
      ? paper.authors.map((a) => plain(typeof a === "string" ? a : a?.name)).filter(Boolean).join("、")
      : "";
    const votes = count(paper.upvotes ?? entry.upvotes);
    const published = isoDay(paper.publishedAt) || isoDay(entry.publishedAt);
    const meta = ["#" + (startRank + rows.length), "论文精选", votes && votes + " 赞", published, authors].filter(Boolean).join(" · ");
    rows.push({ id, title, url: "https://huggingface.co/papers/" + id, summary, meta, kind: "paper" });
    seen.add(id);
    if (rows.length === limit) break;
  }
  return rows;
}

async function fetchResource(name, url, accept, requestUrl) {
  const timeout = failure(name + " 请求超时。");
  let timer, response;
  try {
    response = await Promise.race([
      requestUrl({ url, method: "GET", headers: { Accept: accept, "Accept-Language": "en" }, throw: false }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeout), TIMEOUT); })
    ]);
  } catch (err) {
    if (err === timeout) throw timeout;
    throw failure(name + " 暂时无法连接。");
  } finally {
    clearTimeout(timer);
  }
  if (!response || response.status !== 200) {
    const status = Number.isInteger(response?.status) ? " (HTTP " + response.status + ")" : "";
    throw failure(name + " 请求失败" + status + "。");
  }
  let text;
  try {
    text = response.text;
  } catch (_) {
    throw failure(name + " 数据格式异常。");
  }
  if (typeof text === "string" && text.length > MAX_CHARS) throw failure(name + " 响应过大。");
  return {
    text,
    headers: response.headers,
    // Do not touch response.json eagerly: Obsidian's RequestUrlResponse implements
    // json as a getter that JSON.parse()s text and throws SyntaxError on HTML/XML.
    readJson: () => (typeof text === "string" ? JSON.parse(text) : response.json)
  };
}

async function fetchTrend(source, requestUrl, now = Date.now()) {
  if (source !== "github" && source !== "ai") throw failure("未知的榜单来源。");
  if (source === "github") {
    const response = await fetchResource("GitHub Trending", GITHUB, "text/html", requestUrl);
    if (typeof response.text !== "string") throw failure("GitHub Trending 数据格式异常。");
    const rows = githubRows(response.text, isoDay(response.headers?.date || response.headers?.Date));
    if (!rows.length) throw failure("GitHub Trending 没有可用条目，请稍后刷新。");
    return rows;
  }
  const results = await Promise.allSettled([
    fetchResource("Hugging Face Trending", PAPERS, "application/json", requestUrl),
    ...AI_FEEDS.map((feed) => fetchResource(feed.name, feed.url,
      "application/rss+xml, application/atom+xml, application/xml, text/xml", requestUrl))
  ]);
  let paperData = null;
  if (results[0].status === "fulfilled") {
    try {
      paperData = results[0].value.readJson();
    } catch (_) { /* ignore */ }
  }
  const events = [];
  let usableFeeds = 0;
  for (const [index, result] of results.slice(1).entries()) {
    if (result.status !== "fulfilled") continue;
    try {
      const feed = AI_FEEDS[index];
      if (!validFeedDocument(result.value.text, feed)) continue;
      usableFeeds++;
      events.push(...feedRows(result.value.text, feed, now));
    } catch (_) { /* ignore */ }
  }
  if (!usableFeeds) {
    const failed = results.slice(1).find((result) => result.status === "rejected");
    throw failed?.reason || failure("AI 新闻源暂时没有可用数据，请稍后刷新。");
  }
  const selectedEvents = eventRows(events, now).map((item, index) => {
    const names = item.sources.map((row) => row.name);
    const meta = ["#" + (index + 1), "行业事件", names.length > 1 ? "多源 " + names.length : names[0],
      isoDay(item.publishedAt)].filter(Boolean).join(" · ");
    return { ...item, meta };
  });
  const selectedPapers = paperRows(paperData, selectedEvents.length + 1, PAPER_LIMIT);
  const rows = [...selectedEvents, ...selectedPapers];
  if (!rows.length) {
    const failed = results.find((result) => result.status === "rejected");
    throw failed?.reason || failure("AI 大事件与论文暂时没有可用条目，请稍后刷新。");
  }
  return rows;
}

module.exports = { fetchTrend, AI_FEEDS, FEED_NAMES, normalizeNewsUrl, newsId, canonicalNewsLink };
