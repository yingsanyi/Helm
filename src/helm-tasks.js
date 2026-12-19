const { analyzeMarkdownLines } = require("./helm-markdown-syntax.js");
const { openEditorsMatchSource } = require("./secure-file-guards.js");
const { isAiExcludedPath } = require("./privacy-boundary.js");

const DAY_HEADING = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/;
const TASK_LINE = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.+)$/;
const BLOCK_ID = /(?:^|\s)\^([a-zA-Z0-9-]+)$/;

function todoDayKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

function validDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [year, month, date] = day.split("-").map(Number);
  return todoDayKey(new Date(year, month - 1, date)) === day;
}

// 保留每行原有的换行符和 BOM，勾选时只替换方括号中的一个字符。
function parseTasks(text, project) {
  const raw = String(text ?? "");
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rows = raw.slice(bom.length).match(/[^\r\n]*(?:\r\n|\r|\n|$)/g).filter(Boolean);
  const lines = rows.map((row) => row.replace(/[\r\n]+$/, ""));
  const { lineKinds, fmEnd } = analyzeMarkdownLines(lines);
  const sections = [];
  const items = [];
  const doc = { rows, lines, bom, fmEnd, sections, items };
  if (/^---\s*$/.test(lines[0]) && fmEnd < 0) return null;
  if (fmEnd > 0 && lines.slice(1, fmEnd).some((line) => /^\s*(?:helm_private\s*:\s*true|helm_ai\s*:\s*false)\b/i.test(line))) return null;
  let section = null;
  let comment = false;
  for (let i = 0; i < lines.length; i++) {
    if (lineKinds[i] !== "normal") continue;
    const line = lines[i];
    if (comment || line.includes("<!--")) {
      comment = line.lastIndexOf("<!--") > line.lastIndexOf("-->") || (comment && !line.includes("-->"));
      continue;
    }
    if (!project) {
      const heading = DAY_HEADING.exec(line.trim());
      if (heading && validDay(heading[1])) {
        section = { day: heading[1], headLine: i, items: [] };
        sections.push(section);
        continue;
      }
      if (/^\s*#{1,2}\s+/.test(line)) section = null;
      if (!section) continue;
    }
    const match = TASK_LINE.exec(line);
    if (!match || !match[3].trim()) continue;
    const body = match[3].trim();
    const block = BLOCK_ID.exec(body);
    const item = {
      day: section ? section.day : "",
      line: i,
      indent: match[1],
      done: match[2] !== " ",
      text: body,
      blockId: block ? block[1] : ""
    };
    items.push(item);
    if (section) section.items.push(item);
  }
  return doc;
}

function todoScan(text) {
  return parseTasks(text, false)?.sections || [];
}

function scanProjectTasks(text) {
  return parseTasks(text, true)?.items || [];
}

function todoAddLine(text, day, content, done = false) {
  return insertTasks(text, day, [{ text: content, done }]);
}

function insertTasks(text, day, entries) {
  if (!validDay(day) || !entries.length) return null;
  const doc = parseTasks(text, false);
  if (!doc) return null;
  const { rows, lines, bom, fmEnd, sections } = doc;
  const eol = String(text ?? "").match(/\r\n|\n|\r/)?.[0] || "\n";
  let newRows = "";
  for (const entry of entries) {
    const value = String(entry.text ?? "").replace(/\s+/g, " ").trim();
    if (!value) return null;
    newRows += (entry.done ? "- [x] " : "- [ ] ") + value + eol;
  }
  const today = sections.filter((section) => section.day === day);
  if (today.length > 1) return null;
  let at = fmEnd + 1;
  let insert = newRows;
  if (today.length) {
    at = today[0].headLine + 1;
  } else {
    if (!lines.slice(at).some((line) => line.trim())) {
      insert = "# 待办" + eol + eol;
    } else {
      insert = "";
      while (at < lines.length && !lines[at].trim()) at++;
      if (/^#\s+/.test(lines[at])) at++;
      while (at < lines.length && !lines[at].trim()) at++;
    }
    insert += "## " + day + eol + newRows + eol;
  }
  if (at && !/[\r\n]$/.test(rows[at - 1])) insert = eol + insert;
  rows.splice(at, 0, insert);
  return bom + rows.join("");
}

// 同步、跨平台的变更检测指纹。引用只保存日期、已有块 ID 和指纹，不复制任务正文。
function fingerprint(value) {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b, 33) ^ c;
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

function makeTaskRef(day, item) {
  if ((day !== "" && !validDay(day)) || !item || typeof item.text !== "string" || !item.text.trim()) return null;
  if (item.day != null && item.day !== day) return null;
  const blockId = BLOCK_ID.exec(item.text)?.[1] || "";
  if (item.blockId != null && item.blockId !== blockId) return null;
  return { day, blockId, fingerprint: fingerprint(item.text) };
}

// 行号会随插入、排序变化，不能用作持久身份。重复项即使状态不同也不猜测。
function locate(doc, ref) {
  if (!doc || !ref || (ref.day !== "" && !validDay(ref.day))) return null;
  const matches = doc.items.filter((item) => ref.blockId
    ? item.blockId === ref.blockId
    : !item.blockId && item.day === ref.day && fingerprint(item.text) === ref.fingerprint);
  if (matches.length !== 1) return null;
  const item = matches[0];
  return item.day === ref.day && fingerprint(item.text) === ref.fingerprint ? item : null;
}

function resolveTaskRef(text, ref) {
  return ref ? locate(parseTasks(text, ref.day === ""), ref) : null;
}

function findTarget(doc, day, target) {
  const item = locate(doc, makeTaskRef(day, target));
  return item && item.text === target.text && item.done === target.done ? item : null;
}

function todoFindLine(text, day, target) {
  return findTarget(parseTasks(text, day === ""), day, target)?.line ?? -1;
}

function toggleItem(doc, item) {
  const row = doc.rows[item.line];
  const at = row.indexOf("[") + 1;
  doc.rows[item.line] = row.slice(0, at) + (item.done ? " " : "x") + row.slice(at + 1);
  return doc.bom + doc.rows.join("");
}

function todoToggleLine(text, day, target) {
  const doc = parseTasks(text, day === "");
  const item = findTarget(doc, day, target);
  return item ? toggleItem(doc, item) : null;
}

function todoRemoveLine(text, day, target) {
  const doc = parseTasks(text, false);
  const item = findTarget(doc, day, target);
  if (!item) return null;
  doc.rows.splice(item.line, 1);
  return doc.bom + doc.rows.join("");
}

function isTaskPathAllowed(plugin, path) {
  if (!plugin || typeof path !== "string" || !/\.md$/i.test(path) || path.includes("\\")) return false;
  if (path.split("/").some((part) => !part || part.startsWith("."))) return false;
  if (plugin.isSecureJournalPath?.(path)) return false;
  const settings = plugin.settings || {};
  const excluded = plugin.getPrivacyExcludedFolders?.() || settings.privacy?.excludedFolders || [];
  return !isAiExcludedPath(path, null, [...excluded, settings.secureJournalFolder, settings.sunPhotoFolder]);
}

function isTaskFileAllowed(plugin, file) {
  if (!file || !isTaskPathAllowed(plugin, file.path)) return false;
  try {
    const cache = plugin.app.metadataCache.getFileCache(file);
    return !!cache && !isAiExcludedPath(file.path, cache.frontmatter);
  } catch (_) {
    return false;
  }
}

function editorsMatch(workspace, path, source) {
  const leaves = [];
  let conflict = false;
  workspace.iterateAllLeaves((leaf) => {
    leaves.push(leaf);
    const embedded = leaf.view?.embeddedMd;
    if (embedded?.filePath === path && (embedded.pendingSave || embedded.rawContent !== source)) conflict = true;
  });
  return !conflict && openEditorsMatchSource(leaves, path, source);
}

async function writeTaskDocument(plugin, path, mutator) {
  try {
    const { vault, workspace } = plugin.app;
    const file = vault.getAbstractFileByPath(path);
    if (!isTaskFileAllowed(plugin, file)) return false;
    await vault.process(file, (source) => {
      // 冲突时中止 process，避免把相同内容写回磁盘并触发修改事件。
      if (file.path !== path || vault.getAbstractFileByPath(path) !== file ||
          !isTaskFileAllowed(plugin, file) || !editorsMatch(workspace, path, source)) {
        throw new Error("任务来源已更改或有未保存的编辑");
      }
      const next = mutator(source);
      if (typeof next !== "string" || next === source) throw new Error("无法确认原任务");
      return next;
    });
    return true;
  } catch (_) {
    return false;
  }
}

function todoFilePath(plugin) {
  if (plugin.moduleFolder) {
    const folder = plugin.moduleFolder("todo");
    if (folder === null) return "";
    const prefix = folder ? folder + "/" : "";
    const saved = plugin.settings?.todoFile;
    return saved && saved.slice(0, saved.lastIndexOf("/") + 1) === prefix && isTaskPathAllowed(plugin, saved)
      ? saved : prefix + "待办.md";
  }
  if (plugin.settings?.todoFile) return plugin.settings.todoFile;
  const vault = plugin.app.vault;
  const primary = "00-Inbox/待办.md";
  if (vault.getAbstractFileByPath(primary)) return primary;
  if (vault.getAbstractFileByPath("待办.md")) return "待办.md";
  return "";
}

// 单条输入、助手批量添加、旧设置迁移共用同一事务。并发新建失败时不覆盖已有文件。
async function appendTodoItems(plugin, entries) {
  if (!entries.length) return false;
  if (plugin.ensureModuleFolder && await plugin.ensureModuleFolder("todo") === null) return false;
  const path = todoFilePath(plugin);
  if (!isTaskPathAllowed(plugin, path)) return false;
  const day = todoDayKey();
  const append = (source) => path === todoFilePath(plugin) ? insertTasks(source, day, entries) : null;
  const vault = plugin.app.vault;
  if (vault.getAbstractFileByPath(path)) return writeTaskDocument(plugin, path, append);
  const next = append("");
  if (!next) return false;
  try {
    await vault.create(path, next);
    return true;
  } catch (_) {
    return false;
  }
}

async function writeProjectTask(plugin, path, ref, expectedDone = false) {
  if (!ref || ref.day !== "" || (ref.path && ref.path !== path)) return false;
  return writeTaskDocument(plugin, path, (source) => {
    const doc = parseTasks(source, true);
    const item = locate(doc, ref);
    return item && item.done === expectedDone ? toggleItem(doc, item) : null;
  });
}

module.exports = {
  todoDayKey, todoScan, todoFindLine, todoAddLine, todoToggleLine, todoRemoveLine,
  scanProjectTasks, makeTaskRef, resolveTaskRef, isTaskPathAllowed, isTaskFileAllowed,
  writeTaskDocument, writeProjectTask, todoFilePath, appendTodoItems
};
