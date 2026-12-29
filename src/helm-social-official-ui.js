const api = require("./helm-social-official.js");
const { check } = require("./helm-social-model.js");

function connect(ctx, account, connected) {
  const d = ctx.dialog("连接" + account.platform + "官方数据", "请使用你或组织运营的 Helm 授权服务。该服务需有平台审核通过的应用，负责保管平台授权凭据和读取指标。");
  const address = ctx.input(d.body, "可信授权服务地址", "", { type: "url", placeholder: "https://social.example.org" });
  ctx.el(d.body, "div", "hs-muted", "此处只填写服务域名。不要填写创作后台网址、密码、Cookie 或令牌。没有授权服务时可直接绑定本地报表。");
  const status = ctx.el(d.body, "div", "hs-note", "授权后会显示平台昵称，请核实后再连接。");
  ctx.btn(d.footer, "取消", d.close, "quiet");
  let operation;
  const button = ctx.btn(d.footer, "前往官方授权", async () => {
    if (!operation) {
      const origin = api.originOf(address.value);
      address.disabled = true;
      try {
        const start = await api.begin(ctx, account, origin);
        if (!d.node.open) return;
        const permission = start.archives ? "粉丝数及最近 10 条公开稿件的标题和互动数据" : "粉丝数";
        if (!await ctx.confirm("确认授权服务", "由 " + origin + " 为「" + account.name + "」读取昵称、账号标识、" +
          permission + "。请核对官方页面上的应用名称和权限。", "打开官方页面")) return;
        try {
          if (require("obsidian").Platform?.isDesktopApp) await require("electron").shell.openExternal(start.url);
          else if (typeof window !== "undefined" && typeof window.open === "function") window.open(start.url, "_blank", "noopener,noreferrer");
          else throw new Error();
        } catch { throw new Error("无法打开官方授权页，请检查系统浏览器。"); }
        operation = start;
        status.textContent = "请在浏览器完成授权，然后在 5 分钟内返回这里核对平台账号。";
        button.textContent = "已授权，核对账号";
      } finally {
        if (!operation) address.disabled = false;
      }
      return;
    }
    const result = await operation.claim((name, suffix) => d.node.open && ctx.confirm("确认关联此账号？",
      "平台账号「" + name + "」（授权标识末尾 " + suffix + "）将关联到「" + account.name +
      "」。确认后立即获取数据，运行期间每 6 小时自动更新。连接凭据存入 Obsidian 密钥存储。", "连接并同步"));
    if (result === "pending") {
      status.textContent = "尚未收到授权结果，请检查浏览器中的授权页面。";
      return;
    }
    d.close();
    if (result === "connected" && !ctx.closed) await connected();
  }, "primary");
}

function renderOfficial(ctx, host, a, { redraw, sync }) {
  const config = api.binding(ctx, a);
  const box = ctx.el(host, "section", "hs-panel hs-stack");
  const header = ctx.el(box, "div", "hs-split");
  ctx.el(header, "strong", "", "官方数据");
  if (!api.PROVIDERS.has(a.platform)) {
    ctx.el(header, "span", "hs-badge", "暂不可用");
    ctx.el(box, "div", "hs-muted", a.platform === "小红书"
      ? "小红书的粉丝和笔记接口仍限内测。可在桌面版读取后台页面，也可绑定报表或手动输入。"
      : "此平台尚无内置接口。可绑定报表或手动输入数据。");
    return;
  }
  const status = config?.stale ? "账号有变动" : config?.issue ? "需检查" : !config ? "未授权" :
    config.automatic ? "每 6 小时" : "已暂停自动更新";
  ctx.el(header, "span", "hs-badge" + (config?.stale || config?.issue ? " is-warn" : ""), status);
  if (!config) {
    ctx.el(box, "div", "hs-muted", a.platform === "抖音" ?
      "有获批应用的授权服务可自动读取粉丝总数。需超过 100 位粉丝，首次授权后可能需等待两天。" :
      "有获批应用的授权服务可自动读取粉丝数。另获稿件权限后可同步近期公开视频数据。");
    if (!api.available(ctx) || !require("obsidian").Platform?.isDesktopApp) {
      ctx.el(box, "div", "hs-muted", "连接需使用支持密钥存储的桌面版 Obsidian。");
    } else ctx.btn(ctx.el(box, "div", "hs-row"), "连接官方数据", () => connect(ctx, a, sync), "primary");
    return;
  }
  ctx.el(box, "div", "hs-muted", config.origin + (config.archives ? " · 粉丝和公开稿件" : " · 粉丝数"));
  if (config.success) ctx.el(box, "div", "hs-muted", "上次成功 " + new Date(config.success).toLocaleString("zh-CN") +
    (config.pending ? " · " + config.pending + " 条新作品待确认" : ""));
  if (config.stale || config.issue) ctx.el(box, "div", "hs-note", config.stale ?
    "账号资料已变动，已停止读取。请断开后重新核对授权。" : api.messages[config.issue] || "请检查连接。");
  const row = ctx.el(box, "div", "hs-row");
  if (!config.stale) {
    ctx.btn(row, "立即获取", sync, "primary");
    ctx.btn(row, config.automatic ? "暂停自动更新" : "开启自动更新", () => {
      api.setAutomatic(ctx, a, config, !config.automatic);
      redraw();
      ctx.refresh();
    });
  }
  ctx.btn(row, "断开连接", async () => {
    if (!await ctx.confirm("断开官方数据连接？", "将清除授权服务中的此连接和本机密钥，保留历史指标。也可到平台的授权管理中取消应用授权。", "断开连接")) return;
    try { await api.disconnect(ctx, a, config); }
    catch {
      if (!await ctx.confirm("无法确认服务端已断开", "只移除本机连接后，请在平台设置中撤销授权。", "仅移除本机连接")) return;
    }
    api.forget(ctx, a, config);
    redraw();
    ctx.refresh();
  }, "quiet");
}

module.exports = { renderOfficial };
