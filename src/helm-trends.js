const { localDay } = require("./helm-desk-model.js");
const { fetchTrend } = require("./helm-trend-sources.js");
const { archiveTrend, validTrendFolder } = require("./helm-trend-archive.js");
const { overview } = require("./helm-trend-brief.js");
const { summarizeTrends } = require("./helm-trend-digest.js");
const { LowAltitude } = require("./helm-low-altitude.js");

const SOURCES = ["github", "ai"];
const NAMES = { github: "GitHub Trending", ai: "AI Trending" };
const message = (text) => Object.assign(new Error(text), { deskMessage: text });

function trendSnapshot(day, at, path, items, digest) {
  // Keep reusable public summaries separate from the user's Markdown and notes.
  const preview = items.slice(0, 3).map(({ title, meta, id }) => ({
    id: String(id).slice(0, 210),
    title: String(title).slice(0, 280),
    meta: String(meta || "").slice(0, 120)
  }));
  return { day, at, path, count: items.length, preview, digest, overview: overview(digest?.source ||
    (items[0]?.id?.includes("/") ? "github" : "ai"), items, digest) };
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
      const next = { ...this.state, folder, auto: !!auto, summarize: !!summarize };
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
    await this.low.refresh(false, now);
    await this.refresh(false, now);
  }
  // Run once per local day while Obsidian is open. A failed source is retried
  // independently; never synthesize a historical ranking for days spent offline.
  async refresh(manual = false, now = Date.now()) {
    if (this.closed || this.busy || (!manual && !this.state.auto)) return;
    if (this.configError) throw message(this.configError);
    const folder = this.state.folder;
    if (!this.available(folder)) {
      if (manual) throw message("日报文件夹不可用，请重新选择保存位置。");
      return;
    }
    const day = localDay(now);
    const pending = SOURCES.filter((key) => manual ||
      (this.state[key]?.day !== day && (!this.retry[key] || this.retry[key] <= now)));
    if (!pending.length) return;
    this.busy = true;
    this.stage = "获取榜单…";
    this.notify();
    const results = {};
    try {
      const batches = await Promise.allSettled(pending.map((key) => fetchTrend(key, this.requestUrl)));
      for (const [index, key] of pending.entries()) {
        if (this.closed) break;
        try {
          const batch = batches[index];
          if (batch.status === "rejected") throw batch.reason;
          if (!this.available(folder) || await this.readConfig() !== this.raw || this.closed) throw message("归档位置已变化，请重新加载设置。");
          const items = batch.value;
          const useModel = this.state.summarize === true;
          this.stage = useModel ? (key === "github" ? "提炼项目要点…" : "解读论文…") : "生成中文概览…";
          this.notify();
          const digest = await summarizeTrends(useModel ? this.plugin : null, key, items, this.state[key]?.digest);
          if (this.closed) break;
          if (!this.available(folder) || await this.readConfig() !== this.raw) throw message("归档位置已变化，本次未写入。");
          const result = await archiveTrend(this.plugin, folder, key, day, items, now, digest);
          if (this.closed) break;
          const entry = trendSnapshot(day, now, result.path, items, digest);
          await this.persist({ ...this.state, [key]: entry });
          results[key] = result;
          delete this.errors[key];
          delete this.retry[key];
        } catch (error) {
          this.retry[key] = now + 3600000;
          this.errors[key] = error?.deskMessage || "本次未更新，请稍后再试。";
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
