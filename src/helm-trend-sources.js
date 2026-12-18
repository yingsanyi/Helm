// These are public requests. Never pass a vault path, an AI profile, a cookie,
// or an address discovered in a response to the network client.
const GITHUB = "https://github.com/trending?since=daily";
const PAPERS = "https://huggingface.co/api/daily_papers?sort=trending";
const TIMEOUT = 12000;
const MAX_CHARS = 4 * 1024 * 1024;
const LIMIT = 100;
const digits = new Intl.NumberFormat("en-US");
const entities = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", copy: "©", reg: "®", middot: "·", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”"
};

function failure(message) {
  return Object.assign(new Error(message), { deskMessage: message });
}

function plain(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim();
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

function paperRows(data) {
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
    const meta = ["#" + (index + 1), votes && votes + " 赞", published, authors].filter(Boolean).join(" · ");
    rows.push({ id, title, url: "https://huggingface.co/papers/" + id, summary, meta });
    seen.add(id);
    if (rows.length === LIMIT) break;
  }
  return rows;
}

async function fetchTrend(source, requestUrl) {
  if (source !== "github" && source !== "ai") throw failure("未知的榜单来源。");
  const github = source === "github";
  const name = github ? "GitHub Trending" : "Hugging Face Trending";
  const timeout = failure(name + " 请求超时。");
  let timer, response;
  try {
    response = await Promise.race([
      requestUrl({
        url: github ? GITHUB : PAPERS,
        method: "GET",
        headers: { Accept: github ? "text/html" : "application/json", "Accept-Language": "en" },
        throw: false
      }),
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
  const text = response.text;
  if (typeof text === "string" && text.length > MAX_CHARS) throw failure(name + " 响应过大。");
  let rows;
  try {
    rows = github
      ? githubRows(text, isoDay(response.headers?.date || response.headers?.Date))
      : paperRows(typeof text === "string" ? JSON.parse(text) : response.json);
  } catch (_) {
    throw failure(name + " 数据格式异常。");
  }
  if (!rows.length) throw failure(name + " 没有可用条目，请稍后刷新。");
  return rows;
}

module.exports = { fetchTrend };
