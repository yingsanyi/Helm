const { SocialStore, localDate, check } = require("./helm-social-model.js");
const { el, icon, header, empty, item, editor, makeContext } = require("./helm-social-view.js");
const { pending, LOOKUP } = require("./helm-social-workflow.js");
const { platformIcon } = require("./helm-social-icons.js");
const { renderTopics, renderStudio, topicDialog } = require("./helm-social-studio.js");
const { platformLogins, renderAccounts, localStatus } = require("./helm-social-accounts.js");
const { renderPublish, stamp } = require("./helm-social-publish.js");
const { renderMetrics } = require("./helm-social-metrics.js");
const { syncDue } = require("./helm-social-sync.js");
const { renderAI, runDue } = require("./helm-social-ai.js");

const PAGES = [
  ["overview", "运营总览", "layout-dashboard", renderOverview],
  ["accounts", "账号管理", "users", renderAccounts],
  ["topics", "选题中心", "lightbulb", renderTopics],
  ["studio", "创作工作台", "pen-line", renderStudio],
  ["publish", "发布中心", "calendar-days", renderPublish],
  ["metrics", "数据中心", "chart-column", renderMetrics],
  ["ai", "AI 运营助手", "sparkles", renderAI]
];

function counts(state, pubs, brandId, day) {
  const metrics = new Set(state.metrics.map(m => m.publicationId));
  return {
    today: pubs.filter(p => p.scheduledAt?.startsWith(day) && pending(p)).length,
    topics: state.topics.filter(t => (!brandId || brandId === t.brandId) && t.status === "candidate").length,
    review: pubs.filter(p => p.status === "published" && !metrics.has(p.id)).length,
    alerts: pubs.filter(p => ["review", "unknown", "failed"].includes(p.status)).length
  };
}

class SocialCenter extends SocialStore {
  async checkDue() {
    if (!this.path || this.closed || this.running) return;
    this.running = true;
    try {
      await this.refresh();
      if (this.ready) {
        const ctx = makeContext(this);
        this.remind(ctx);
        await require("./helm-social-official.js").officialDue(ctx);
        if (this.ready && !ctx.closed) await syncDue(ctx);
        if (this.ready && !ctx.closed) await runDue(ctx);
      }
    } catch (error) {
      if (!this.issue && !this.closed) makeContext(this).error(error);
    } finally {
      this.running = false;
    }
  }
  // A manual check date is a reminder, never evidence of a live login.
  remind(ctx) {
    const day = ctx.today();
    const key = "helm-social-last-check-reminder";
    if (this.reminded === day) return;
    const count = this.state.accounts.filter(a => a.active && localStatus(ctx, a).due).length;
    if (!count) return;
    try {
      if (ctx.app.loadLocalStorage(key) === day) return;
      ctx.app.saveLocalStorage(key, day);
    } catch {
      // Keep a per-session limit if device storage is unavailable.
    }
    this.reminded = day;
    ctx.notice("社媒运营 · " + count + " 个账号已到核对日期，请在账号管理中检查登录状态。");
  }
  plans(day) {
    if (!this.ready) return [];
    return this.state.publications.filter(p => p.scheduledAt?.startsWith(day) && pending(p)).map(p => {
      const account = this.state.accounts.find(a => a.id === p.accountId);
      return { id: p.id, scheduledAt: p.scheduledAt, title: [p.platform, account?.name, p.title].filter(Boolean).join(" · ") };
    });
  }
  summary() {
    return this.ready ? counts(this.state, this.state.publications, "", localDate()) : null;
  }
}

function settingsDialog(ctx, view) {
  const d = ctx.dialog("运营资料目录", "选用独立目录。首次启用时创建「运营记录」子目录，已有记录原地读取。更换目录不会移动或删除旧资料。");
  const path = ctx.input(d.body, "笔记库相对路径", view.store.path || "社媒运营", { required: true, maxLength: 600 });
  el(d.body, "div", "hs-note", "稿件和指标以普通 Markdown 文件保存在笔记库内，未加密。请勿写入密码、验证码或密钥。两台电脑需绑定同一个同步目录。");
  ctx.btn(d.footer, "取消", d.close);
  ctx.btn(d.footer, "绑定目录", async () => {
    const value = path.value.trim();
    check(value, "请输入目录。");
    await view.store.bind(value);
    d.close();
    view.brandId = "";
    view.platform = view.accountId = "";
    view.go(view.seed ? "topics" : "overview");
  }, "primary");
}

function brandDialog(ctx, view, brand) {
  const d = editor(ctx, brand ? "编辑品牌" : "新建品牌", "品牌用来区分账号、选题与素材。个人账号也可以归在一个品牌下。",
    brand ? "保存品牌" : "创建品牌", async state => {
      const value = { name: name.value.trim(), audience: audience.value.trim(), tone: tone.value.trim(), goal: goal.value.trim() };
      const id = brand?.id || ctx.id("brand");
      check(value.name && value.goal, "请填写品牌名和默认目标。");
      await ctx.write(next => {
        check(!next.brands.some(b => b.id !== id && b.name === value.name), "该品牌名已存在。");
        if (brand) Object.assign(next.brands.find(b => b.id === id), value);
        else next.brands.push({ id, ...value, createdAt: new Date().toISOString() });
      }, state);
      view.brandId = id;
      view.platform = view.accountId = "";
      d.close();
      view.go(view.seed ? "topics" : brand ? view.page : "accounts");
    });
  const name = ctx.input(d.body, "品牌名称", brand?.name, { required: true, maxLength: 46, placeholder: "例如，个人创作、工作室" });
  const goal = ctx.input(d.body, "默认运营目标", brand?.goal || "新增关注", { required: true, maxLength: 60, placeholder: "例如，新增关注、有效咨询" });
  const options = el(d.body, "datalist");
  options.id = ctx.id("goals");
  for (const metric of [...require("./helm-social-sync-data.js").ACCOUNT_METRICS, "完播率"]) el(options, "option").value = metric;
  goal.setAttribute("list", options.id);
  const audience = ctx.input(d.body, "目标受众", brand?.audience, { maxLength: 250, placeholder: "希望内容触达哪些人？" });
  const tone = ctx.input(d.body, "内容风格", brand?.tone, { type: "textarea", rows: 3, maxLength: 400, placeholder: "例如，简明易懂，多用真实案例" });
  name.focus();
}

function renderConflicts(ctx, view, root) {
  const store = view.store;
  const conflict = store.conflicts[0];
  header(root, "发现 " + store.conflicts.length + " 条同步冲突", "各版本均已保留。请选择本条要沿用的版本，解决冲突前暂停生成与交稿。");
  for (const op of conflict.versions) {
    const box = el(root, "div", "hs-panel hs-stack");
    const value = op.value;
    const actions = header(box, value?.title || value?.name || value?.metric || "记录", new Date(op.at).toLocaleString("zh-CN"));
    el(box, "pre", "hs-prose", value ? JSON.stringify(value, null, 2) : "此版本移除了这条记录。");
    if (op.key === "accounts" && !value?.deleted && conflict.versions.some(v => v.value?.deleted)) {
      el(actions, "span", "hs-muted", "账号已在另一台设备删除，原档案仅供核对。");
      continue;
    }
    ctx.btn(actions, "选择此版本", async () => {
      if (await ctx.confirm("确认使用这个版本？", "历史文件不会删除。发布前仍需核对。")) await store.resolve(conflict, op);
    });
  }
}

function renderOverview(ctx, root, view) {
  const state = ctx.state;
  const pubs = ctx.publications;
  const summary = counts(state, pubs, ctx.brandId, ctx.today());
  const active = state.accounts.filter(a => a.active && (!ctx.brandId || a.brandId === ctx.brandId) &&
    (!ctx.platform || a.platform === ctx.platform) && (!ctx.accountId || a.id === ctx.accountId));
  const hasAccounts = state.accounts.some(a => a.active && (!ctx.brandId || a.brandId === ctx.brandId));
  platformLogins(ctx, root, view, !hasAccounts);
  const byId = new Map(state.accounts.map(a => [a.id, a]));
  const brandNames = new Map(state.brands.map(b => [b.id, b.name]));
  const panel = el(root, "section", "hs-hero");
  const dateRow = el(panel, "div", "hs-split");
  el(dateRow, "div", "hs-kicker", new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" }));
  if (active.length) ctx.btn(dateRow, "同步数据", () => require("./helm-social-sync-ui.js").syncNow(ctx));
  const message = summary.alerts ? "有 " + summary.alerts + " 条发布记录需要核对" : summary.today ?
    "今天计划发布 " + summary.today + " 条内容" : summary.topics ?
    "有 " + summary.topics + " 个选题等你挑选" : "从一个新选题开始";
  el(panel, "h2", "hs-headline", message);
  el(panel, "div", "hs-muted", (ctx.brand ? ctx.brand.name + " · " + ctx.brand.goal : state.brands.length + " 个品牌") +
    "  /  " + active.length + " 个启用账号");
  const row = el(panel, "div", "hs-stats");
  for (const [key, label, page] of [["topics", "待确认选题", "topics"], ["today", "今日待发", "publish"],
    ["alerts", "待核对", "publish"], ["review", "待补数据", "metrics"]]) {
    const btn = ctx.btn(row, "", () => {
      const first = key === "topics" ? state.topics.find(t => t.status === "candidate" && (!ctx.brandId || t.brandId === ctx.brandId)) :
        pubs.find(p => key === "review" ? p.status === "published" && !state.metrics.some(m => m.publicationId === p.id) :
          key === "today" ? p.scheduledAt?.startsWith(ctx.today()) && pending(p) : ["review", "unknown", "failed"].includes(p.status));
      view.navigate(page, first?.brandId, key === "topics" ? "" : first?.id);
    }, "hs-stat");
    el(btn, "strong", "", String(summary[key]));
    el(btn, "span", "", label);
  }
  const grid = el(root, "div", "hs-overview");
  const due = el(grid, "section", "hs-panel");
  ctx.btn(header(due, "发布队列", "优先显示异常和近期排期"), "全部记录", () => ctx.go("publish"), "quiet");
  const rank = p => ["review", "unknown", "failed"].includes(p.status) ? 0 : 1;
  const queue = pubs.filter(p => !["published", "cancelled"].includes(p.status)).sort((a, b) =>
    rank(a) - rank(b) || (a.scheduledAt || "z").localeCompare(b.scheduledAt || "z"));
  if (!queue.length) empty(due, "暂无待发内容。先整理稿件，再为账号安排发布时间。");
  for (const p of queue.slice(0, 6)) {
    const a = byId.get(p.accountId);
    const group = item(due, p.title, [brandNames.get(p.brandId), p.platform, a?.name, stamp(p.scheduledAt)].join(" · "),
      LOOKUP[p.status], rank(p) ? "" : "is-warn");
    const line = group.parentElement;
    line.prepend(platformIcon(line, p.platform));
    ctx.btn(group, "查看", () => view.navigate("publish", p.brandId, p.id), "quiet");
  }
  const channels = el(grid, "section", "hs-panel");
  ctx.btn(header(channels, "账号与目标"), "管理", () => ctx.go("accounts"), "quiet");
  if (!active.length) ctx.btn(channels, "添加首个账号", () => ctx.go("accounts"));
  for (const account of active.filter(a => !ctx.accountId || a.id === ctx.accountId).slice(0, 8)) {
    const owner = state.brands.find(b => b.id === account.brandId);
    const status = localStatus(ctx, account);
    const actions = item(channels, account.name, [owner.name, account.platform, account.goal || owner.goal].join(" · "));
    const line = actions.parentElement;
    line.prepend(platformIcon(line, account.platform));
    ctx.btn(actions, status.label, () => {
      view.accountId = account.id;
      view.brandId = account.brandId;
      view.go("accounts");
    }, "quiet");
  }
  const ideas = el(root, "section", "hs-panel");
  ctx.btn(header(ideas, "待挑选的方向"), "查看全部选题", () => ctx.go("topics"), "quiet");
  const candidates = state.topics.filter(t => t.status === "candidate" && (!ctx.brandId || ctx.brandId === t.brandId));
  if (!candidates.length) empty(ideas, "从「灵感拾光」转为选题，或在 AI 运营助手中查看复盘建议。");
  for (const t of candidates.slice(0, 4)) {
    const group = item(ideas, t.title, brandNames.get(t.brandId));
    ctx.btn(group, "核对选题", () => view.navigate("topics", t.brandId));
  }
}

class SocialView {
  constructor(host) {
    this.host = host;
    this.store = host.plugin.social;
    this.dialogs = new Set();
    this.generation = 0;
    this.page = "overview";
    this.brandId = this.platform = this.accountId = this.focusId = "";
    this.positions = new Map();
  }
  destroy() {
    this.closed = true;
    this.seed = null;
    this.generation++;
    this.unsubscribe?.();
    for (const d of this.dialogs) d.close();
  }
  mount(root, options = {}) {
    this.root = root;
    this.closed = false;
    root.classList.add("helm-social");
    root.dataset.helmTheme = this.host.plugin.currentTheme();
    this.unsubscribe?.();
    this.unsubscribe = this.store.onChange(() => this.render());
    if (options.seed) {
      this.seed = options.seed;
      if (typeof this.seed.cardText === "string") {
        const body = require("./helm-social-sources.js").cleanSourceText(this.seed.cardText);
        this.seed = { body, title: body.slice(0, 60), originPaths: this.seed.originPaths };
      }
    }
    this.go(options.page || this.page, options.focusId);
    if (!this.store.loaded && this.store.path) void this.store.refresh().catch(() => {});
  }
  navigate(page, brandId, focusId) {
    if (brandId && this.brandId !== brandId) {
      this.brandId = brandId;
      this.platform = this.accountId = "";
    }
    this.go(page, focusId);
  }
  go(page, focusId = "") {
    if (this.closed) return;
    this.positions.set(this.page, this.root.scrollTop);
    this.page = page;
    this.focusId = focusId;
    if (page === "metrics" && focusId) {
      const account = this.store.state.accounts.find(a => !a.deleted && a.id === focusId);
      if (account) {
        this.brandId = account.brandId;
        this.platform = account.platform;
        this.accountId = account.id;
      }
    }
    if (page === "publish" && focusId) {
      const pub = this.store.state.publications.find(p => p.id === focusId);
      if (pub) {
        this.brandId = pub.brandId;
        if (this.accountId !== pub.accountId) this.platform = this.accountId = "";
      }
    }
    if (page !== "overview" && !this.brandId) {
      this.brandId = this.store.state.accounts.find(a => !a.deleted && this.platform && a.platform === this.platform)?.brandId ||
        this.store.state.brands[0]?.id || "";
    }
    this.render();
    this.root.scrollTop = this.positions.get(page) || 0;
  }
  render() {
    if (this.closed || !this.root.isConnected) return;
    const root = this.root;
    const store = this.store;
    const state = store.state;
    if (!state.brands.some(b => b.id === this.brandId)) this.brandId = this.page === "overview" ? "" : state.brands[0]?.id || "";
    if (!state.accounts.some(a => !a.deleted && a.id === this.accountId && a.brandId === this.brandId)) this.accountId = "";
    const accounts = state.accounts.filter(a => !a.deleted && (!this.brandId || a.brandId === this.brandId));
    for (const dialog of this.dialogs) {
      if (dialog.accountId && !state.accounts.some(a => a.id === dialog.accountId && a.active && !a.deleted)) dialog.close();
    }
    if (this.binding !== store.path) {
      this.binding = store.path;
      for (const dialog of this.dialogs) dialog.close();
    }
    if (!accounts.some(a => a.platform === this.platform)) this.platform = "";
    if (!["accounts", "publish", "overview", "metrics"].includes(this.page)) this.platform = this.accountId = "";
    const ctx = makeContext(store, this);
    const y = root.scrollTop;
    root.replaceChildren();
    const wrap = el(root, "main", "hs-wrap");
    const top = el(wrap, "div", "hs-split hs-banner");
    const ident = el(top, "div", "hs-row");
    icon(ident, "radio");
    el(ident, "h2", "", "社媒运营");
    const tools = el(top, "div", "hs-row");
    const body = el(wrap, "div", "hs-stack");
    if (store.path) ctx.btn(tools, "资料目录", () => settingsDialog(ctx, this), "quiet");
    if (!store.path || (store.ready && !state.brands.length)) {
      platformLogins(ctx, body, this, true);
      const setup = el(body, "div", "hs-login-options");
      el(setup, "small", "hs-muted", "也可以先整理内容");
      ctx.btn(setup, store.path ? "新建品牌" : "选择运营目录", () => store.path ? brandDialog(ctx, this) : settingsDialog(ctx, this), "quiet");
      return;
    }
    if (store.issue || !store.loaded) {
      empty(body, store.issue || "正在读取运营资料…");
      ctx.btn(body, "重新读取", () => store.refresh());
      return;
    }
    if (store.conflicts.length) return renderConflicts(ctx, this, body);
    const options = state.brands.map(b => [b.id, b.name]);
    if (this.page === "overview") options.unshift(["", "全部品牌"]);
    const brand = ctx.select(tools, "品牌", this.brandId, options);
    brand.onchange = () => {
      this.brandId = brand.value;
      this.platform = this.accountId = "";
      this.render();
    };
    ctx.btn(tools, "新建品牌", () => brandDialog(ctx, this));
    if (ctx.brand) ctx.btn(tools, "编辑品牌", () => brandDialog(ctx, this, ctx.brand), "quiet");
    const pages = el(wrap, "nav", "hs-tabs");
    pages.setAttribute("aria-label", "社媒运营页面");
    wrap.appendChild(body);
    for (const [id, label, glyph] of PAGES) {
      const btn = ctx.btn(pages, "", () => this.go(id));
      if (id === this.page) btn.setAttribute("aria-current", "page");
      icon(btn, glyph);
      el(btn, "span", "", label);
    }
    if (accounts.length && ["overview", "publish", "metrics", "accounts"].includes(this.page)) {
      const group = el(body, "div", "hs-row");
      const platforms = [...new Set(accounts.map(a => a.platform))];
      const platform = ctx.select(group, "平台", this.platform, [["", "全部平台"], ...platforms.map(name => [name, name])]);
      platform.onchange = () => {
        this.platform = platform.value;
        this.accountId = "";
        this.render();
      };
      if (ctx.brand) {
        const account = ctx.select(group, "账号", this.accountId, [["", "全部账号"],
          ...ctx.accounts.filter(a => !a.deleted).map(a => [a.id, a.platform + " · " + a.name + (a.active ? "" : "（已停用）")])]);
        account.onchange = () => { this.accountId = account.value; this.render(); };
        const target = ctx.accounts.find(a => a.id === this.accountId);
        el(group, "span", "hs-muted", ctx.brand.name + " · " + (target?.goal || ctx.brand.goal));
      }
    }
    try {
      PAGES.find(p => p[0] === this.page)[3](ctx, body, this);
      if (this.seed && ctx.brand && this.page === "topics" && !this.dialogs.size) {
        const seed = this.seed;
        this.seed = null;
        if (state.brands.length === 1) topicDialog(ctx, seed);
        else {
          const d = ctx.dialog("选题归属", "选题与原始资料将关联到选定品牌。");
          const target = ctx.select(d.body, "接收品牌", this.brandId, state.brands.map(b => [b.id, b.name]));
          ctx.btn(d.footer, "取消", d.close);
          ctx.btn(d.footer, "继续", async () => {
            check(await ctx.isFresh(state), "品牌已变化，请重新选择。");
            d.close();
            this.navigate("topics", target.value);
            topicDialog(makeContext(this.store, this), seed);
          }, "primary");
        }
      }
    } catch (error) {
      empty(body, "页面载入失败，请核对资料或重新打开。");
      ctx.error(error);
    }
    this.focusId = "";
    root.scrollTop = y;
  }
}

module.exports = { SocialCenter, SocialView, PAGES, counts };
