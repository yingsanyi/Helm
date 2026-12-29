const { isAiExcludedPath } = require("./privacy-boundary.js");
const { openEditorsMatchSource } = require("./secure-file-guards.js");
const { topicFor, overview } = require("./helm-trend-brief.js");
const { LOW_NAME, CHANNELS, validLowRow } = require("./helm-low-brief.js");
const { canonicalNewsLink, normalizeNewsUrl, FEED_NAMES } = require("./helm-trend-sources.js");

const sources = { github: "GitHub Trending", ai: "AI Trending", low: LOW_NAME };
const queues = new WeakMap();
const special = /^(?:vault-scripts|node_modules|dist|build|__pycache__|venv|Helm 照片墙(?: \d+)?|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i;
const conflict = () => failure("归档文件正在编辑或已移动，请保存后重试。");
const failure = (message) => Object.assign(new Error(message), { deskMessage: message });

function blocked(plugin, path) {
  const settings = plugin.settings || {};
  const excluded = [
    plugin.app?.vault?.configDir, settings.secureJournalFolder, settings.sunPhotoFolder,
    plugin.canvasFolderPath?.() ?? "画布", plugin.cardFolderPath?.() ?? "00-Inbox/速记",
    ...(settings.hiddenModuleFolders || []), ...(settings.privacy?.excludedFolders || []),
    ...(plugin.getPrivacyExcludedFolders?.() || [])
  ];
  return plugin.isSecureJournalPath?.(path) || plugin.isPhotoPath?.(path) ||
    isAiExcludedPath(path.normalize("NFC"), null, excluded.map((p) => p?.normalize("NFC")));
}

function validTrendFolder(plugin, folder) {
  if (!plugin || typeof folder !== "string" || !folder || folder.length > 900) return false;
  try {
    const vault = plugin.app?.vault;
    let path = "";
    for (const part of folder.split("/")) {
      const value = part.normalize("NFKC");
      if (!value || value.trim() !== value || value.startsWith(".") || value.endsWith(".") ||
          /[\\/%:*?"<>|#^[\]\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) || special.test(value)) return false;
      path = path ? path + "/" + part : part;
      const node = vault?.getAbstractFileByPath(path);
      if (node && (!Array.isArray(node.children) || node.path !== path)) return false;
    }
    return !blocked(plugin, folder);
  } catch (_) {
    return false;
  }
}

// Only rebuild canonical links from source-specific IDs. All other remote
// strings stay on a single line and cannot introduce links, commands or tags.
function canonicalLink(source, item) {
  if (typeof item?.id !== "string" || typeof item.url !== "string" ||
      item.id.length > 2100 || /[\s\p{C}]/u.test(item.url)) return null;
  if (source === "github") {
    const match = /^https:\/\/github\.com\/([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_.-]{1,100})\/?$/i.exec(item.url);
    if (!match || /^\.+$/.test(match[2])) return null;
    const id = (match[1] + "/" + match[2]).toLowerCase();
    return item.id.toLowerCase() === id ? "https://github.com/" + match[1] + "/" + match[2] : null;
  }
  if (item.kind === "event") return canonicalNewsLink(item);
  const match = /^https:\/\/huggingface\.co\/papers\/(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d*)?)\/?$/.exec(item.url);
  return match && match[1] === item.id ? "https://huggingface.co/papers/" + item.id : null;
}

function plain(value) {
  if (typeof value !== "string") return "";
  // Markdown renders these as the original characters without interpreting
  // them as syntax. Keep ordinary punctuation, code identifiers and C++ intact.
  const entity = (ch) => "&#" + ch.charCodeAt(0) + ";";
  const wordChar = /[\p{L}\p{N}]/u;
  return value.normalize("NFC").replace(/[\s\p{Cc}\p{Cf}\p{Cs}]+/gu, " ").trim()
    .replace(/[&#$*<>@[\]\\^`{|}~]|_|%(?=%)|=(?==)/gu, (ch, offset, str) => {
      if (ch === "_") {
        const prevCp = offset > 0 ? str.codePointAt(offset - (offset >= 2 && str.charCodeAt(offset - 1) >= 0xdc00 && str.charCodeAt(offset - 1) <= 0xdfff ? 2 : 1)) : 0;
        const nextCp = offset + 1 < str.length ? str.codePointAt(offset + 1) : 0;
        if (prevCp && nextCp && wordChar.test(String.fromCodePoint(prevCp)) && wordChar.test(String.fromCodePoint(nextCp))) {
          return "_";
        }
      }
      return entity(ch);
    })
    .replace(/\b([a-z][a-z\d+.-]*):(?=\S)/gi, "$1&#58;")
    .replace(/\b(www)\./gi, "$1&#46;");
}

async function digest(value) {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

// A bulletin is a dated collection, not a ranking. Keep the date of each
// publication separate from the collection day, including for cached items.
async function prepareLow(items, day) {
  const rows = [];
  const seen = new Set();
  for (const item of items) {
    if (!validLowRow(item?.channel, item, day) || seen.has(item.url)) continue;
    const headline = plain(item.headline), point = plain(item.point);
    if (!headline || !point) continue;
    seen.add(item.url);
    const meta = [item.date, plain(item.source), plain(item.kind)];
    if (item.checked && item.checked !== day) meta.push("沿用 " + plain(item.checked) + " 的采集记录");
    const source = meta.join(" · ");
    const lines = ["**[" + headline + "](" + item.url + ")**", "", source, "", point];
    if (item.title !== item.headline) lines.push("", "原题　" + plain(item.title));
    const block = lines.join("\n");
    rows.push({ channel: item.channel, id: await digest(item.url), hash: await digest(block), block });
  }
  if (!rows.length) throw failure("未取得有效的低空资讯，未写入归档。");
  return rows;
}

// Only insert new or revised entries at the ownership marker. Annotations and
// older versions never need to be parsed and rewritten.
function composeLow(text, marker, rows, clock) {
  const eol = marker.endsWith("\r\n") ? "\r\n" : "\n";
  const start = text.indexOf(marker) + marker.length;
  const prior = new Map();
  for (const [, id, hash] of text.slice(start).matchAll(/^<!-- helm-low:item ([a-f0-9]{64}) ([a-f0-9]{64}) -->$/gm)) {
    if (!prior.has(id)) prior.set(id, hash);
  }
  const fresh = rows.filter((row) => row.hash !== prior.get(row.id));
  if (!fresh.length) return { text, added: 0, updated: 0 };
  const updated = fresh.filter((row) => prior.has(row.id)).length;
  const body = prior.size ? ["## " + clock + " · 补充更新"] :
    ["条目日期取自公文、公告或发布记录。征求意见稿仍属草案，预印本结论有待验证。具体内容以所链接的原文为准。"];
  for (const [key, title] of Object.entries(CHANNELS)) {
    const group = fresh.filter((row) => row.channel === key);
    if (!group.length) continue;
    body.push("", (prior.size ? "### " : "## ") + title);
    for (const row of group) body.push("", "<!-- helm-low:item " + row.id + " " + row.hash + " -->", row.block);
  }
  return { text: text.slice(0, start) + body.join("\n").replace(/\n/g, eol) + eol + eol + text.slice(start),
    added: fresh.length - updated, updated };
}

async function prepare(source, items) {
  const seen = new Set();
  const rows = [];
  for (const item of items) {
    const url = canonicalLink(source, item);
    if (!url || seen.has(url.toLowerCase())) continue;
    const title = plain(item.title);
    if (!title) continue;
    seen.add(url.toLowerCase());
    const stats = typeof item.meta === "string" ? item.meta : "";
    const prefix = /^#([1-9]\d{0,4})(?:\s*·\s*|$)/.exec(stats);
    const rank = prefix ? Number(prefix[1]) : rows.length + 1;
    const kind = source === "ai" && item.kind === "event" ? "event" : source === "ai" ? "paper" : "project";
    const related = [];
    if (kind === "event" && Array.isArray(item.sources)) {
      for (const entry of item.sources.slice(0, 5)) {
        const relatedUrl = normalizeNewsUrl(entry?.url);
        if (!FEED_NAMES.has(entry?.name) || !relatedUrl || related.some((row) => row.url === relatedUrl)) continue;
        related.push({ name: entry.name, url: relatedUrl });
      }
    }
    rows.push({ rank, title, url, sourceId: item.id, summary: plain(item.summary),
      meta: plain(stats.slice(prefix?.[0].length || 0)), kind, sources: related });
  }
  if (!rows.length) throw failure("未取得有效的榜单条目，未写入归档。");
  return Promise.all(rows.map(async (row) => {
    const [id, title, summary, meta] = await Promise.all(
      [row.url.toLowerCase(), row.title, row.summary, row.meta].map(async (value) => (await digest(value)).slice(0, 32))
    );
    const record = [id, row.rank, title, summary, meta].join(" ");
    return { ...row, id, record, link: "[" + row.title + "](" + row.url + ")" };
  }));
}

function history(text) {
  const records = new Map();
  // Batches are prepended, so the first record per ID is its latest revision.
  const pattern = /^<!-- helm-trend:item ([a-f\d]{32}) (\d+) ([a-f\d]{32}) ([a-f\d]{32}) ([a-f\d]{32}) -->$/gm;
  for (const match of text.matchAll(pattern)) {
    if (!records.has(match[1])) records.set(match[1], match.slice(1));
  }
  return records;
}

function changes(rows, prior) {
  const details = [];
  let added = 0, updated = 0;
  for (const row of rows) {
    const old = prior.get(row.id);
    if (old?.join(" ") === row.record) continue;
    const [, rank, title, summary, meta] = row.record.split(" ");
    const note = ["<!-- helm-trend:item " + row.record + " -->"];
    if (old) {
      updated++;
      const parts = [row.link];
      if (old[1] !== rank) parts.push("第 " + old[1] + " → " + rank + " 名");
      if (old[2] !== title) parts.push("标题更新");
      if (old[4] !== meta) parts.push(row.meta || "统计暂缺");
      note.push("- " + parts.join(" · "));
      if (old[3] !== summary) note.push("  - " + (row.summary || "暂无摘要"));
    } else {
      added++;
      note.push("#### " + rank + ". " + row.link);
      if (row.meta) note.push("", "**统计**　" + row.meta);
      if (row.summary) note.push("", "**摘要**　" + row.summary);
      const related = row.sources.filter((entry) => entry.url !== row.url);
      if (related.length) {
        note.push("", "**关联报道**　" + related.map((entry) => "[" + plain(entry.name) + "](" + entry.url + ")").join(" · "));
      }
    }
    details.push(note.join("\n"));
  }
  return { added, updated, details };
}

function briefBody(source, rows, brief, eol) {
  const byId = new Map(rows.map((row) => [row.sourceId, row]));
  const points = new Map(brief.items.map((item) => [item.id, item]));
  const { lead, insights } = overview(source, rows.map((row) => ({ ...row, id: row.sourceId })), brief);
  const lines = ["## 今日要点", "", "**" + plain(lead) + "**"];
  for (const entry of insights) {
    const refs = entry.ids.map((id) => byId.get(id)).filter(Boolean);
    if (!refs.length || !refs.every((ref) => ref.url)) continue;
    const links = refs.map((row) => "[第 " + row.rank +
      (source === "ai" && row.kind === "paper" ? " 篇" : " 项") + "](" + row.url + ")");
    lines.push("", plain(entry.text) + "　" + links.join(" · "));
  }
  const groups = new Map();
  let covered = 0;
  for (const row of rows) {
    const point = points.get(row.sourceId);
    if (!point?.headline || !point.point) continue;
    const topic = topicFor(source, row.title, point.headline, row.kind);
    const category = source === "ai" ? (row.kind === "event" ? "行业事件" : "论文精选") + "\0" + topic : topic;
    if (!groups.has(category)) groups.set(category, []);
    const title = plain(point.headline);
    groups.get(category).push(
      "**[" + String(row.rank).padStart(2, "0") + "　" + title + "](" + row.url + ")**" +
      (source === "github" ? "　" + row.title : ""), "", plain(point.point),
      ...(row.sources.some((entry) => entry.url !== row.url) ? ["", "报道来源　" + row.sources
        .filter((entry) => entry.url !== row.url)
        .map((entry) => "[" + plain(entry.name) + "](" + entry.url + ")").join(" · ")] : []), ""
    );
    covered++;
  }
  if (covered) {
    lines.push("", "## 按主题阅读", "", "编号对应原榜排名，点击中文标题打开原文。", "");
    let section = "";
    for (const [key, entries] of groups) {
      const [category, topic] = source === "ai" ? key.split("\0") : ["", key];
      if (category && category !== section) {
        lines.push("### " + category, "");
        section = category;
      }
      lines.push((category ? "#### " : "### ") + topic, "", ...entries);
    }
  }
  if (covered < rows.length) {
    lines.push("", covered ? "已解读 " + covered + " 项，其他条目见下方原始资料。" :
      "以上为本地统计，未生成逐条解读。完整资料保留在下方。");
  }
  return lines.join(eol).trim() + eol;
}

// Keep the Chinese reading guide independent of the ranking/history so that
// an existing daily file can gain a digest even on an unchanged source day.
async function withBrief(text, marker, source, rows, brief, eol) {
  if (!brief || brief.source !== source || !Array.isArray(brief.items)) return text;
  const end = text.indexOf(marker);
  const prefix = text.slice(0, end);
  const body = briefBody(source, rows, brief, eol);
  const hash = await digest(body);
  const old = /^<!-- helm-trend:brief ([a-f0-9]{64}) -->\r?\n([\s\S]*?)^<!-- \/helm-trend:brief -->\r?\n/m.exec(prefix);
  if (old?.[1] === hash) return text;
  const block = "<!-- helm-trend:brief " + hash + " -->" + eol + body + "<!-- /helm-trend:brief -->" + eol;
  // A user-edited block is left byte-for-byte intact, including its comments.
  if (old) {
    if (await digest(old[2]) !== old[1]) return text;
    return text.slice(0, old.index) + block + text.slice(old.index + old[0].length);
  }
  return prefix + block + eol + text.slice(end);
}

async function compose(original, marker, source, rows, clock, brief) {
  if (source === "low") return composeLow(original, marker, rows, clock);
  const eol = marker.endsWith("\r\n") ? "\r\n" : "\n";
  const text = await withBrief(original, marker, source, rows, brief, eol);
  const start = text.indexOf(marker) + marker.length;
  const rest = text.slice(start);
  const { added, updated, details } = changes(rows, history(rest));
  const signature = await digest(rows.map((row) => row.record).join("\n"));
  const first = /^<!-- helm-trend:table ([a-f\d]{64}) ([a-f\d]{64}) -->$/m.exec(rest);
  if (!details.length && first?.[1] === signature) return { text, added, updated };

  // Replace only a byte-for-byte intact summary at the insertion point.
  // Hand-edited tables, annotations and all historical entries remain verbatim.
  let keep = rest;
  const end = "<!-- /helm-trend:table -->";
  if (first?.index === 0) {
    const from = first[0].length + eol.length;
    const to = rest.indexOf(end, from);
    if (to >= from && await digest(rest.slice(from, to)) === first[2]) keep = rest.slice(to + end.length);
  }
  const origin = source === "github" ?
    "[GitHub 今日榜](https://github.com/trending?since=daily)" :
    "AI 媒体与官方资讯 · [Hugging Face Daily Papers](https://huggingface.co/papers/trending)";
  const aiTable = source === "ai" && rows.some((row) => row.kind === "event");
  const table = [
    "## " + (aiTable ? "AI 资讯与论文" : source === "ai" ? "AI 论文精选" : "榜单") + " · " + clock,
    "", origin + " · 收录 " + rows.length + " 项", "",
    aiTable ? "| 类型 | 排名 | 标题 | 来源与日期 |" : "| 排名 | " + (source === "github" ? "项目" : "论文") + " | 统计 |",
    aiTable ? "| --- | ---: | --- | --- |" : "| ---: | --- | --- |",
    ...rows.map((row) => {
      // Full authors and statistics stay with the abstract below the table.
      if (aiTable) {
        const bits = row.meta.split(" · ");
        const typed = row.kind === "event" ? bits[0] === "行业事件" : bits[0] === "论文精选";
        return "| " + (row.kind === "event" ? "行业事件" : "论文精选") + " | " + row.rank +
          " | " + row.link + " | " + (bits.slice(typed ? 1 : 0).join(" · ") || "—") + " |";
      }
      const short = row.meta.split(" · ").slice(0, 2).join(" · ");
      return "| " + row.rank + " | " + row.link + " | " + (short || "—") + " |";
    }), ""
  ].join(eol);
  const next = ["<!-- helm-trend:table " + signature + " " + await digest(table) + " -->", table + end];
  const heading = details.length ? "新增 " + added + " 项 · 更新 " + updated + " 项" : "榜单范围变化";
  next.push("", "### " + clock + " · " + heading);
  if (details.length) next.push("", details.join("\n\n").replace(/\n/g, eol));
  return { text: text.slice(0, start) + next.join(eol) + (keep === rest ? eol + eol : "") + keep, added, updated };
}

function assertFolder(plugin, directory) {
  if (!validTrendFolder(plugin, directory)) throw failure("归档目录不可用，请检查目录位置和隐私设置。");
}

async function ensureDirectory(plugin, directory) {
  const vault = plugin.app.vault;
  let path = "";
  for (const part of directory.split("/")) {
    path = path ? path + "/" + part : part;
    assertFolder(plugin, directory);
    if (!vault.getAbstractFileByPath(path)) {
      try {
        await vault.createFolder(path);
      } catch (error) {
        if (!Array.isArray(vault.getAbstractFileByPath(path)?.children)) throw error;
      }
    }
  }
  assertFolder(plugin, directory);
}

function checkFile(plugin, path, file) {
  const { vault, metadataCache } = plugin.app;
  if (file.path !== path || vault.getAbstractFileByPath(path) !== file || blocked(plugin, path)) throw conflict();
  const cache = metadataCache?.getFileCache(file);
  return !isAiExcludedPath(path, cache?.frontmatter);
}

function checkEditors(workspace, path, source) {
  if (!workspace) return;
  const leaves = [];
  workspace.iterateAllLeaves((leaf) => {
    leaves.push(leaf);
    const editor = leaf.view?.embeddedMd;
    if (editor?.filePath === path && (editor.pendingSave || editor.rawContent !== source || editor.activeEditor?.isComposing?.())) {
      throw conflict();
    }
  });
  if (!openEditorsMatchSource(leaves, path, source)) throw conflict();
}

async function write(plugin, directory, source, day, rows, clock, brief, bound) {
  const vault = plugin.app.vault;
  const owner = "<!-- helm-trend:v1 " + source + " " + day + " -->";
  const header = "---\nhelm_trending: true\nsource: " + source + "\ndate: " + day + "\n---\n";
  const initial = header + "\n# " + sources[source] + " · " + day + "\n\n" + owner + "\n\n## 我的手记\n\n";
  if (bound) {
    if (vault.getAbstractFileByPath(directory) !== bound) throw conflict();
  } else await ensureDirectory(plugin, directory);
  const root = vault.getAbstractFileByPath(directory);
  const check = () => {
    assertFolder(plugin, directory);
    if (!root || vault.getAbstractFileByPath(directory) !== root) throw conflict();
  };
  const filePattern = new RegExp("^" + day + "(?: \\((?:[2-9]|[1-9]\\d+)\\))?\\.md$");
  const existing = root.children.filter((file) => file.path.startsWith(directory + "/") &&
    filePattern.test(file.path.slice(directory.length + 1)));
  const candidate = (n) => directory + "/" + day + (n === 1 ? "" : " (" + n + ")") + ".md";
  const paths = new Set([candidate(1), ...existing.map((file) => file.path)]);
  let free;
  for (let n = 1; n <= 1000; n++) {
    const path = candidate(n);
    if (vault.getAbstractFileByPath(path)) paths.add(path);
    else if (!await vault.adapter?.exists?.(path)) { free = path; break; }
  }
  for (const path of paths) {
    check();
    const file = vault.getAbstractFileByPath(path);
    if (!file || file.children || !checkFile(plugin, path, file)) continue;
    const original = await vault.read(file);
    const marker = owner + (original.includes(owner + "\r\n") ? "\r\n" : "\n");
    if (!original.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").startsWith(header) ||
        original.split(marker).length !== 2) continue;
    const next = await compose(original, marker, source, rows, clock, brief);
    const result = { path, added: next.added, updated: next.updated };
    check();
    if (!checkFile(plugin, path, file)) throw conflict();
    if (original === next.text) return result;
    await vault.process(file, (current) => {
      check();
      if (original !== current || !checkFile(plugin, path, file)) throw conflict();
      checkEditors(plugin.app.workspace, path, current);
      return next.text;
    });
    return result;
  }
  if (!free) throw conflict();
  const next = await compose(initial, owner + "\n", source, rows, clock, brief);
  check();
  if (blocked(plugin, free) || vault.getAbstractFileByPath(free)) throw conflict();
  await vault.create(free, next.text);
  return { path: free, added: next.added, updated: next.updated };
}

async function archiveTrend(plugin, folder, source, day, items, at, brief) {
  assertFolder(plugin, folder);
  return archiveInto(plugin, folder + "/" + sources[source], source, day, items, at, brief, true);
}

async function archiveInto(plugin, directory, source, day, items, at, brief, create = false) {
  if (typeof source !== "string" || !Object.hasOwn(sources, source) || typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day ||
      !Number.isFinite(at) || !Number.isFinite(new Date(at).getTime()) || !Array.isArray(items)) {
    throw failure("归档日期、时间或来源无效。");
  }
  assertFolder(plugin, directory);
  const vault = plugin.app.vault;
  const bound = create ? null : vault.getAbstractFileByPath(directory);
  if (!create && !Array.isArray(bound?.children)) throw failure("归档目录不存在，请重新绑定。");
  const job = (queues.get(vault) || Promise.resolve()).then(async () => {
    const rows = source === "low" ? await prepareLow(items, day) : await prepare(source, items);
    return write(plugin, directory, source, day, rows, new Date(at).toTimeString().slice(0, 8), brief, bound);
  });
  queues.set(vault, job.catch(() => {}));
  return job;
}

module.exports = { archiveTrend, archiveInto, validTrendFolder };
