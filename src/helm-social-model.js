// Each save is one append-only Vault document. Two devices never write the
// same path. Parents are tracked per record so unrelated changes can commute.
const { createId } = require("./id-utils.js");
const { safePath, allowed } = require("./helm-folder-bindings.js");
const { isAiExcludedPath, stripEncryptedBlocks } = require("./privacy-boundary.js");

const TABLES = ["brands", "accounts", "topics", "works", "shares", "publications", "reports", "metrics", "accountMetrics"];
const TYPES = ["品牌", "账号", "选题", "稿件", "共享", "发布", "复盘", "数据", "账号数据"];
const EMPTY = () => Object.fromEntries(TABLES.map(key => [key, []]));
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const HEADER = "---\nhelm_social: 1\nhelm_ai: false\nhelm_private: true\n---\n";
const RECORDS = "运营记录";
const BAD = "记录格式异常，已停止写入。请等待同步完成或从备份恢复。";
const STALE = "资料已有变化。请保留当前输入，核对新版本后再保存。";
const MAX_RECORD = 16 * 1024 * 1024;

function check(ok, message = BAD) {
  if (!ok) throw new Error(message);
}
function localDate(at = new Date()) {
  return [at.getFullYear(), String(at.getMonth() + 1).padStart(2, "0"), String(at.getDate()).padStart(2, "0")].join("-");
}
function plain(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function cleanPath(plugin, path) {
  return typeof path === "string" && safePath(path) && !isAiExcludedPath(path, null, plugin.getPrivacyExcludedFolders());
}
function allowedRoot(plugin, path) {
  return cleanPath(plugin, path) && cleanPath(plugin, path + "/" + RECORDS) && allowed(plugin, "work", path) &&
    !plugin.settings.secureJournalFolder?.toLowerCase().startsWith(path.toLowerCase() + "/");
}

function validateRow(key, row) {
  check(plain(row) && typeof row.id === "string" && ID.test(row.id));
  if (key !== "brands") check(typeof row.brandId === "string" && ID.test(row.brandId));
  for (const prop of ["name", "title", "body", "platform", "goal", "scheduledAt", "publishedAt", "status", "url", "identity"]) {
    if (row[prop] != null) check(typeof row[prop] === "string");
  }
  for (const prop of ["sourcePaths", "originPaths", "assetPaths", "shareIds"]) {
    if (row[prop] != null) check(Array.isArray(row[prop]) && row[prop].every(p => typeof p === "string" && (prop === "shareIds" ? ID.test(p) : safePath(p))));
  }
  if (key === "brands" || key === "accounts") check(row.name?.trim());
  if (key === "accounts" && row.deleted != null) check(row.deleted === true && row.active === false);
  if (key === "shares") check(typeof row.revoked === "boolean" && ID.test(row.targetBrandId || ""));
  if (key === "publications") check(ID.test(row.workId || "") && ID.test(row.accountId || "") &&
    ["scheduled", "ready", "review", "submitted", "published", "unknown", "failed", "cancelled"].includes(row.status));
  if (key === "metrics") check(Number.isFinite(row.value) && row.value >= 0 && !!row.publicationId);
  if (key === "accountMetrics") {
    const { ACCOUNT_METRICS } = require("./helm-social-sync-data.js");
    const { parseDay } = require("./helm-social-import.js");
    check(ID.test(row.accountId || "") && !row.publicationId && ACCOUNT_METRICS.includes(row.metric));
    check(["total", "daily"].includes(row.mode) && ["manual", "import", "official", "page"].includes(row.source));
    check(Number.isSafeInteger(row.value) && parseDay(row.day) === row.day);
    if (row.metric === "净增粉丝") check(row.mode === "daily");
    else check(row.value >= 0 && (row.metric !== "粉丝数" || row.mode === "total"));
  }
}

function indexState(state) {
  const maps = {};
  for (const key of TABLES) {
    const map = maps[key] = new Map();
    for (const row of state[key]) {
      validateRow(key, row);
      check(!map.has(row.id));
      map.set(row.id, row);
    }
  }
  for (const key of TABLES.slice(1)) {
    for (const row of state[key]) check(maps.brands.has(row.brandId));
  }
  for (const row of state.publications) {
    check(maps.accounts.get(row.accountId)?.brandId === row.brandId && maps.works.get(row.workId)?.brandId === row.brandId);
  }
  for (const row of state.accountMetrics) {
    check(maps.accounts.get(row.accountId)?.brandId === row.brandId);
  }
  for (const row of state.metrics) {
    const pub = maps.publications.get(row.publicationId);
    check(pub && pub.brandId === row.brandId && pub.accountId === row.accountId);
  }
  return maps;
}

function changesBetween(state, next, heads) {
  const before = indexState(state);
  const after = indexState(next);
  const changes = [];
  for (const key of TABLES) {
    for (const id of new Set([...before[key].keys(), ...after[key].keys()])) {
      const value = after[key].get(id) || null;
      if (JSON.stringify(before[key].get(id)) === JSON.stringify(value)) continue;
      changes.push({ key, id, parents: heads.get(key + "/" + id) || [], value });
    }
  }
  return changes;
}

// Human-readable revision, with a machine-readable block at the end. Reject
// edits outside the center rather than silently discarding externally edited text.
function serialize(event) {
  const { key, value } = event.changes[0];
  // Keep editable-looking wikilinks and embedded media out of the note index.
  // An automatic link rewrite must never change a saved revision.
  const title = String(value?.title || value?.name || TYPES[TABLES.indexOf(key)])
    .replace(/[\r\n]+/g, " ").slice(0, 100).replace(/[<>&\[\]\x60]/g, ch => "&#" + ch.charCodeAt(0) + ";");
  const text = value?.body ? stripEncryptedBlocks(value.body).replace(/\r\n?/g, "\n") : "";
  let length = 3;
  for (const match of text.matchAll(/^ {0,3}(~{3,})/gm)) length = Math.max(length, match[1].length + 1);
  const fence = "~".repeat(length);
  const body = text ? "\n\n" + fence + "text\n" + text + "\n" + fence : "";
  return HEADER + "# " + title + "\n\n" + event.at + " · " + event.changes.length +
    " 项变更 · 历史版本，请在 Helm 的社媒运营中编辑。" + body +
    "\n\n~~~json\n" + JSON.stringify(event) + "\n~~~\n";
}
function parseRevision(content, file) {
  const text = content.replace(/\r\n/g, "\n");
  const start = text.lastIndexOf("\n~~~json\n");
  check(start > 0 && text.length <= MAX_RECORD && text.endsWith("\n~~~\n"));
  let event;
  try {
    event = JSON.parse(text.slice(start + 9, -5), (key, value) => {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error(BAD);
      return value;
    });
  } catch { throw new Error(BAD); }
  check(event?.schema === 1 && typeof event.id === "string" && ID.test(event.id) &&
    file.name === event.id + ".md" && typeof event.at === "string" && Array.isArray(event.changes) && event.changes.length);
  const seen = new Set();
  for (const op of event.changes) {
    check(op && TABLES.includes(op.key) && ID.test(op.id || "") && !seen.has(op.key + "/" + op.id) &&
      Array.isArray(op.parents) && op.parents.every(p => ID.test(p) && p !== event.id));
    if (op.value !== null) {
      validateRow(op.key, op.value);
      check(op.id === op.value.id);
    }
    seen.add(op.key + "/" + op.id);
  }
  check(serialize(event) === text);
  return event;
}

function materialize(events) {
  const records = new Map();
  for (const event of events) {
    for (const change of event.changes) {
      const ref = change.key + "/" + change.id;
      if (!records.has(ref)) records.set(ref, new Map());
      records.get(ref).set(event.id, { ...change, rev: event.id, at: event.at });
    }
  }
  const state = EMPTY();
  const heads = new Map();
  const conflicts = [];
  for (const [ref, versions] of records) {
    const live = new Set(versions.keys());
    for (const { parents } of versions.values()) {
      for (const rev of parents) {
        check(versions.has(rev), "有历史版本尚未同步。请完成文件同步后刷新。");
        live.delete(rev);
      }
    }
    check(live.size > 0);
    const all = [...live].sort().map(id => versions.get(id));
    heads.set(ref, all.map(x => x.rev));
    const latest = all[0];
    if (all.length > 1 && all.some(op => JSON.stringify(op.value) !== JSON.stringify(latest.value))) {
      conflicts.push({ ref, versions: all });
    }
    if (latest.value) state[latest.key].push(latest.value);
  }
  if (state.accounts.some(a => a.deleted)) require("./helm-social-delete.js").normalizeDeleted(state);
  if (!conflicts.length) indexState(state);
  return { state, heads, conflicts };
}

class SocialStore {
  constructor(plugin) {
    this.plugin = plugin;
    this.vault = plugin.app.vault;
    this.path = typeof plugin.settings.socialFolder === "string" ? plugin.settings.socialFolder : "";
    this.state = EMPTY();
    this.heads = new Map();
    this.conflicts = [];
    this.loaded = false;
    this.closed = false;
    this.issue = "";
    this.queue = Promise.resolve();
    this.listeners = new Set();
    this.cache = new Map();
    this.dirty = 0;
  }
  get ready() {
    return !!this.path && this.loaded && !this.issue && !this.conflicts.length && !this.closed;
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  notify() {
    for (const fn of this.listeners) fn();
    this.plugin.requestRefresh?.();
  }
  enqueue(task) {
    const run = this.queue.then(() => {
      check(!this.closed, "运营中心已关闭。");
      return task();
    });
    this.queue = run.catch(() => {});
    return run;
  }
  bind(path) {
    return this.enqueue(async () => {
      check(allowedRoot(this.plugin, path), "请选择有效的笔记库相对目录，并避开私密、隐藏和系统目录。");
      let folder = "";
      for (const part of path.split("/").concat(RECORDS)) {
        folder = folder ? folder + "/" + part : part;
        if (!this.vault.getAbstractFileByPath(folder)) await this.vault.createFolder(folder);
        const item = this.vault.getAbstractFileByPath(folder);
        check(item?.path === folder && Array.isArray(item.children), "目录已被同名文件占用。");
      }
      const prev = this.path;
      this.plugin.settings.socialFolder = path;
      try {
        await this.plugin.persistSettings();
      } catch (error) {
        this.plugin.settings.socialFolder = prev;
        throw error;
      }
      this.path = path;
      if (prev !== path) this.cache.clear();
      this.loaded = false;
      await this.scan();
    });
  }
  folder() {
    check(allowedRoot(this.plugin, this.path), "运营目录不可用或已受隐私保护，请重新绑定。");
    const path = this.path + "/" + RECORDS;
    const dir = this.vault.getAbstractFileByPath(path);
    check(dir?.path === path && Array.isArray(dir.children), "找不到运营记录目录，请检查笔记库同步或重新绑定。");
    return dir;
  }
  async scan() {
    if (!this.path || this.closed) return;
    try {
      const dir = this.folder();
      const seen = this.dirty;
      const files = dir.children.filter(f => f.name.startsWith("hs-") && f.extension === "md").sort((a, b) => a.name.localeCompare(b.name));
      const cache = new Map();
      let changed = !this.loaded || !!this.issue || files.length !== this.cache.size;
      for (const file of files) {
        const cached = this.cache.get(file.path);
        const stamp = [file.stat.mtime, file.stat.size].join("-");
        if (cached && !cached.dirty && cached.file === file && cached.stamp === stamp) {
          cache.set(file.path, cached);
        } else {
          check(file.stat.size <= MAX_RECORD * 4);
          const event = parseRevision(await this.vault.read(file), file);
          check(file.path === dir.path + "/" + event.id + ".md");
          cache.set(file.path, { file, stamp, event });
          changed = true;
        }
      }
      check(seen === this.dirty, "笔记库正在同步，请稍后重新读取。");
      if (!changed || this.closed) return;
      const present = new Set([...cache.values()].map(c => c.event.id));
      for (const old of this.cache.values()) {
        check(present.has(old.event.id), "有历史版本丢失。请恢复原文件或等待同步完成，再重新读取。");
      }
      const result = materialize([...cache.values()].map(c => c.event));
      check(this.folder() === dir && !this.closed);
      this.cache = cache;
      Object.assign(this, result);
      if (!this.conflicts.length) {
        for (const account of this.state.accounts) {
          if (!account.deleted) continue;
          const { clearDeletedLocal } = require("./helm-social-delete.js");
          clearDeletedLocal({ plugin: this.plugin, app: this.plugin.app, state: this.state, rootPath: this.path }, account);
        }
      }
      this.issue = "";
      this.loaded = true;
      this.notify();
    } catch (e) {
      this.issue = e.message || BAD;
      this.loaded = false;
      this.notify();
      throw e;
    }
  }
  refresh() {
    return this.enqueue(() => this.scan());
  }
  async isFresh(state) {
    try { await this.refresh(); } catch { return false; }
    return this.ready && this.state === state;
  }
  write(mutator, expected = this.state) {
    return this.enqueue(async () => {
      await this.scan();
      check(this.ready && this.state === expected, STALE);
      const state = JSON.parse(JSON.stringify(expected));
      const result = mutator(state);
      check(!result?.then, "不支持异步修改。");
      const changes = changesBetween(expected, state, this.heads);
      if (changes.length) await this.append(changes);
    });
  }
  async append(changes, resolving = false) {
    const event = { schema: 1, id: createId("hs"), at: new Date().toISOString(), changes };
    const text = serialize(event);
    check(text.length <= MAX_RECORD, "本次保存内容过大，请分批处理。");
    const dir = this.folder();
    check(!this.closed);
    parseRevision(text, { name: event.id + ".md" });
    await this.vault.create(dir.path + "/" + event.id + ".md", text);
    await this.scan();
    check(this.cache.has(dir.path + "/" + event.id + ".md"), "新版本待核对，请刷新。");
    check(resolving || this.ready, "同步时发现版本冲突，已保留双方修改。");
  }
  resolve(conflict, choice) {
    return this.enqueue(async () => {
      await this.scan();
      check(this.conflicts.includes(conflict) && conflict.versions.includes(choice), STALE);
      check(choice.key !== "shares" || choice.value?.revoked || !conflict.versions.some(v => v.value?.revoked), "共享已撤回，不能恢复旧授权。");
      check(choice.key !== "accounts" || choice.value?.deleted || !conflict.versions.some(v => v.value?.deleted),
        "此账号已删除，不能恢复旧的登录或同步授权。");
      const fixed = { ...choice.value };
      if (choice.key === "publications" && fixed.status !== "published") {
        const sent = conflict.versions.some(v => ["submitted", "unknown", "published"].includes(v.value?.status));
        fixed.status = sent ? "unknown" : "review";
        fixed.confirmedAt = "";
      }
      const op = { key: choice.key, id: choice.id, value: choice.value === null ? null : fixed, parents: conflict.versions.map(v => v.rev) };
      await this.append([op], true);
      check(!this.conflicts.some(item => item.ref === conflict.ref), STALE);
    });
  }
  changed(file, oldPath) {
    if (!this.path || this.closed) return;
    if (typeof oldPath !== "string") oldPath = "";
    if (oldPath && (this.path === oldPath || this.path.startsWith(oldPath + "/"))) {
      this.path = this.plugin.settings.socialFolder = file.path + this.path.slice(oldPath.length);
      void this.plugin.persistSettings().catch(() => {});
    }
    const inside = path => path && (path === this.path || path.startsWith(this.path + "/") || this.path.startsWith(path + "/"));
    if (!inside(file?.path) && !inside(oldPath)) return;
    this.dirty++;
    const cached = this.cache.get(oldPath || file.path);
    if (cached) cached.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh().catch(() => {}), 350);
  }
  destroy() {
    this.closed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
  }
}

module.exports = { TABLES, TYPES, EMPTY, check, localDate, cleanPath, allowedRoot, serialize, parseRevision, materialize, changesBetween, SocialStore };
