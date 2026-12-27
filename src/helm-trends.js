const { localDay } = require("./helm-desk-model.js");
const { fetchTrend } = require("./helm-trend-sources.js");
const { archiveInto, validTrendFolder } = require("./helm-trend-archive.js");
const { REPORTS } = require("./helm-folder-bindings.js");
const { overview } = require("./helm-trend-brief.js");
const { summarizeTrends } = require("./helm-trend-digest.js");
const { LowAltitude } = require("./helm-low-altitude.js");

const SOURCES = ["github", "ai"];
const NAMES = REPORTS;
const AI_AUTO_REFRESH_INTERVAL = 60 * 60 * 1000;
const message = (text) => Object.assign(new Error(text), { deskMessage: text });

function trendSnapshot(day, at, path, items, digest) {
  // Keep reusable public summaries separate from the user's Markdown and notes.
  const preview = items.slice(0, 3).map(({ title, meta, id }) => ({
    id: String(id).slice(0, 210),
    title: String(title).slice(0, 280),
    meta: String(meta || "").slice(0, 120)
  }));
  const source = digest?.source || (items[0]?.kind === "event" ? "ai" : items[0]?.id?.includes("/") ? "github" : "ai");
  return { day, at, path, count: items.length, preview, digest, overview: overview(source, items, digest) };
}

class TrendService {
  constructor(plugin, requestUrl) {
    this.plugin = plugin;
    this.vault = plugin.app.vault;
    this.requestUrl = requestUrl;
    const dir = plugin.manifest.dir || (this.vault.configDir || ".obsidian") + "/plugins/" + plugin.manifest.id;
    this.config = dir + "/trending.json";
    this.state = { version: 1, folder: "", auto: false, summarize: false };
    this.raw = null;
    this.errors = {};
    this.listeners = new Set();
    this.retry = {};
    this.busy = false;
    this.stage = "";
    this.closed = false;
    this.low = new LowAltitude(this);
  }
  subscribe(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  notify() {
    for (const callback of this.listeners) callback();
  }
  destroy() {
    this.closed = true;
    this.listeners.clear();
  }
  async readConfig() {
    const adapter = this.vault.adapter;
    return adapter && await adapter.exists(this.config) ? adapter.read(this.config) : null;
  }
  async load() {
    try {
      this.raw = await this.readConfig();
      if (this.raw === null) return;
      const data = JSON.parse(this.raw);
      if (data?.version !== 1 || typeof data.folder !== "string" || typeof data.auto !== "boolean") {
        throw Error("unknown trend settings");
      }
      if (data.paths !== undefined && (!data.paths || typeof data.paths !== "object" || Array.isArray(data.paths) ||
          Object.entries(data.paths).some(([key, path]) => !Object.hasOwn(REPORTS, key) || typeof path !== "string" || !path))) {
        throw Error("invalid archive paths");
      }
      for (const key of SOURCES) {
        const item = data[key];
        if (!item) continue;
        if (typeof item.path !== "string" || typeof item.day !== "string" || !Number.isFinite(item.at) ||
            !Number.isSafeInteger(item.count) || !Array.isArray(item.preview) || item.preview.length > 3 ||
            item.preview.some((row) => typeof row?.title !== "string" || typeof row.meta !== "string")) {
          throw Error("invalid trend preview");
        }
      }
      this.state = data;
      await this.low.load();
    } catch (_) {
      this.configError = "日报配置无法读取，已暂停更新并保留原文件。";
    }
  }
  async persist(next) {
    if (this.configError) throw message(this.configError);
    if (await this.readConfig() !== this.raw || this.closed) throw message("日报配置已变更，请重新加载 Helm 后再试。");
    const raw = JSON.stringify(next, null, 2) + "\n";
    if (raw !== this.raw) await this.vault.adapter.write(this.config, raw);
    this.raw = raw;
    this.state = next;
  }
  available(folder = this.state.folder) {
    return !!folder && validTrendFolder(this.plugin, folder) &&
      Array.isArray(this.vault.getAbstractFileByPath(folder)?.children);
  }
  directory(source) {
    if (!Object.hasOwn(REPORTS, source)) return "";
    if (this.state.paths) return this.state.paths[source] || "";
    // Preserve old explicitly configured layouts, but never create an absent
    // directory on startup just because a release added another source.
    const base = this.state.folder;
    const path = base && base + "/" + REPORTS[source];
    return path && (this.state[source] || (source === "low" && this.low.cache?.folder === base) ||
      this.vault.getAbstractFileByPath(path)) ? path : "";
  }
  paths() {
    return Object.fromEntries(Object.keys(REPORTS).map((key) => [key, this.directory(key)]).filter(([, path]) => path));
  }
  bound(source) {
    return this.available(this.directory(source));
  }
  async bindDirectory(key, path, { auto, summarize }) {
    if (this.busy || this.low.busy) throw message("日报正在更新，请稍后再试。");
    const paths = this.paths();
    if (!Object.hasOwn(REPORTS, key) || !this.available(path) ||
        Object.entries(paths).some(([k, p]) => k !== key && p.toLowerCase() === path.toLowerCase())) {
      throw message("请为每种日报选择不同的可用目录，以免同日文件重名。");
    }
    this.busy = true;
    try {
      const next = { ...this.state, paths: { ...paths, [key]: path }, auto: !!auto, summarize: !!summarize };
      if (paths[key] !== path) delete next[key];
      await this.persist(next);
      delete this.retry[key];
      delete this.errors[key];
      if (key === "low") {
        this.low.retry = 0;
        this.low.error = this.low.configError || "";
      }
    } finally {
      this.busy = false;
      this.notify();
    }
  }
  async moveDirectory(from, to) {
    const move = (p) => p === from || p?.startsWith(from + "/") ? to + p.slice(from.length) : p;
    const paths = this.paths();
    const next = { ...this.state, paths, folder: move(this.state.folder) };
    let changed = next.folder !== this.state.folder;
    for (const [key, path] of Object.entries(paths)) {
      const dest = move(path);
      if (dest === path || !this.available(dest)) continue;
      paths[key] = dest;
      if (next[key]) next[key] = { ...next[key], path: move(next[key].path) };
      changed = true;
    }
    if (!changed) return;
    await this.persist(next);
    await this.low.moveDirectory(move);
    this.notify();
  }
  async configure(folder, auto, create, summarize = this.state.summarize === true) {
    if (this.busy || this.low.busy) throw message("正在刷新日报，请稍后再试。");
    if (this.configError) throw message(this.configError);
    if (!validTrendFolder(this.plugin, folder)) throw message("请使用普通笔记目录，避开隐藏、私密或排除目录。");
    this.busy = true;
    try {
      if (create) {
        let prefix = "";
        for (const part of folder.split("/")) {
          prefix = prefix ? prefix + "/" + part : part;
          if (!validTrendFolder(this.plugin, folder)) throw message("该目录已不可用。");
          if (!this.vault.getAbstractFileByPath(prefix)) await this.vault.createFolder(prefix);
        }
      }
      if (!this.available(folder)) throw message("未找到这个文件夹，请重新选择或新建。");
      const paths = {};
      for (const [key, name] of Object.entries(REPORTS)) {
        const path = folder + "/" + name;
        if (!validTrendFolder(this.plugin, path)) throw message("归档子目录不可用。");
        if (!this.vault.getAbstractFileByPath(path)) await this.vault.createFolder(path);
        paths[key] = path;
      }
      const next = { ...this.state, folder, paths, auto: !!auto, summarize: !!summarize };
      if (folder !== this.state.folder) {
        for (const source of SOURCES) delete next[source];
      }
      await this.persist(next);
      this.low.retry = 0;
      this.low.error = this.low.configError || "";
      this.retry = {};
      this.errors = {};
    } finally {
      this.busy = false;
      this.notify();
    }
  }
  async checkUpdates(now = Date.now()) {
    if (this.closed || this.busy || this.low.busy || !this.state.auto) return;
    if (this.directory("low")) await this.low.refresh(false, now);
    await this.refresh(false, now);
  }
  // Run once per local day while Obsidian is open. A failed source is retried
  // independently; never synthesize a historical ranking for days spent offline.
  async refresh(manual = false, now = Date.now(), only = "") {
    if (this.closed || this.busy || (!manual && !this.state.auto)) return;
    if (this.configError) throw message(this.configError);
    const day = localDay(now);
    const paths = this.paths();
    const pending = SOURCES.filter((key) => {
      if (!paths[key] || (only && key !== only)) return false;
      if (!this.available(paths[key])) {
        this.errors[key] = "原归档目录不可用，请重新绑定。";
        return false;
      }
      const due = this.state[key]?.day !== day ||
        (key === "ai" && now - (this.state.ai?.at || 0) >= AI_AUTO_REFRESH_INTERVAL);
      return manual || (due && (!this.retry[key] || this.retry[key] <= now));
    });
    if (!pending.length) return;
    this.busy = true;
    this.stage = "获取榜单…";
    this.notify();
    const results = {};
    try {
      const batches = await Promise.allSettled(pending.map((key) => fetchTrend(key, this.requestUrl, now)));
      for (const [index, key] of pending.entries()) {
        const folder = paths[key];
        if (this.closed) break;
        let phase = "source";
        try {
          const batch = batches[index];
          if (batch.status === "rejected") throw batch.reason;
          phase = "validation";
          if (this.directory(key) !== folder || !this.available(folder) || await this.readConfig() !== this.raw || this.closed) throw message("归档位置已变化，请重新加载设置。");
          const items = batch.value;
          const useModel = this.state.summarize === true;
          phase = "summary";
          this.stage = useModel ? (key === "github" ? "提炼项目要点…" : "提炼事件与论文…") : "生成中文概览…";
          this.notify();
          const digest = await summarizeTrends(useModel ? this.plugin : null, key, items, this.state[key]?.digest);
          if (this.closed) break;
          phase = "validation";
          if (this.directory(key) !== folder || !this.available(folder) || await this.readConfig() !== this.raw) throw message("归档位置已变化，本次未写入。");
          phase = "archive";
          const result = await archiveInto(this.plugin, folder, key, day, items, now, digest);
          if (this.closed) break;
          const entry = trendSnapshot(day, now, result.path, items, digest);
          phase = "settings";
          await this.persist({ ...this.state, [key]: entry });
          results[key] = result;
          delete this.errors[key];
          delete this.retry[key];
        } catch (error) {
          this.retry[key] = now + 3600000;
          const name = key === "github" ? "GitHub 项目" : "AI 大事件与论文";
          const fallback = phase === "archive"
            ? name + "归档写入失败，请检查目标目录权限、文件占用或文件保护状态。"
            : phase === "settings"
              ? name + "配置保存失败，请检查 Helm 插件目录的写入权限。"
              : name + "更新处理失败，请重新加载 Helm 后重试。";
          const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(error.code)
            ? "（" + error.code + "）" : "";
          this.errors[key] = error?.deskMessage || fallback + code;
        }
      }
      return results;
    } finally {
      this.busy = false;
      this.stage = "";
      this.notify();
    }
  }
}

module.exports = { TrendService, trendSnapshot, SOURCES, NAMES };
