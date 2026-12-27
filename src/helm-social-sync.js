// Report discovery is opt-in, local to a device and scoped to one account.
// The raw file, local path and filename never enter a synced revision.
const inbox = require("./helm-social-inbox.js");
const vaultReports = require("./helm-social-vault-reports.js");
const { sourceDay } = inbox;
const { readReport } = require("./helm-social-import.js");
const { parseSyncSheets, planSync, applySync } = require("./helm-social-sync-data.js");
const { check } = require("./helm-social-model.js");

const active = new WeakMap();
const MAX_HISTORY = 512;

function scopeKey(ctx, a) {
  return "helm-social-report-v1:" + JSON.stringify([ctx.rootPath, a.brandId, a.id]);
}

function accountStamp(a) {
  return JSON.stringify([a.platform, a.name, a.identity || ""]);
}

function validOwner(ctx, a) {
  const current = ctx.state.accounts.find(item => item.id === a.id && item.brandId === a.brandId);
  return !ctx.closed && !!current && current.active === true && accountStamp(a) === accountStamp(current) &&
    (!ctx.brandId || ctx.brandId === a.brandId) && (!ctx.platform || ctx.platform === a.platform) &&
    (!ctx.accountId || ctx.accountId === a.id);
}

function settings(ctx, account) {
  const legacy = { kind: "inbox", path: "" };
  const off = { enabled: false, automatic: false, trust: false, mode: "total", seen: [], source: legacy };
  try {
    const row = ctx.app.loadLocalStorage(scopeKey(ctx, account));
    if (!row || row.account !== accountStamp(account) || row.enabled !== true) return off;
    const source = row.source === undefined ? legacy : row.source;
    if (!["file", "folder", "inbox"].includes(source?.kind) || typeof source.path !== "string" ||
        (source.kind === "inbox" ? source.path !== "" : !source.path)) return off;
    return {
      enabled: true, automatic: row.automatic === true, trust: row.trust === true,
      source: { kind: source.kind, path: source.path },
      mode: row.mode === "daily" ? "daily" : "total",
      seen: Array.isArray(row.seen) ? row.seen.filter(v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v)).slice(-MAX_HISTORY) : [],
      checked: typeof row.checked === "string" ? row.checked : "",
      pending: Number.isSafeInteger(row.pending) ? row.pending : 0,
      added: Number.isSafeInteger(row.added) ? row.added : 0,
      revision: typeof row.revision === "string" ? row.revision : ""
    };
  } catch {
    return off;
  }
}

function saveDevice(ctx, a, config) {
  check(validOwner(ctx, a), "账号或目录已变更，请重新选择。");
  try {
    ctx.app.saveLocalStorage(scopeKey(ctx, a), { ...config, account: accountStamp(a) });
  } catch {
    throw new Error("无法保存本机报表配置，请检查本地存储。");
  }
}

function sameSource(a, b) {
  return a.kind === b.kind && a.path === b.path;
}

function ensureExclusive(ctx, account, source) {
  if (source.kind === "inbox") return;
  const fold = s => s.normalize("NFC").toLowerCase();
  const contains = (dir, file) => dir.kind === "folder" && file.kind === "file" && file.path.includes("/") &&
    fold(file.path.slice(0, file.path.lastIndexOf("/"))) === fold(dir.path);
  for (const other of ctx.state.accounts) {
    if (other.id === account.id) continue;
    const bound = settings(ctx, other);
    if (!bound.enabled || bound.source.kind === "inbox") continue;
    check(fold(bound.source.path) !== fold(source.path) && !contains(source, bound.source) && !contains(bound.source, source),
      "本机已有其他账号绑定了此报表范围。请分开存放，或先解除原绑定。");
  }
}

async function configure(ctx, account, { enabled, automatic, trust, mode, source }) {
  check(validOwner(ctx, account) && await ctx.isFresh(), "资料已变化，请重新核实账号。");
  const previous = settings(ctx, account);
  let selected = source === undefined ? previous.source : source;
  if (enabled) {
    if (selected?.kind === "inbox" && !selected.path) {
      await inbox.ensureInbox(ctx, account);
      selected = { kind: "inbox", path: "" };
    } else {
      selected = await vaultReports.validateSource(ctx, account, selected);
      ensureExclusive(ctx, account, selected);
    }
  } else selected = { kind: "inbox", path: "" };
  check(settings(ctx, account).revision === previous.revision, "另一处修改了数据来源，请重新打开设置。");
  saveDevice(ctx, account, {
    ...(enabled && sameSource(previous.source, selected) ? previous : {}), source: selected,
    enabled: !!enabled, automatic: !!enabled && !!automatic, trust: !!enabled && !!trust,
    mode: mode === "daily" ? "daily" : "total", revision: ctx.id("sync")
  });
}

function currentSettings(ctx, a, config, automatic) {
  const now = settings(ctx, a);
  check(validOwner(ctx, a) && now.enabled && (!automatic || now.automatic) &&
    now.revision === config.revision && now.mode === config.mode && now.trust === config.trust &&
    sameSource(now.source, config.source),
  "报表设置或账号已变化，请重新同步。");
  if (now.source.kind !== "inbox") {
    check(vaultReports.canReadSource(ctx, a, now.source), "绑定的报表已移动、删除或受保护，请核对来源。");
    ensureExclusive(ctx, a, now.source);
  }
  return now;
}

function readSource(ctx, account, config, guard) {
  const seen = new Set(config.seen);
  guard();
  return config.source.kind === "inbox" ? inbox.readInbox(ctx, account, seen)
    : vaultReports.readVault(ctx, account, config.source, seen, guard);
}

function summary() {
  return { files: 0, added: 0, duplicates: 0, pending: 0, details: [] };
}

function saveResult(ctx, a, config, automatic, outcome, digest) {
  const now = currentSettings(ctx, a, config, automatic);
  const seen = digest ? [...new Set([...now.seen, digest])].slice(-MAX_HISTORY) : now.seen;
  saveDevice(ctx, a, { ...now, seen, checked: new Date().toISOString(), pending: outcome.pending, added: outcome.added });
}

function parseFile(ctx, account, file, mode, day = "") {
  check(validOwner(ctx, account), "账号信息已发生变化。");
  const sheets = readReport(file.name, file.bytes);
  return parseSyncSheets(ctx.state, account, sheets, { mode, day: day || sourceDay(file.name) });
}

// All uncertain data stays pending. This includes a new work that would
// otherwise add a title to future AI planning without the user's review.
function holdReason(parsed, plan, trust, today) {
  if (parsed.issues.length) return parsed.issues[0].message;
  if (!parsed.rows.length) return "没有可识别的数据。";
  if (parsed.rows.some(p => p.day > today)) return "存在未来日期，请检查统计日期。";
  if (!trust && parsed.rows.some(p => !p.accountMatched)) return "报表没有明确的账号标识。";
  if (parsed.publications.length) return "有尚未登记的历史作品。";
  if (plan.conflicts.length) return "与现有记录或同批数据有冲突。";
  return "";
}

async function commit(ctx, account, state, plan, selected, source, guard = () => {}) {
  let added = 0;
  await ctx.write(next => {
    check(validOwner(ctx, account) && ctx.state === state, "账号或数据已变化，请重新预览。");
    guard();
    added = applySync(next, plan, selected, source, ctx.id, new Date().toISOString());
  }, state);
  return added;
}

async function scanAccount(ctx, account, automatic = false) {
  check(validOwner(ctx, account), "请选择已启用的账号。");
  const config = settings(ctx, account);
  check(config.enabled && (!automatic || config.automatic), "请先启用此账号的报表来源。");
  const key = scopeKey(ctx, account);
  const runs = active.get(ctx.plugin) || new Set();
  check(!runs.has(key), "此账号正在同步，请稍后查看。");
  active.set(ctx.plugin, runs);
  runs.add(key);
  const result = summary();
  const hold = (name, reason, digest) => {
    result.pending++;
    if (!automatic) result.details.push({ name, reason, reviewable: !!digest, digest, revision: config.revision });
  };
  try {
    const guard = () => currentSettings(ctx, account, config, automatic);
    check(await ctx.isFresh(), "运营资料正在更新，请同步后重试。");
    for await (const file of readSource(ctx, account, config, guard)) {
      guard();
      result.files++;
      if (file.error) {
        hold(file.name, file.error, false);
        continue;
      }
      const state = ctx.state;
      let parsed, plan;
      try {
        parsed = parseFile(ctx, account, file, config.mode);
        plan = parsed.rows.length ? planSync(state, parsed) : null;
      } catch {
        hold(file.name, "无法完整解析这份报表，请核对表头、格式或文件大小。", false);
        continue;
      }
      const reason = holdReason(parsed, plan, config.trust, ctx.today());
      if (reason) {
        hold(file.name, reason, file.digest);
        continue;
      }
      if (plan.newCount) result.added += await commit(ctx, account, state, plan, new Map(), "import", () => {
        guard();
        check(!file.valid || file.valid(), "来源文件已变化，请重新同步。");
      });
      result.duplicates += plan.duplicates;
      saveResult(ctx, account, config, automatic, result, file.digest);
    }
    saveResult(ctx, account, config, automatic, result);
    return result;
  } finally {
    runs.delete(key);
  }
}

// Reopen only the exact export that the user selected. Filename and content
// both matter because an undated table can inherit a day from its filename.
async function readPending(ctx, account, detail) {
  const config = settings(ctx, account);
  const guard = () => {
    const now = currentSettings(ctx, account, config, false);
    check(detail.revision === now.revision && !now.seen.includes(detail.digest), "报表已处理或设置已变化，请重新同步。");
    return now;
  };
  guard();
  for await (const file of readSource(ctx, account, config, guard)) {
    guard();
    if (file.error || file.name !== detail.name || file.digest !== detail.digest) continue;
    return {
      file,
      guard() {
        guard();
        check(!file.valid || file.valid(), "来源文件已变化，请重新同步。");
      },
      finish() {
        check(!file.valid || file.valid(), "来源文件已变化，请重新同步。");
        const now = guard();
        saveDevice(ctx, account, { ...now, seen: [...now.seen, file.digest].slice(-MAX_HISTORY),
          pending: Math.max(0, now.pending - 1) });
      }
    };
  }
  throw new Error("报表已移动或内容有变，请重新同步。");
}

async function syncDue(ctx) {
  const accounts = ctx.state.accounts.filter(a => a.active && settings(ctx, a).automatic);
  let count = 0, pending = 0, errors = 0;
  for (const account of accounts) {
    if (ctx.closed) return;
    if (active.get(ctx.plugin)?.has(scopeKey(ctx, account))) continue;
    const previous = settings(ctx, account);
    try {
      const result = await scanAccount(ctx, account, true);
      count += result.added;
      if (result.pending > previous.pending) pending += result.pending;
    } catch {
      errors++;
    }
  }
  if (ctx.closed) return;
  if (count || pending) ctx.notice("社媒报表 · 新增 " + count + " 项指标，" + pending + " 份报表待核对。");
  if (errors) {
    const key = "helm-social-sync-warning";
    try {
      if (ctx.app.loadLocalStorage(key) === ctx.today()) return;
      ctx.app.saveLocalStorage(key, ctx.today());
    } catch { /* no synced settings */ }
    ctx.notice("部分社媒账号未完成同步，请在「数据中心」核对报表来源。");
  }
}

module.exports = { scopeKey, settings, configure, validOwner, sourceDay, parseFile, holdReason, commit, scanAccount, readPending, syncDue };
