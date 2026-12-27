// Sign in on the platform's own page inside Helm. Nothing is written
// to the vault until the owner explicitly confirms the account back in Helm.
const browser = require("./helm-social-browser.js");
const site = require("./helm-social-webview.js");
const { platformIcon } = require("./helm-social-icons.js");
const { check } = require("./helm-social-model.js");

const PLATFORMS = ["小红书", "抖音", "B站"];
const CENTERS = ["创作服务平台", "创作者中心", "哔哩哔哩创作中心"];
const DEFAULT_FOLDER = "社媒运营";
const attempts = new WeakMap();

function pending(ctx, platform) {
  const key = "helm-social-login-v1:" + JSON.stringify([ctx.rootPath, ctx.brandId, platform]);
  let cache = attempts.get(ctx.plugin);
  if (!cache) {
    cache = new Map();
    attempts.set(ctx.plugin, cache);
  }
  if (!cache.has(key)) {
    let id;
    try { id = ctx.app.loadLocalStorage(key); } catch { /* memory only */ }
    if (typeof id === "string" && /^login-[a-z0-9-]{8,90}$/i.test(id)) cache.set(key, id);
  }
  return {
    get id() { return cache.get(key); },
    save(value) {
      cache.set(key, value);
      try { ctx.app.saveLocalStorage(key, value); } catch { /* session only */ }
    }
  };
}

function proposedName(state, platform, brandId) {
  const names = new Set(state.accounts.filter(a => !a.deleted && a.brandId === brandId && a.platform === platform).map(a => a.name));
  const prefix = "我的" + platform;
  if (!names.has(prefix)) return prefix;
  let n = 2;
  while (names.has(prefix + " " + n)) n++;
  return prefix + " " + n;
}

async function beginLogin(ctx, platform) {
  check(PLATFORMS.includes(platform), "请选择支持登录的平台。");
  check(!ctx.closed && (!ctx.rootPath || await ctx.isFresh()), "资料已变化，请刷新后重试。");
  const ticket = pending(ctx, platform);
  const reuse = ticket.id && !ctx.state.accounts.some(a => a.id === ticket.id);
  const account = {
    id: reuse ? ticket.id : ctx.id("login"), brandId: ctx.brandId || "personal",
    platform, active: true, identity: "", goal: ""
  };
  // Only a random browser-slot identifier is kept locally between attempts.
  // It is not a credential, and launching the browser proves no login state.
  ticket.save(account.id);
  if (site.canEmbed(ctx.doc)) return { account, ticket, embedded: true };
  if (ctx.doc && !await ctx.confirm("当前窗口不支持内嵌登录", "可以改用独立的 Chrome 窗口打开官方页面。", "用 Chrome 打开")) {
    if (!reuse && ticket.id === account.id) ticket.save(null);
    return null;
  }
  if (!await openExternal(ctx, account)) {
    if (!reuse && ticket.id === account.id) ticket.save(null);
    return null;
  }
  if (ctx.closed || ticket.id !== account.id) return null;
  return { account, ticket, embedded: false };
}

async function openExternal(ctx, account) {
  if (ctx.closed) return false;
  try {
    await browser.launchIsolated(account, ctx.app.vault.adapter?.getBasePath?.() || "");
  } catch (error) {
    if (ctx.closed || !await ctx.confirm("用默认浏览器登录" + account.platform + "？",
      error.message + " 默认浏览器可能沿用其他账号。请在官方页面确认身份。", "打开官方页面")) return false;
    check(!ctx.closed, "页面已关闭。");
    await browser.openDefault(account);
  }
  return true;
}

async function saveLogin(ctx, store, attempt, brandId, name = "", path = "") {
  const { account, ticket } = attempt;
  check(!ctx.closed && ticket.id === account.id, "本次登录已变化，请重新打开对应平台。");
  const initial = ctx.state;
  const startedWithoutFolder = !store.path;
  if (startedWithoutFolder) {
    check(path, "请填写保存目录。");
    await store.bind(path);
  }
  check(store.ready && !store.closed, "运营资料尚未就绪，请核对保存位置。");
  const state = store.state;
  check(startedWithoutFolder || state === initial, "账号列表已变化，请重新核对。");
  // An existing synced directory may be discovered only after first binding.
  // Never silently put a new login into one of those existing brands.
  if (!brandId && state.brands.length && startedWithoutFolder) return null;
  check(brandId || !state.brands.length, "请选择归属品牌。");
  const owner = brandId || ctx.id("brand");
  const now = new Date().toISOString();
  const saved = { ...account, brandId: owner, name: String(name ?? "").trim() || proposedName(state, account.platform, owner), createdAt: now };
  check(saved.name.length <= 60 && !/[\r\n]/.test(saved.name), "请使用 60 个字以内的账号昵称。");
  await store.write(next => {
    check(ticket.id === account.id && !next.accounts.some(a => a.id === saved.id), "这个账号已经保存。");
    if (!brandId) next.brands.push({ id: owner, name: "个人品牌", goal: "新增关注", audience: "", tone: "", createdAt: now });
    check(next.brands.some(b => b.id === owner), "请先选择归属品牌。");
    check(!next.accounts.some(a => !a.deleted && a.brandId === owner && a.platform === saved.platform && a.name === saved.name),
      "已有同名账号，请换一个方便区分的昵称。");
    next.accounts.push(saved);
  }, state);
  ticket.save(null);
  // First save changes both the bound folder and the active brand. Keep
  // other pending sign-ins in reach without associating them to any account.
  if (!brandId) {
    const scope = { plugin: ctx.plugin, app: ctx.app, rootPath: store.path, brandId: owner };
    for (const platform of PLATFORMS) {
      const other = pending(ctx, platform);
      if (!other.id) continue;
      const dest = pending(scope, platform);
      if (dest.id) continue;
      dest.save(other.id);
      other.save(null);
    }
  }
  return saved;
}

function confirmLogin(ctx, view, attempt, onSaved) {
  const { account, ticket } = attempt;
  const platform = account.platform;
  const d = ctx.dialog("登录" + platform);
  const panel = attempt.embedded ? site.attachSite(ctx, d, account, () => openExternal(ctx, account)) : null;
  if (!panel) {
    const block = ctx.el(d.body, "div", "hs-login-instructions");
    platformIcon(block, platform);
    const copy = ctx.el(block, "div");
    ctx.el(copy, "strong", "", "在浏览器里完成登录");
    ctx.el(copy, "div", "hs-muted", "按官方页面提示扫码或登录，看到自己的账号后再回来确认。");
  }
  const form = panel ? ctx.el(d.body, "div", "hs-web-fields") : d.body;
  const brands = ctx.state.brands;
  const brand = brands.length > 1 ? ctx.select(form, "归属品牌", ctx.brandId || brands[0].id, brands.map(b => [b.id, b.name])) : null;
  const nickname = ctx.input(form, "账号昵称（选填）", attempt.name || "", { placeholder: proposedName(ctx.state, platform, ctx.brandId || brands[0]?.id), maxLength: 60 });
  const extra = ctx.el(form, "details", "hs-log");
  ctx.el(extra, "summary", "", "保存位置 · " + (ctx.rootPath || DEFAULT_FOLDER));
  const path = ctx.rootPath ? null : ctx.input(extra, "笔记库目录", DEFAULT_FOLDER, { maxLength: 600 });
  ctx.el(extra, "p", "hs-muted", "只保存账号档案和运营记录。登录状态保留在当前设备，Helm 不读取密码或验证码。");
  ctx.el(form, "div", "hs-muted", brands.length > 1 ? "Helm 不会自动读取你的平台昵称。" :
    "确认后保存到「" + (brands[0]?.name || "个人品牌") + "」，稍后可编辑。");
  ctx.btn(d.footer, "取消", () => { if (ticket.id === account.id) ticket.save(null); d.close(); }, "quiet");
  ctx.btn(d.footer, "稍后确认", d.close);
  ctx.btn(d.footer, "我已登录，保存账号", async () => {
    check(!panel || panel.canConfirm(), "请等待官方页面加载，确认已登录。页面不可用时可选择 Chrome。");
    const method = panel?.mode || "external";
    const saved = await saveLogin(ctx, view.store, attempt, brand?.value || brands[0]?.id || "", nickname.value, path?.value?.trim() || "");
    if (!saved) {
      d.close();
      // The new directory already held data. Continue with the same browser
      // slot, but require a fresh brand selection in the bound context.
      const fresh = require("./helm-social-view.js").makeContext(view.store, view);
      const next = pending(fresh, platform);
      next.save(account.id);
      if (ctx.rootPath !== fresh.rootPath) ticket.save(null);
      confirmLogin(fresh, view, { account, ticket: next, name: nickname.value, embedded: method === "helm" }, onSaved);
      return;
    }
    d.close();
    onSaved(saved, method);
    view.platform = view.accountId = "";
    view.brandId = saved.brandId;
    view.go("accounts");
    ctx.notice("已保存「" + saved.name + "」。可在账号卡片中打开后台读取指标，或设置同步来源。");
  }, "primary");
  d.onClose = () => {
    panel?.destroy();
    ctx.refresh();
  };
}

function renderLoginPanel(ctx, root, view, actions, expanded = false) {
  const host = ctx.el(root, "section", "hs-login" + (expanded ? " hs-login-start" : ""));
  const head = ctx.el(host, "div", "hs-login-head");
  ctx.el(head, "h3", expanded ? "hs-headline" : "hs-title", expanded ? "登录你的社媒账号" : "登录其他账号");
  if (expanded) ctx.el(head, "p", "hs-muted", "选择平台，直接在 Helm 内打开官方登录页。各账号的登录状态分别保留在本机。");
  const grid = ctx.el(host, "div", "hs-platforms");
  PLATFORMS.forEach((platform, i) => {
    const ticket = pending(ctx, platform);
    const resume = ticket.id && !ctx.state.accounts.some(a => a.id === ticket.id);
    const tile = ctx.btn(grid, "", async () => {
      actions.reset();
      const attempt = await beginLogin(ctx, platform);
      if (attempt) confirmLogin(ctx, view, attempt, actions.saved);
    }, "hs-platform-tile");
    tile.dataset.platform = platform;
    const label = (resume ? "继续登录" : "登录") + platform;
    tile.setAttribute("aria-label", label);
    platformIcon(tile, platform);
    const caption = ctx.el(tile, "span", "hs-platform-text");
    ctx.el(caption, "strong", "", platform);
    if (expanded) ctx.el(caption, "small", "", CENTERS[i]);
    const call = ctx.el(tile, "span", "hs-login-call", resume ? "继续登录" : "去登录");
    ctx.el(call, "span", "hs-login-arrow", "→").setAttribute("aria-hidden", "true");
  });
  return host;
}

module.exports = { PLATFORMS, beginLogin, saveLogin, renderLoginPanel };
