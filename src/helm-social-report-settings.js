const { check } = require("./helm-social-model.js");
const { settings, configure, validOwner } = require("./helm-social-sync.js");
const { canReadSource, listSources } = require("./helm-social-vault-reports.js");
const inbox = require("./helm-social-inbox.js");

const LABELS = { file: "知识库文件", folder: "知识库文件夹", inbox: "本机专用目录" };
const CHANGED = "账号或报表设置已变化，请重新打开同步设置。";
const busy = new WeakMap();

// A draft belongs only to the dialog. Search narrows the menu, never selects
// a match implicitly and never becomes a filesystem path.
function editBinding(ctx, account, config, run) {
  const d = ctx.dialog(config.enabled ? "修改报表绑定" : "绑定报表", account.platform + " · " + account.name);
  const grid = ctx.el(d.body, "div", "hs-metric-pair");
  const kind = ctx.select(grid, "报表来源", config.enabled ? config.source.kind : "file", Object.entries(LABELS));
  const frequency = ctx.select(grid, "检查频率", config.automatic ? "auto" : "click",
    [["click", "点击同步时"], ["auto", "启动及每 15 分钟"]]);
  const picker = ctx.el(d.body, "div", "hs-stack");
  const help = ctx.el(d.body, "div", "hs-muted");
  const details = ctx.el(d.body, "details");
  const summary = ctx.el(details, "summary");
  const rules = ctx.el(details, "div", "hs-metric-pair");
  const mode = ctx.select(rules, "表中缺口径时使用", config.mode, [["total", "累计快照"], ["daily", "单日增量"]]);
  const trust = ctx.select(rules, "缺少账号标识时", config.trust ? "yes" : "ask", [
    ["ask", "等待我核对"], ["yes", "信任此来源，归入当前账号"]
  ]);
  const note = ctx.el(d.body, "div", "hs-note", "只在此来源专供当前账号时启用信任。明确标明其他账号的行仍会拦截。");
  let selected = "", paths = [], saving = false;
  d.onCancel = () => { if (!saving) d.close(); };
  const cancel = ctx.btn(d.footer, "取消", d.onCancel, "quiet");
  const save = ctx.btn(d.footer, "保存绑定", async () => {
    const source = { kind: kind.value, path: selected };
    check(source.kind === "inbox" || (selected && paths.includes(selected)), "请从知识库中选择一项来源。");
    const open = source.kind === "inbox" && (!config.enabled || config.source.kind !== "inbox");
    const next = { enabled: true, automatic: frequency.value === "auto", trust: trust.value === "yes", mode: mode.value, source };
    const controls = [cancel, ...d.body.querySelectorAll("input, select")];
    saving = true;
    for (const control of controls) control.disabled = true;
    try {
      await run(async () => {
        check(d.node.open, CHANGED);
        await configure(ctx, account, next);
        d.close();
        ctx.notice("已保存「" + account.name + "」的报表绑定。");
      }, true);
      if (open && !ctx.closed) await inbox.openInbox(ctx, account);
    } finally {
      saving = false;
      for (const control of controls) control.disabled = false;
    }
  }, "primary");

  function refresh() {
    const native = kind.value === "inbox";
    save.disabled = !native && !selected;
    save.textContent = native && (!config.enabled || config.source.kind !== "inbox") ? "启用并打开目录" : "保存绑定";
    note.hidden = trust.value !== "yes";
    summary.textContent = "导入规则 · " + (mode.value === "daily" ? "单日增量" : "累计快照") +
      (note.hidden ? " · 无账号标识时核对" : " · 信任此来源");
  }
  function choose(first) {
    const type = kind.value;
    const native = type === "inbox";
    picker.replaceChildren();
    picker.hidden = native;
    paths = native ? [] : listSources(ctx, type);
    selected = first && config.enabled && paths.includes(config.source.path) ? config.source.path : "";
    if (!first || (!native && !selected)) trust.value = "ask";
    help.textContent = (native ? "Mac 或 Windows 上为此账号创建独立目录。" :
      (type === "file" ? "只检查选定路径的文件。" : "只检查文件夹顶层的报表。") + "绑定仅在本机生效，原文件可能随知识库同步。") +
      "支持 CSV、TSV、XLSX 和 XLS。请在表格或文件名中注明统计日期。";
    if (!native) {
      const label = type === "file" ? "报表文件" : "报表文件夹";
      const search = ctx.input(picker, "搜索路径", "", { type: "search", placeholder: "输入文件或文件夹名称" });
      const area = ctx.el(picker, "div");
      const info = ctx.el(picker, "div", "hs-muted");
      function menu() {
        const query = search.value.trim().toLowerCase();
        const matches = paths.filter(path => path.toLowerCase().includes(query));
        const options = matches.slice(0, 100);
        if (selected && !options.includes(selected)) options.unshift(selected);
        area.replaceChildren();
        const field = ctx.select(area, label, selected, [["", "请选择" + label], ...options.map(path => [path, path])]);
        function describe() {
          info.textContent = selected || (!paths.length ? "暂无可选来源，请在知识库中准备好报表或专用文件夹后重新打开。" :
            !matches.length ? "未找到匹配的路径。" : matches.length > 100 ? "仅列出前 100 项，可输入更具体的名称。" : "");
          info.hidden = !info.textContent;
        }
        field.onchange = () => {
          selected = field.value;
          trust.value = "ask";
          describe();
          refresh();
        };
        describe();
      }
      search.oninput = () => {
        selected = "";
        trust.value = "ask";
        menu();
        refresh();
      };
      menu();
    }
    refresh();
  }
  kind.onchange = () => choose(false);
  mode.onchange = trust.onchange = refresh;
  choose(true);
}

function renderReportSettings(ctx, parent, account, { redraw, sync }) {
  const config = settings(ctx, account);
  const { enabled, source } = config;
  const native = source.kind === "inbox";
  const available = enabled && (native || canReadSource(ctx, account, source));
  const box = ctx.el(parent, "section", "hs-panel hs-stack");
  const header = ctx.el(box, "div", "hs-split");
  ctx.el(header, "strong", "", "本地报表");
  const state = !enabled ? "未绑定" : !available ? "需要重新选择" : config.automatic ? "每 15 分钟" : "手动同步";
  ctx.el(header, "span", "hs-badge" + (enabled && !available ? " is-warn" : ""), state);
  const message = !enabled ? "可绑定当前知识库里的一个文件或文件夹，按账号导入报表。" :
    !available ? "原来源已移动、删除或受保护，已停止读取。" :
    native ? LABELS.inbox : LABELS[source.kind] + " · " + source.path;
  ctx.el(box, "div", "hs-muted", message);
  if (enabled && config.checked) {
    ctx.el(box, "div", "hs-muted", "上次检查 " + new Date(config.checked).toLocaleString("zh-CN") +
      " · 新增 " + config.added + " 项 · 待核对 " + config.pending + " 份");
  }

  async function run(action, changed = false) {
    const active = busy.get(ctx.plugin) || new Set();
    const key = JSON.stringify([ctx.rootPath, account.brandId, account.id]);
    check(!active.has(key), "正在处理此账号的报表，请稍后重试。");
    active.add(key);
    busy.set(ctx.plugin, active);
    try {
      check(await ctx.isFresh() && box.isConnected && validOwner(ctx, account), CHANGED);
      const now = settings(ctx, account);
      check(now.revision === config.revision && now.enabled === enabled, CHANGED);
      await action();
      if (changed && !ctx.closed) {
        if (box.isConnected) redraw();
        ctx.refresh();
      }
    } finally {
      active.delete(key);
    }
  }

  const actions = ctx.el(box, "div", "hs-row");
  if (available && native) ctx.btn(actions, "打开目录", () => run(() => inbox.openInbox(ctx, account)));
  ctx.btn(actions, enabled ? "修改绑定" : "绑定报表", () => editBinding(ctx, account, config, run));
  if (enabled) {
    ctx.btn(actions, "解除绑定", async () => {
      if (!await ctx.confirm("解除报表绑定？", "将停止检查「" + account.name + "」的报表。保留原文件和已导入的指标。", "解除绑定")) return;
      await run(() => configure(ctx, account, { enabled: false }), true);
    }, "quiet");
    if (available) ctx.btn(actions, "同步报表", () => run(sync), "primary");
  }
}

module.exports = { renderReportSettings };
