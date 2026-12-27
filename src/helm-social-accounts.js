const browser = require("./helm-social-browser.js");
const site = require("./helm-social-webview.js");
const { ACCOUNT_METRICS } = require("./helm-social-sync-data.js");

const { PLATFORMS, renderLoginPanel } = require("./helm-social-login.js");
const { platformIcon } = require("./helm-social-icons.js");
const LOGIN = {
  checked: "本次人工核对相符",
  expired: "需要重新登录",
  mismatch: "当前账号不符",
  unknown: "待核对"
};
const sessions = new WeakMap();

// Only a local binding can enable data access, independent of website checks.
function capabilities(account, ctx) {
  const backend = browser.creatorUrl(account?.platform);
  const api = require("./helm-social-official.js");
  const local = ctx && api.binding(ctx, account);
  const authorize = !!ctx && account?.active === true && api.PROVIDERS.has(account.platform) && api.available(ctx);
  let reason = "请在官方创作后台完成发布。数据授权仅用于读取指标。";
  if (!backend) reason = "该平台尚无内置入口，请自行进入官方后台并回填结果。";
  if (account?.active !== true) reason = "账号已停用，保留历史记录。";
  return { backend, publish: false, sync: !!(authorize && local && !local.stale && !local.issue), authorize, reason };
}

function session(ctx) {
  const owner = ctx.plugin || ctx.app;
  if (!sessions.has(owner)) sessions.set(owner, { current: null, checks: new Map() });
  return sessions.get(owner);
}

// Vault-scoped, *device-local* storage. Keep only a timestamp, reminder and
// manual finding here. A past finding never authorizes a publication.
function checkKey(account) {
  return "helm-social-check-v1:" + JSON.stringify([account.brandId, account.id]);
}

function clearSession(ctx, account) {
  const live = session(ctx);
  const key = checkKey(account);
  live.checks.delete(key);
  if (live.current?.account === key) live.current = null;
}

function remember(ctx, account, status, remindAt = "") {
  const key = checkKey(account);
  const entry = { status, at: new Date().toISOString(), remindAt };
  session(ctx).checks.set(key, entry);
  try {
    ctx.app.saveLocalStorage(key, entry);
  } catch {
    ctx.notice("本机核对记录仅保留到本次关闭 Helm。");
  }
}

function localStatus(ctx, account) {
  if (!account?.active) return { label: "已停用", verified: false, status: "inactive" };
  const key = checkKey(account);
  const live = session(ctx);
  let entry = live.checks.get(key);
  if (!entry) {
    try {
      entry = ctx.app.loadLocalStorage(key);
    } catch {
      // If this device has no local settings, require a fresh check.
    }
  }
  if (!entry || !Object.hasOwn(LOGIN, entry.status) || !Number.isFinite(Date.parse(entry.at))) {
    return { label: LOGIN.unknown, verified: false, status: "unknown" };
  }
  const remindAt = /^\d{4}-\d{2}-\d{2}$/.test(entry.remindAt) ? entry.remindAt : "";
  const due = !!remindAt && remindAt <= ctx.today();
  const verified = entry.status === "checked" && !due && live.current?.confirmed === true && live.current.account === key &&
    live.current.identity === account.identity && live.current.platform === account.platform &&
    live.checks.get(key) === entry;
  let label = LOGIN[entry.status];
  if (!verified && entry.status === "checked") label = due ? "已到核对日" : "需重新核对";
  return { label, status: entry.status, verified, checkedAt: entry.at, remindAt, due };
}

function currentAccount(state, brandId, account) {
  const item = state.accounts.find(row => row.id === account.id && row.brandId === brandId);
  if (!item || item.deleted || ["brandId", "name", "platform", "identity", "goal", "active"].some(key => item[key] !== account[key])) {
    throw new Error("账号已变动，请刷新后重新选择。");
  }
  return item;
}

function activeAccount(ctx, account) {
  if (ctx.closed) throw new Error("页面已关闭，请重新打开。");
  const item = currentAccount(ctx.state, ctx.brandId, account);
  if (item.active !== true) throw new Error("该账号已停用。");
  return item;
}

function accountLabel(account) {
  return account.platform + " · " + account.name + (account.identity ? "（" + account.identity + "）" : "");
}

async function openBackend(ctx, account, mode = site.preferredBrowser(ctx, account), readOnOpen = false) {
  if (!await ctx.isFresh()) throw new Error("运营资料已变化，请刷新后再打开账号。");
  activeAccount(ctx, account);
  session(ctx).current = null;
  const capability = capabilities(account);
  if (!capability.backend) {
    ctx.notice(capability.reason);
    return false;
  }
  if (mode === "helm" && site.canEmbed(ctx.doc)) {
    const dialog = ctx.dialog(accountLabel(account));
    const panel = site.attachSite(ctx, dialog, account, () => openBackend(ctx, account, "external"));
    dialog.accountId = account.id;
    dialog.onClose = () => { panel.destroy(); ctx.refresh(); };
    ctx.btn(dialog.footer, "关闭", dialog.close);
    ctx.btn(dialog.footer, "同步数据", () => require("./helm-social-sync-ui.js").syncNow(ctx, account));
    const message = ctx.el(dialog.footer, "span", "hs-muted hs-read-status", readOnOpen ?
      "将在数据页加载后识别可见指标，核对后保存。" : "打开数据概览，滚动到想读取的指标。");
    message.setAttribute("role", "status");
    let reading = false;
    async function read() {
      if (reading || ctx.closed) return;
      reading = true;
      try {
        if (!await ctx.isFresh()) throw new Error("运营资料已变化，请重新打开后台。");
        activeAccount(ctx, account);
        message.textContent = "正在识别可见指标…";
        const { snapshot, guard } = await panel.readPage();
        guard();
        const page = require("./helm-social-page.js");
        const result = page.extract(ctx, account, snapshot);
        message.textContent = "识别到 " + result.items.length + " 项指标、" + result.tables.length + " 张表格。";
        page.reviewPage(ctx, account, result, guard, () => {
          dialog.close();
          ctx.go("metrics", account.id);
        });
      } catch (error) {
        message.textContent = error.message || "读取未完成，请重新加载。";
      } finally {
        reading = false;
      }
    }
    if (readOnOpen) panel.readWhenReady(read);
    ctx.btn(dialog.footer, "读取本页数据", read, "primary");
    ctx.btn(dialog.footer, "核对登录身份", async () => {
      if (!panel.canConfirm()) throw new Error("请先打开官方页面并完成登录。");
      if (await verifyIdentity(ctx, account)) {
        site.rememberBrowser(ctx, account, panel.mode);
        dialog.close();
      }
    });
    return true;
  }
  if (readOnOpen) throw new Error("仅桌面版 Helm 的内嵌后台支持页面读取，可使用报表导入。");
  if (mode === "helm" && ctx.doc &&
      !await ctx.confirm("无法在当前窗口内打开", "可在独立 Chrome 窗口打开官方后台。", "用 Chrome 打开")) return false;
  try {
    await browser.launchIsolated(account, ctx.app.vault.adapter?.getBasePath?.() || "");
  } catch (error) {
    const confirmed = await ctx.confirm("使用默认浏览器打开？",
      error.message + " 默认浏览器可能沿用其他账号。请自行切换到 " + accountLabel(account) + " 后核对。打开地址 " +
      capability.backend, "打开官方后台");
    if (!confirmed) return false;
    if (!await ctx.isFresh()) throw new Error("运营资料已变化，请刷新后再打开账号。");
    await browser.openDefault(activeAccount(ctx, account));
  }
  ctx.notice("请在官方后台登录并核对 " + accountLabel(account) + "。");
  return true;
}

// Each call represents one deliberate check. Opening another login invalidates
// a pending confirmation, including checks initiated from another split pane.
function verifyIdentity(ctx, account) {
  activeAccount(ctx, account);
  const live = session(ctx);
  const ticket = { account: checkKey(account), platform: account.platform, identity: account.identity };
  live.current = ticket;
  return new Promise(resolve => {
    const dialog = ctx.dialog("核对本次登录身份",
      "请在官方创作后台查看当前账号。核对只用于本次操作，不会授权 Helm 代发。");
    dialog.onClose = () => {
      if (live.current === ticket && !ticket.confirmed) live.current = null;
      resolve(false);
    };
    ctx.el(dialog.body, "strong", "hs-title", ctx.brand.name + " · " + accountLabel(account));
    const result = ctx.select(dialog.body, "后台显示", "", [
      ["", "选择核对结果"], ["checked", "账号相符"], ["expired", "未登录或登录已过期"],
      ["mismatch", "显示的是其他账号"], ["unknown", "暂时无法确认"]
    ]);
    const remind = ctx.input(dialog.body, "下次核对提醒（本机，可选）", "", { type: "date", min: ctx.today() });
    ctx.btn(dialog.footer, "取消", () => dialog.close());
    ctx.btn(dialog.footer, "确认核对结果", async () => {
      if (!await ctx.isFresh()) throw new Error("运营资料已变化，请刷新后重新核对。");
      if (live.current !== ticket) throw new Error("已切换账号，请重新核对。");
      activeAccount(ctx, account);
      const status = result.value;
      if (!Object.hasOwn(LOGIN, status)) throw new Error("请先选择后台实际显示的账号状态。");
      if (remind.value && remind.value <= ctx.today()) throw new Error("下次核对日期应晚于今天。");
      ticket.confirmed = status === "checked";
      remember(ctx, account, status, remind.value);
      resolve(status === "checked");
      dialog.close();
      if (status !== "checked") ctx.notice(LOGIN[status] + "，暂缓交稿。");
    }, "primary");
  });
}

function accountForm(ctx, previous) {
  const stateAtOpen = ctx.state;
  const dialog = ctx.dialog(previous ? "编辑账号" : "添加账号",
    "归属 " + ctx.brand.name + "。这里只登记公开资料，请勿填写手机号、密码或验证码。");
  const platforms = [...PLATFORMS, "其他平台"];
  const selected = previous?.platform || PLATFORMS[0];
  const platform = ctx.select(dialog.body, "平台", PLATFORMS.includes(selected) ? selected : "其他平台",
    platforms.map(label => [label, label]));
  const other = ctx.input(dialog.body, "其他平台名称", PLATFORMS.includes(selected) ? "" : selected,
    { placeholder: "如视频号", maxLength: 20 });
  const toggleOther = () => { other.parentElement.hidden = platform.value !== "其他平台"; };
  toggleOther();
  platform.addEventListener("change", toggleOther);
  // Changes to the platform would relabel all prior publication metrics.
  platform.disabled = !!previous;
  other.readOnly = !!previous;
  const name = ctx.input(dialog.body, "账号名称", previous?.name || "", {
    required: true, placeholder: "例如，主账号、日常分享", maxLength: 60
  });
  const identity = ctx.input(dialog.body, "平台公开账号标识（可选）", previous?.identity || "", {
    placeholder: "小红书号、抖音号或 B 站 UID", maxLength: 64
  });
  const goal = ctx.input(dialog.body, "独立目标（留空沿用品牌目标）", previous?.goal || "", {
    placeholder: ctx.brand.goal || "例如，新增关注、互动量", maxLength: 60
  });
  const choices = ctx.el(dialog.body, "datalist");
  choices.id = ctx.id("goals");
  for (const label of [...ACCOUNT_METRICS, "完播率"]) ctx.el(choices, "option").value = label;
  goal.setAttribute("list", choices.id);
  ctx.el(dialog.body, "p", "hs-muted", "更换实际运营账号时，请停用旧档案后另建账号，以保留各自的数据。");
  ctx.btn(dialog.footer, "取消", () => dialog.close());
  ctx.btn(dialog.footer, previous ? "保存修改" : "添加账号", async () => {
    const account = {
      id: previous?.id || ctx.id("account"), brandId: ctx.brandId,
      platform: previous?.platform || (platform.value === "其他平台" ? other.value.trim() : platform.value),
      name: name.value.trim(), identity: identity.value.trim(), goal: goal.value.trim(),
      active: previous?.active ?? true, createdAt: previous?.createdAt || new Date().toISOString()
    };
    if (!account.name || !account.platform) throw new Error("请填写平台和账号名称。");
    if (account.platform === "其他平台") throw new Error("请填写具体的平台名称。");
    if (!/^[\p{L}\p{N} ._-]{1,20}$/u.test(account.platform)) throw new Error("请填写平台名称，无需输入网址。");
    if (account.identity && !/^@?[\p{L}\p{N}._-]{1,64}$/u.test(account.identity)) {
      throw new Error("请只填写公开账号名或 UID。");
    }
    await ctx.write(state => {
      if (!state.brands.some(brand => brand.id === account.brandId)) throw new Error("品牌已变动，请重新选择。");
      const duplicate = state.accounts.some(row => !row.deleted && row.id !== account.id && row.brandId === account.brandId &&
        row.platform === account.platform && (row.name === account.name ||
          (account.identity && row.identity === account.identity)));
      if (duplicate) throw new Error("此品牌在同平台已有相同名称或账号标识，请核对已停用账号。");
      if (previous && previous.identity !== account.identity &&
        state.publications.some(p => p.accountId === account.id && ["unknown", "submitted"].includes(p.status))) {
        throw new Error("请先核实这条账号的投稿结果，再修改平台标识。");
      }
      if (!previous) state.accounts.push(account);
      else Object.assign(currentAccount(state, ctx.brandId, previous), account);
    }, stateAtOpen);
    if (previous && previous.identity !== account.identity) {
      session(ctx).current = null;
      remember(ctx, account, "unknown");
      ctx.notice("账号标识已变更，请在新的专用窗口重新登录。");
      ctx.refresh();
    }
    dialog.close();
  }, "primary");
}

async function toggleAccount(ctx, account) {
  if (account.active && !await ctx.confirm("停用 " + account.name + "？",
    "停用后保留连接和历史数据，暂停交稿和自动同步。要撤销授权，请先断开数据连接。浏览器中的登录需要你自行退出。", "停用账号")) return;
  session(ctx).current = null;
  await ctx.write(state => {
    currentAccount(state, ctx.brandId, account).active = !account.active;
  });
}

function platformLogins(ctx, root, view, expanded) {
  return renderLoginPanel(ctx, root, view, {
    reset: () => { session(ctx).current = null; },
    saved(account, mode) {
      site.rememberBrowser(ctx, account, mode);
      session(ctx).current = { account: checkKey(account), platform: account.platform, identity: account.identity, confirmed: true };
      remember(ctx, account, "checked");
    }
  }, expanded);
}

function renderAccounts(ctx, root, view) {
  if (view) platformLogins(ctx, root, view, !ctx.state.accounts.some(a => a.brandId === ctx.brandId && a.active));
  const title = ctx.el(root, "div", "hs-split");
  ctx.el(title, "h3", "hs-title", ctx.brand.name + " · 账号管理");
  ctx.btn(title, "添加账号", () => accountForm(ctx), "quiet");

  const accounts = ctx.accounts.filter(row => !row.deleted && (!ctx.accountId || row.id === ctx.accountId));
  if (!accounts.length) {
    ctx.el(root, "p", "hs-muted", "可以直接点上方平台登录，也可以手动添加其他平台的账号。");
    return;
  }
  const grid = ctx.el(root, "div", "hs-grid");
  for (const account of accounts) {
    const card = ctx.el(grid, "section", "hs-panel hs-stack hs-account-card");
    const heading = ctx.el(card, "div", "hs-split");
    const label = ctx.el(heading, "div", "hs-row hs-account-label");
    platformIcon(label, account.platform);
    ctx.el(label, "strong", "hs-title", accountLabel(account));
    ctx.btn(heading, "编辑", () => accountForm(ctx, account), "quiet");
    ctx.el(card, "div", "hs-muted", (account.goal ? "独立目标 · " : "品牌目标 · ") + (account.goal || ctx.brand.goal || "未设置"));
    const status = localStatus(ctx, account);
    const row = ctx.el(card, "div", "hs-row");
    ctx.el(row, "span", "", "网页登录");
    const style = status.verified ? "is-ok" : ["mismatch", "expired"].includes(status.status) ? "is-bad" : "is-warn";
    ctx.el(row, "span", "hs-badge " + style, status.label);
    if (status.checkedAt) {
      ctx.el(card, "div", "hs-muted", "手动核对 " + new Date(status.checkedAt).toLocaleString("zh-CN") +
        (status.remindAt ? " · 提醒 " + status.remindAt : ""));
    }
    const capability = capabilities(account, ctx);
    const link = require("./helm-social-official.js").binding(ctx, account);
    const reports = require("./helm-social-sync.js").settings(ctx, account);
    if (account.active) {
      const info = ctx.el(card, "div", "hs-row");
      ctx.el(info, "span", "", "数据来源");
      if (link) ctx.el(info, "span", "hs-badge " + (capability.sync ? "is-ok" : "is-warn"),
        !capability.sync ? "官方连接需检查" : link.automatic ? "官方自动更新" : "官方手动更新");
      if (reports.enabled) ctx.el(info, "span", "hs-badge", reports.automatic ? "报表自动导入" : "已绑定报表");
      if (!link && !reports.enabled) ctx.el(info, "span", "hs-muted", "手动导入或补录");
      ctx.btn(info, "同步设置", () => require("./helm-social-sync-ui.js").syncDialog(ctx, account), "quiet");
    }
    if (!capability.backend) ctx.el(card, "div", "hs-muted", capability.reason);
    if (account.active) {
      ctx.btn(row, "核对身份", async () => {
        await verifyIdentity(ctx, account);
        ctx.refresh();
      }, "quiet");
      const actions = ctx.el(card, "div", "hs-row hs-account-actions");
      if (capability.backend) ctx.btn(actions, status.status === "expired" ? "重新登录" : status.verified ? "打开后台" : "登录后台", async () => {
        await openBackend(ctx, account);
        ctx.refresh();
      }, "primary");
      if (capability.backend && site.preferredBrowser(ctx, account) === "external" && site.canEmbed(ctx.doc)) {
        ctx.btn(actions, "在 Helm 内打开", () => openBackend(ctx, account, "helm"));
      }
      if (capability.backend && site.canEmbed(ctx.doc)) {
        ctx.btn(actions, "读取页面数据", () => openBackend(ctx, account, "helm", true));
      }
      if (link || reports.enabled || !capability.backend || !site.canEmbed(ctx.doc)) {
        ctx.btn(actions, "同步数据", () => require("./helm-social-sync-ui.js").syncNow(ctx, account));
      }
    }
    const manage = ctx.el(card, "div", "hs-row hs-account-manage");
    ctx.btn(manage, account.active ? "停用" : "重新启用", () => toggleAccount(ctx, account), "quiet");
    ctx.btn(manage, "删除账号", () => require("./helm-social-delete.js").deleteAccount(ctx, account,
      () => clearSession(ctx, account)), "danger");
  }
}

module.exports = { checkKey, clearSession, platformLogins, renderAccounts, localStatus, openBackend, verifyIdentity, capabilities };
