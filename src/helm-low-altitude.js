const { localDay } = require("./helm-desk-model.js");
const { fetchPolicies } = require("./helm-low-policy.js");
const { fetchTechnology } = require("./helm-low-tech.js");
const { CHANNELS, validLowRow, localReading } = require("./helm-low-brief.js");
const { archiveInto } = require("./helm-trend-archive.js");
const { summarizeTrends } = require("./helm-trend-digest.js");

const HOUR = 3600000;
const channels = Object.keys(CHANNELS);
const fail = (deskMessage) => Object.assign(new Error(deskMessage), { deskMessage });

async function lowItem(channel, item) {
  const { title, source, kind, date, url } = item;
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  const id = Array.from(new Uint8Array(bytes).slice(0, 8), (n) => n.toString(16).padStart(2, "0")).join("");
  return { id, channel, title, source, kind, date, url, summary: String(item.summary || "").slice(0, 1800) };
}

function modelRow(item) {
  const { channel, url, id, title, kind, summary } = item;
  return { channel, url, id, title: "【" + kind + "】" + title, summary };
}

// Never send anything read from a note or a cached bulletin to the provider.
// Cached prose is only reused after matching the fresh public fingerprint.
async function makeBulletin(batches, now, previous, plugin) {
  const day = localDay(now);
  const warnings = [];
  const fresh = [];
  const seen = new Set();
  for (const [i, channel] of channels.entries()) {
    const batch = batches[i];
    const entries = batch?.items?.filter((item) => validLowRow(channel, item, day)).slice(0, 8) || [];
    if (!entries.length) warnings.push(CHANNELS[channel] + "未更新" + (previous?.[channel]?.length ? "，显示上期内容。" : "。"));
    for (const warning of batch?.warnings || []) warnings.push(warning);
    for (const item of entries) {
      if (seen.has(item.url)) continue;
      fresh.push(await lowItem(channel, item));
      seen.add(item.url);
    }
  }
  if (!fresh.length) throw fail("未取得新的有效资讯，已保留已有资料。");
  const digest = await summarizeTrends(plugin, "low", fresh.map(modelRow), previous?.digest);
  const summaries = new Map(digest.items.map((r) => [r.id, r]));
  const bulletin = { version: 1, day, at: now, warnings, digest };
  for (const channel of channels) {
    const items = fresh.filter((item) => item.channel === channel).map((item) => {
      const { summary, ...fields } = item;
      const { headline, point } = summaries.get(item.id) || localReading(item);
      return { ...fields, headline, point, checked: day, local: !summaries.has(item.id) };
    });
    // A weekend feed may have only a software release. Retain previously seen
    // papers, with their actual publication dates, and vice versa.
    const older = (previous?.[channel] || []).filter((row) => !seen.has(row.url) &&
      !items.some((item) => (item.source === row.source && row.kind === "版本发布") ||
        (item.kind === row.kind && item.title === row.title)) &&
      Date.parse(day) - Date.parse(row.date) <= 365 * 86400000);
    const combined = items.concat(older).sort((a, b) => b.date.localeCompare(a.date));
    bulletin[channel] = combined.slice(0, 8);
    const release = combined.find((item) => item.kind === "版本发布");
    if (release && !bulletin[channel].includes(release)) bulletin[channel][7] = release;
  }
  // Keep at most one digest per visible item across partial outages.
  const kept = new Set(channels.flatMap((key) => bulletin[key].map((item) => item.id)));
  digest.items = digest.items.filter((item) => kept.has(item.id));
  for (const old of previous?.digest?.items || []) {
    if (kept.has(old.id) && !fresh.some((item) => item.id === old.id)) digest.items.push(old);
  }
  return bulletin;
}

function validCache(data) {
  return data?.version === 1 && typeof data.folder === "string" && typeof data.path === "string" &&
    Number.isFinite(data.at) && /^\d{4}-\d\d-\d\d$/.test(data.day) &&
    Array.isArray(data.warnings) && data.warnings.every((s) => typeof s === "string") &&
    Array.isArray(data.digest?.items) && data.digest.items.length <= 16 && data.digest.items.every((item) =>
      typeof item?.id === "string" && typeof item.fingerprint === "string") &&
    channels.every((channel) => Array.isArray(data[channel]) && data[channel].length <= 8 &&
      data[channel].every((item) => validLowRow(channel, item, data.day) && item.channel === channel &&
        typeof item.headline === "string" && typeof item.point === "string"));
}

class LowAltitude {
  constructor(owner) {
    this.owner = owner;
    this.config = owner.config.replace(/trending\.json$/, "low-altitude.json");
    this.raw = null;
    this.busy = false;
    this.retry = 0;
  }
  get snapshot() {
    const folder = this.owner.directory("low");
    return folder && this.cache?.path.slice(0, this.cache.path.lastIndexOf("/")) === folder ? this.cache : null;
  }
  async moveDirectory(move) {
    if (!this.cache || this.owner.closed || move(this.cache.path) === this.cache.path || await this.read() !== this.raw) return;
    const next = { ...this.cache, folder: move(this.cache.folder), path: move(this.cache.path) };
    const raw = JSON.stringify(next, null, 2) + "\n";
    await this.owner.vault.adapter.write(this.config, raw);
    this.raw = raw;
    this.cache = next;
  }
  async read() {
    const adapter = this.owner.vault.adapter;
    return adapter && await adapter.exists(this.config) ? adapter.read(this.config) : null;
  }
  async load() {
    try {
      this.raw = await this.read();
      if (this.raw === null) return;
      const data = JSON.parse(this.raw);
      if (!validCache(data)) throw new Error("invalid bulletin");
      this.cache = data;
    } catch (_) {
      this.error = this.configError = "低空前沿缓存无法读取，已保留原文件并暂停更新。";
    }
  }
  async refresh(manual = false, now = Date.now()) {
    const owner = this.owner;
    const { auto, summarize } = owner.state;
    const folder = owner.directory("low");
    if (owner.closed || this.busy || (!manual && !auto)) return;
    const previous = this.snapshot;
    if (!manual && (now < this.retry || (previous?.day === localDay(now) &&
        now - previous.at < (previous.warnings.length ? HOUR : 6 * HOUR)))) return;
    const check = async () => {
      if (owner.configError || this.configError) throw fail(owner.configError || this.configError);
      if (!owner.available(folder)) {
        throw fail("请检查日报的归档目录和隐私设置。");
      }
      if (owner.directory("low") !== folder || owner.state.summarize !== summarize || (!manual && !owner.state.auto) ||
          await owner.readConfig() !== owner.raw || await this.read() !== this.raw || owner.closed) {
        throw fail("低空前沿设置已变化，请重新加载 Helm。");
      }
    };
    this.busy = true;
    this.error = "";
    this.stage = "获取低空资讯…";
    owner.notify();
    try {
      await check();
      const results = await Promise.allSettled([fetchPolicies(owner.requestUrl, now), fetchTechnology(owner.requestUrl, now)]);
      await check();
      this.stage = "整理中文要点…";
      owner.notify();
      const next = await makeBulletin(results.map((r) => r.value), now, previous, summarize ? owner.plugin : null);
      await check();
      const rows = channels.flatMap((key) => next[key]);
      const saved = await archiveInto(owner.plugin, folder, "low", next.day, rows, now);
      await check();
      next.folder = folder;
      next.path = saved.path;
      const raw = JSON.stringify(next, null, 2) + "\n";
      await owner.vault.adapter.write(this.config, raw);
      this.raw = raw;
      this.cache = next;
      this.retry = 0;
      return saved;
    } catch (error) {
      this.error = error?.deskMessage || "低空前沿更新失败，已保留上期内容。";
      this.retry = now + HOUR;
    } finally {
      this.stage = "";
      this.busy = false;
      owner.notify();
    }
  }
}

module.exports = { LowAltitude, makeBulletin, lowItem, modelRow };
