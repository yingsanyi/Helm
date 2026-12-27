// Both Atom feeds are public. Never fetch an address supplied by a feed.
const { stripAsciiControl } = require("./dom-utils.js");
const ARXIV = "https://rss.arxiv.org/atom/cs.RO+eess.SY+eess.SP+cs.NI";
const PX4 = "https://github.com/PX4/PX4-Autopilot/releases.atom";
const PAPER = /^https:\/\/arxiv\.org\/abs\/\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}$/;
const RELEASE = /^https:\/\/github\.com\/PX4\/PX4-Autopilot\/releases\/tag\/v\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const MAX_CHARS = 3 * 1024 * 1024;
const TIMEOUT = 10000;
const LIMIT = 8;
const AIRCRAFT = /\b(?:drones?|uavs?|uas|quadrotors?|quadcopters?|multirotors?|multicopters?|e?vtols?|(?:uncrewed|unmanned) air(?:craft| vehicles?)|aerial (?:vehicles?|robots?|robotics|navigation|mobility)|(?:urban|advanced) air mobility|air taxis?|vertiports?)\b/i;
const LOW_ALTITUDE = /\blow[- ]altitude (?:economy|airspace|aviation|flight|aerial|network|sensing|communication|transport|traffic|navigation|wireless|platform)/i;
const EXCLUDE = /\b(?:military|warfare|battlefields?|combat|weapons?|armed (?:drones?|uavs?)|munitions?|missiles?|strikes?|bombs?|bombing|attacks?|target acquisition|interceptors?|reconnaissance|counter[- ]?(?:uas|uavs?|drones?)|anti[- ]drones?|jamming|spoofing|withdrawn|retracted)\b/i;

function isTechUrl(url) {
  return typeof url === "string" && (PAPER.test(url) || RELEASE.test(url));
}

function field(entry, name) {
  // Only the small, fixed set of fields used by the two feeds is read.
  const open = new RegExp("<" + name + "(?:\\s[^<>]*)?>").exec(entry);
  if (!open) return "";
  const start = open.index + open[0].length;
  const end = entry.indexOf("</" + name + ">", start);
  return end < 0 ? "" : entry.slice(start, end).trim();
}

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function plain(value) {
  return stripAsciiControl(
    value.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/gi, (_, code) => {
      if (code[0] !== "#") return entities[code.toLowerCase()];
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
    }).replace(/<(script|style|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
      .replace(/<\/?[a-z][^<>]*>|(?:https?:\/\/|javascript:|data:)\S+/gi, " ")
      .replace(/<=/g, "≤").replace(/>=/g, "≥").replace(/</g, " less than ").replace(/>/g, " greater than "),
    { keepTabsAndLines: true, stripC1: true }
  )
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
}

function day(value, now) {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return "";
  const time = Date.parse(value);
  if (!Number.isFinite(time) || !(time <= now) || time < now - 365 * 86400000) return "";
  const calendar = value.slice(0, 10);
  if (new Date(calendar).toISOString().slice(0, 10) !== calendar) return "";
  return new Date(time).toISOString().slice(0, 10);
}

function excerpt(text) {
  if (text.length <= 520) return text;
  // Prefer the authors' description of their contribution over long background sections.
  const start = text.search(/\b(?:we|this (?:work|study|paper|thesis)) (?:propose|present|introduce|develop|compare|design|construct)s?\b/i);
  if (start > 0) text = text.slice(text.lastIndexOf(". ", start) + 1).trim();
  if (text.length <= 520) return text;
  const end = text.lastIndexOf(". ", 519);
  if (end > 120) return text.slice(0, end + 1);
  return text.slice(0, 519).replace(/\s+\S*$/, "") + "…";
}

function paper(entry, url, now) {
  if (!PAPER.test(url) || !/^(new|cross)$/.test(field(entry, "arxiv:announce_type"))) return;
  // arXiv's <updated> changes at feed generation time. <published> is the announcement.
  const date = day(field(entry, "published"), now);
  const title = plain(field(entry, "title"));
  const abstract = plain(field(entry, "summary")).replace(/^arXiv:\S+ Announce Type: \S+ Abstract: /i, "");
  if (!date || !title || title.length > 300 || !abstract || EXCLUDE.test(title + " " + abstract)) return;
  const topic = title + " " + abstract.slice(0, 200);
  if (!AIRCRAFT.test(topic) && !LOW_ALTITUDE.test(topic)) return;
  return { title, url, date, source: "arXiv", kind: "预印本", summary: excerpt(abstract) };
}

function release(entry, url, now) {
  if (!RELEASE.test(url)) return;
  const date = day(field(entry, "published") || field(entry, "updated"), now);
  const tag = url.slice(url.lastIndexOf("/") + 1);
  const name = plain(field(entry, "title"));
  if (!date || !name.startsWith(tag + " ") || !/\bstable release\b/i.test(name)) return;
  const notes = plain(field(entry, "content")).replace(/^What['’]s Changed\s*/i, "");
  if (!notes || EXCLUDE.test(notes)) return;
  return { title: "PX4 飞控 " + tag + " 稳定版", url, date, source: "PX4-Autopilot", kind: "版本发布", summary: excerpt(notes) };
}

function newest(a, b) {
  return b.date.localeCompare(a.date);
}

function entryLink(entry) {
  const attrs = /<link\s([^<>]{1,1024})>/.exec(entry)?.[1] || "";
  for (const [, name, double, single] of attrs.matchAll(/(?:^|\s)([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (name === "href") return double ?? single;
  }
  return "";
}

function entries(xml, parse, now) {
  const rows = new Map();
  const feed = xml.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "");
  for (const block of feed.split("</entry>", 2001).slice(0, -1)) {
    const start = block.indexOf("<entry>");
    if (start < 0 || block.length > 256 * 1024) continue;
    const entry = block.slice(start + 7);
    const url = entryLink(entry);
    if (!url || rows.has(url)) continue;
    const item = parse(entry, url, now);
    if (item) rows.set(url, item);
  }
  return [...rows.values()].sort(newest);
}

async function fetchFeed(requestUrl, url, parse, now) {
  let timer;
  const timeout = new Error();
  try {
    const response = await Promise.race([
      requestUrl({ url, method: "GET", headers: { Accept: "application/atom+xml" }, throw: false }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeout), TIMEOUT); })
    ]);
    if (response?.status !== 200) {
      return Number.isInteger(response?.status) ? "请求失败 (HTTP " + response.status + ")。" : "请求失败。";
    }
    const xml = response.text;
    if (typeof xml !== "string") return "数据格式异常。";
    if (xml.length > MAX_CHARS) return "响应过大。";
    if (!/<feed\b/.test(xml) || !xml.includes("</feed>")) return "数据格式异常。";
    const rows = entries(xml, parse, now);
    return rows.length ? rows : "暂无符合条件的技术进展。";
  } catch (err) {
    return err === timeout ? "请求超时。" : "暂时无法读取。";
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTechnology(requestUrl, now = Date.now()) {
  const [papers, releases] = await Promise.all([
    fetchFeed(requestUrl, ARXIV, paper, now),
    fetchFeed(requestUrl, PX4, release, now)
  ]);
  const items = [], warnings = [];
  if (typeof releases === "string") warnings.push("PX4 " + releases);
  else items.push(releases[0]);
  if (typeof papers === "string") warnings.push("arXiv " + papers);
  else items.push(...papers.slice(0, LIMIT - items.length));
  return { items: items.sort(newest), warnings };
}

module.exports = { fetchTechnology, isTechUrl };
