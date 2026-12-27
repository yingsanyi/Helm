// Delete the profile without invalidating older or not-yet-synced publications.
// Stable, minimal markers also let independent deletions merge without conflict.
const STALE = "账号、连接或运营资料已变化，请重新核对后删除。";

function normalizeDeleted(state) {
  const deleted = new Map(state.accounts.filter(a => a.deleted === true && a.active === false)
    .map(a => [a.id, a.brandId]));
  if (!deleted.size) return;
  const { pending } = require("./helm-social-workflow.js");
  // materialize() initially shares row objects with the immutable event cache.
  // Project the change without rewriting any drafts, assets or historical files.
  state.works = state.works.map(w => w.targetId && deleted.get(w.targetId) === w.brandId ?
    { ...w, targetId: "" } : w);
  state.publications = state.publications.map(p => deleted.get(p.accountId) === p.brandId && pending(p) ?
    { ...p, status: "cancelled", confirmedAt: "", reviewKey: "", mediaStamp: "", accountIdentity: "" } : p);
}

function current(ctx, state, account) {
  const item = state.accounts.find(a => a.id === account.id && a.brandId === account.brandId);
  if (!item || item.deleted || ctx.closed || item.brandId !== ctx.brandId ||
      (ctx.platform && item.platform !== ctx.platform) || (ctx.accountId && item.id !== ctx.accountId) ||
      ["name", "platform", "identity", "goal", "active"].some(k => item[k] !== account[k])) {
    throw new Error(STALE);
  }
  return item;
}

function effects(state, a) {
  const { pending } = require("./helm-social-workflow.js");
  const owned = row => row.accountId === a.id && row.brandId === a.brandId;
  const pubs = (state.publications || []).filter(owned);
  return {
    unresolved: pubs.filter(p => p.status === "unknown" || p.status === "submitted").length,
    plans: pubs.filter(pending).length,
    published: pubs.filter(p => p.status === "published").length,
    metrics: (state.metrics || []).filter(owned).length + (state.accountMetrics || []).filter(owned).length,
    drafts: (state.works || []).filter(w => w.brandId === a.brandId && w.targetId === a.id && !w.imported).length
  };
}

// Called after a successful local revision and on devices receiving that
// revision. Never inspect or disconnect remote credentials on a sync event.
function clearDeletedLocal(ctx, account, clearSession) {
  try {
    if (ctx.closed) return false;
    const deleted = ctx.state.accounts.find(a => a.id === account.id && a.brandId === account.brandId &&
      a.platform === account.platform && a.deleted === true && a.active === false);
    if (!deleted) return false;
    const accounts = require("./helm-social-accounts.js");
    const keys = [
      accounts.checkKey(deleted),
      require("./helm-social-webview.js").browserKey(deleted),
      require("./helm-social-sync.js").scopeKey(ctx, deleted)
    ];
    let ok = true;
    try { (clearSession || accounts.clearSession)(ctx, deleted); } catch { ok = false; }
    for (const key of keys) {
      try {
        if (ctx.app.loadLocalStorage(key) != null) ctx.app.saveLocalStorage(key, null);
      } catch { ok = false; }
    }
    return ok;
  } catch {
    // Local cleanup must never prevent a synced revision from loading.
    return false;
  }
}

async function deleteAccount(ctx, account, clearSession) {
  const state = ctx.state;
  const a = { ...current(ctx, state, account) };
  const api = require("./helm-social-official.js");
  const connection = api.binding(ctx, a);
  const impact = effects(state, a);
  const title = [ctx.brand?.name, a.platform, a.name, a.identity].filter(Boolean).join(" · ");
  function guard() {
    current(ctx, ctx.state, a);
    const now = api.binding(ctx, a);
    if (ctx.state !== state || ["ref", "origin", "owner", "provider", "revision"].some(k => now?.[k] !== connection?.[k])) {
      throw new Error(STALE);
    }
  }
  async function recheck() {
    if (!await ctx.isFresh(state)) throw new Error(STALE);
    guard();
  }
  await recheck();
  const details = [
    "从 Helm 移除此账号，同步到使用本知识库的设备。不会注销平台账号或退出浏览器登录。",
    impact.plans && "取消 " + impact.plans + " 条未完成的发布安排。",
    impact.unresolved && "保留 " + impact.unresolved + " 条待核实或审核中的投稿，请在发布中心继续登记结果。",
    impact.drafts && "解除 " + impact.drafts + " 份草稿的参考账号，保留正文和素材。",
    (impact.published || impact.metrics) && "保留 " + impact.published + " 条已公开作品和 " + impact.metrics + " 项历史指标。",
    "解除本机报表绑定，保留原文件、复盘和历史版本。旧版本可能包含原账号资料。",
    connection && "同时断开「" + connection.origin + "」中的本机连接。其他设备的连接及平台应用授权需另行撤销。"
  ].filter(Boolean).join("\n");
  if (!await ctx.confirm("删除「" + title + "」？", details, connection ? "删除并断开连接" : "确认删除")) return false;
  await recheck();
  let disconnected = false;
  if (connection) {
    try {
      await api.disconnect(ctx, a, connection);
      disconnected = true;
    } catch {
      await recheck();
      if (!await ctx.confirm("无法确认服务端已断开",
        "仍要删除「" + title + "」并只移除本机连接吗？服务端可能仍保留授权凭据，请在平台设置中撤销应用授权。",
        "删除并仅移除本机连接")) return false;
    }
  }
  let deleted = false;
  try {
    await ctx.write(next => {
      guard();
      const row = current(ctx, next, a);
      next.accounts[next.accounts.indexOf(row)] = {
        id: a.id, brandId: a.brandId, platform: a.platform, name: "已删除账号", active: false, deleted: true
      };
    }, state);
    deleted = true;
  } catch (error) {
    if (disconnected) ctx.notice("服务端连接已断开，账号删除尚未确认，请刷新后检查。");
    throw error;
  } finally {
    // A confirmed disconnection invalidates that exact credential even if
    // another edit won the Vault write. Never clear a replacement connection.
    if (connection && (deleted || disconnected)) {
      try { api.forget(ctx, a, connection); }
      catch { ctx.notice("请在本机检查并移除旧的授权服务连接。"); }
    }
  }
  const cleaned = clearDeletedLocal(ctx, a, clearSession);
  if (connection && !disconnected) ctx.notice("未确认服务端已断开，请在平台设置中撤销授权。");
  ctx.notice(cleaned ? "已从 Helm 删除「" + title + "」。" : "已删除账号。部分本机设置未清除，请重新打开知识库检查。");
  ctx.refresh();
  return true;
}

module.exports = { deleteAccount, clearDeletedLocal, normalizeDeleted };
