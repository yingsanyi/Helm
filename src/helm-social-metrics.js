const {
  METRICS, FIELD_LABELS, MAX_IMPORT_BYTES, metricName, columnName, parseDay, parseMode, parseValue,
  readReport, parseReportRows, planFacts, applyFacts, factKey, csvTemplate, importBatches, planUndo, undoImport
} = require("./helm-social-import.js");

const MODES = [["total", "累计快照"], ["daily", "单日增量"]];
const SOURCES = { page: "后台页面", manual: "手动补录", import: "报表导入", official: "官方同步" };
const prefix = (metric) => metric === "完播率" ? "百分数" : "非负整数";
const format = (metric, value) => !Number.isFinite(value) ? "—" :
  value.toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + (metric === "完播率" ? "%" : "");
const pubTitle = (pub) => pub.title || pub.externalId || pub.id;

// A total is a snapshot. Sum daily increments only once per day, and never add ratios.
function summarizeMetrics(state, publications, { from = "", to = "", mode = "total" } = {}) {
  const results = new Map(), points = new Map();
  for (const p of publications) {
    if (p.status === "published") results.set(p.id, {
      publicationId: p.id, accountId: p.accountId, brandId: p.brandId, mode, values: {}, days: {}
    });
  }
  for (const m of state.metrics) {
    const result = results.get(m.publicationId);
    if (!result || m.brandId !== result.brandId || m.accountId !== result.accountId || m.mode !== mode ||
        (from && m.day < from) || (to && m.day > to) || !METRICS.includes(m.metric) || !Number.isFinite(m.value)) continue;
    const key = factKey(m);
    if (!points.has(key)) points.set(key, m);
    // Simultaneous edits on two machines can leave conflicting copies. Do not select one by file order.
    else if (points.get(key)?.value !== m.value) points.set(key, null);
  }
  const rateCounts = new Map();
  for (const m of points.values()) {
    if (!m) continue;
    const { days, values } = results.get(m.publicationId);
    const key = m.metric, newer = !days[key] || m.day > days[key];
    if (mode === "daily") {
      values[key] = (values[key] ?? 0) + m.value;
      if (key === "完播率") rateCounts.set(m.publicationId, (rateCounts.get(m.publicationId) || 0) + 1);
    } else if (newer) values[key] = m.value;
    if (newer) days[key] = m.day;
  }
  for (const [id, count] of rateCounts) results.get(id).values["完播率"] /= count;
  return [...results.values()];
}

function aggregate(rows, metric) {
  const values = rows.map((r) => r.values[metric]).filter(Number.isFinite);
  if (!values.length) return { n: 0, value: null };
  const sum = values.reduce((a, v) => a + v, 0);
  return { n: values.length, value: metric === "完播率" ? sum / values.length : sum };
}

function table(ctx, host, labels) {
  const t = ctx.el(ctx.el(host, "div", "hs-table-wrap"), "table", "hs-table");
  const tr = ctx.el(ctx.el(t, "thead"), "tr");
  for (const label of labels) ctx.el(tr, "th", "", label).scope = "col";
  return ctx.el(t, "tbody");
}

function paged(ctx, parent, items, render, limit = 10) {
  const body = ctx.el(parent, "div", "hs-stack");
  let at = 0;
  function draw() {
    body.replaceChildren();
    render(body, items.slice(at, at + limit));
    if (items.length <= limit) return;
    const line = ctx.el(body, "div", "hs-row");
    ctx.btn(line, "上一页", () => { at -= limit; draw(); }, "quiet").disabled = at === 0;
    ctx.el(line, "span", "hs-muted", (at + 1) + "–" + Math.min(at + limit, items.length) + " / " + items.length);
    ctx.btn(line, "下一页", () => { at += limit; draw(); }, "quiet").disabled = at + limit >= items.length;
  }
  draw();
}

function scopedData(ctx) {
  const accounts = new Map(ctx.accounts.filter((a) => a.brandId === ctx.brandId &&
    (!ctx.accountId || a.id === ctx.accountId)).map((a) => [a.id, a]));
  const publications = ctx.publications.filter((p) => p.brandId === ctx.brandId &&
    p.status === "published" && accounts.get(p.accountId)?.platform === p.platform);
  const byId = new Map(publications.map((p) => [p.id, p]));
  const label = (p) => p.platform + " · " + accounts.get(p.accountId).name + " · " + pubTitle(p);
  return { state: ctx.state, accounts, publications, byId, label };
}

function previewFacts(ctx, dialog, input, scope, rows, issues, source) {
  const { body, footer, close } = dialog;
  const plan = rows.length ? planFacts(scope.state, rows) : { entries: [], conflicts: [], newCount: 0, duplicates: 0 };
  const selected = new Map();
  input.hidden = true;
  const host = ctx.el(body, "div", "hs-stack");
  const total = ctx.el(host, "div", "hs-note");
  const actions = ctx.el(footer, "div", "hs-row");
  const previous = Array.from(footer.children).filter((el) => el !== actions);
  for (const el of previous) el.hidden = true;
  ctx.btn(actions, "返回调整", () => {
    input.hidden = false;
    host.remove();
    actions.remove();
    for (const el of previous) el.hidden = false;
  });
  const save = ctx.btn(actions, "确认写入", async () => {
    let count;
    await ctx.write((state) => {
      count = applyFacts(state, plan, selected, source, (prefix) => ctx.id(prefix), new Date().toISOString());
    }, scope.state);
    close();
    ctx.notice("已保存 " + count + " 项指标。");
  }, "primary");
  function refresh() {
    const count = plan.newCount + selected.size;
    total.textContent = "新增 " + plan.newCount + " 项 · 重复 " + plan.duplicates + " 项 · 冲突 " +
      plan.conflicts.length + " 项 · 未匹配或无效 " + issues.length + " 行";
    save.disabled = !count;
    save.textContent = "确认写入 " + count + " 项";
  }
  refresh();
  if (issues.length) {
    ctx.el(host, "strong", "", "以下行将跳过，请检查报表");
    paged(ctx, host, issues, (target, list) => {
      for (const item of list) ctx.el(target, "div", "hs-muted", "第 " + item.row + " 行 · " + item.message);
    }, 5);
  }
  if (plan.conflicts.length) {
    ctx.el(host, "strong", "", "数值不一致，默认跳过冲突项");
    paged(ctx, host, plan.conflicts, (target, list) => {
      for (const { key, prev, choices } of list) {
        const m = choices[0], pub = scope.byId.get(m.publicationId);
        const keep = prev ? "保留原值 " + format(m.metric, prev.value) + " · " + (SOURCES[prev.source] || "已记录") : "跳过此项";
        const options = [["", keep], ...choices.map((c, i) =>
          [String(i), "采用 " + format(c.metric, c.value) + (c.row ? " · 第 " + c.row + " 行" : "")])];
        const field = ctx.select(target, scope.label(pub) + " · " + m.day + " " +
          (m.mode === "total" ? "累计 " : "单日 ") + m.metric, String(selected.get(key) ?? ""), options);
        field.onchange = () => {
          if (field.value === "") selected.delete(key);
          else selected.set(key, Number(field.value));
          refresh();
        };
      }
    }, 5);
  }
  const fresh = plan.entries.filter((g) => !g.prev && g.choices.length === 1);
  if (fresh.length) {
    ctx.el(host, "strong", "", "确认新增指标");
    paged(ctx, host, fresh, (target, list) => {
      const tb = table(ctx, target, ["账号与作品", "日期", "口径", "指标", "数值"]);
      for (const entry of list) {
        const m = entry.choices[0], p = scope.byId.get(m.publicationId);
        const tr = ctx.el(tb, "tr");
        for (const value of [scope.label(p), m.day, m.mode === "total" ? "累计" : "单日", m.metric, format(m.metric, m.value)]) {
          ctx.el(tr, "td", "", value);
        }
      }
    });
  } else if (!plan.conflicts.length) {
    ctx.el(host, "p", "hs-empty", plan.duplicates ? "其余指标都已录入，无需重复保存。" : "本次没有可写入的记录。");
  }
}

function manualDialog(ctx, scope, pubId, mode, date) {
  const dialog = ctx.dialog("补录作品数据", "空白表示没有数据，填 0 表示已核实为零。已记录的值会先请你确认。");
  const input = ctx.el(dialog.body, "div", "hs-stack hs-metric-input");
  const pub = ctx.select(input, "已发布作品", pubId || "", [["", "请选择作品"], ...scope.publications.map((p) =>
    [p.id, scope.label(p) + " · " + (p.externalId || p.id.slice(-8))])]);
  const fields = ctx.el(input, "div", "hs-metric-pair");
  const when = ctx.input(fields, "统计日期", date, { type: "date", required: true });
  const kind = ctx.select(fields, "统计口径", mode, MODES);
  const values = ctx.el(input, "div", "hs-metric-pair");
  const controls = METRICS.map((metric) => {
    const field = ctx.input(values, metric, "", { placeholder: prefix(metric), maxLength: 30 });
    field.inputMode = metric === "完播率" ? "decimal" : "numeric";
    return [metric, field];
  });
  ctx.btn(dialog.footer, "核对数据", () => {
    const p = scope.byId.get(pub.value);
    if (!p) throw new Error("请选择已发布的作品。");
    const day = parseDay(when.value);
    const rows = [];
    for (const [metric, field] of controls) {
      const value = parseValue(metric, field.value);
      if (value !== null) rows.push({ publicationId: p.id, accountId: p.accountId, brandId: p.brandId, metric, day, mode: kind.value, value });
    }
    if (!rows.length) throw new Error("请至少填写一项指标。");
    previewFacts(ctx, dialog, input, scope, rows, [], "manual");
  }, "primary");
}

function reportDialog(ctx, scope, mode, date) {
  const dialog = ctx.dialog("导入作品报表", "一次导入一张工作表。仅匹配当前筛选范围内已发布的作品，原表格不写入知识库。");
  const input = ctx.el(dialog.body, "div", "hs-stack hs-metric-input");
  const file = ctx.el(input, "input");
  file.type = "file";
  file.accept = ".csv,.tsv,.xlsx,.xls";
  file.setAttribute("aria-label", "选择报表文件");
  ctx.el(input, "p", "hs-muted", "支持 Excel、CSV、TSV，最大 25 MB。需有作品 ID、作品链接或发布记录编号，以及至少一个指标列。");
  const section = ctx.el(input, "div", "hs-stack");
  let getRows;
  const preview = ctx.btn(dialog.footer, "预览导入", () => {
    if (!getRows) return;
    const { rows, issues } = getRows();
    previewFacts(ctx, dialog, input, scope, rows, issues, "import");
  }, "primary");
  preview.disabled = true;
  file.onchange = async () => {
    const source = file.files?.[0];
    section.replaceChildren();
    preview.disabled = true;
    getRows = null;
    if (!source) return;
    try {
      if (source.size > MAX_IMPORT_BYTES) throw new Error("请选择不超过 25 MB 的文件。");
      const bytes = new Uint8Array(await source.arrayBuffer());
      if (source !== file.files?.[0]) return;
      const sheets = readReport(source.name, bytes);
      const pair = ctx.el(section, "div", "hs-metric-pair");
      const sheet = ctx.select(pair, "工作表", "0", sheets.map((s, i) => [String(i), s.name + "（" + s.rows.length + " 行）"]));
      const header = ctx.input(pair, "表头行（从 1 开始）", "1", { type: "number", min: 1, step: 1 });
      const when = ctx.input(pair, "缺省统计日期", date, { type: "date" });
      const kind = ctx.select(pair, "缺省口径", mode, MODES);
      const area = ctx.el(section, "div", "hs-stack");
      function configure() {
        getRows = null;
        preview.disabled = true;
        area.replaceChildren();
        const selected = sheets[Number(sheet.value)];
        const index = selected.rowNumbers ? selected.rowNumbers.indexOf(Number(header.value)) : Number(header.value) - 1;
        const headers = selected.rows[index];
        if (!headers?.length || index + 1 >= selected.rows.length) {
          ctx.el(area, "p", "hs-empty", "该表头行无可用数据，请调整行号或工作表。");
          return;
        }
        ctx.el(area, "strong", "", "核对各列含义");
        ctx.el(area, "span", "hs-muted", "报表中的日期和口径优先。完播率按 0 至 100 填写。仅标题相同的作品不会自动合并。");
        const grid = ctx.el(area, "div", "hs-metric-pair");
        const options = [["", "忽略"], ...Object.entries(FIELD_LABELS), ...METRICS.map((k) => [k, k])];
        const map = headers.map((name, i) => ctx.select(grid, (name || "第 " + (i + 1) + " 列").slice(0, 80), columnName(name), options));
        getRows = () => parseReportRows(scope.state, scope.publications, selected,
          { headerIndex: index, day: when.value, mode: kind.value, columns: map.map((field) => field.value) });
        preview.disabled = false;
      }
      sheet.onchange = () => {
        header.value = String(sheets[Number(sheet.value)].rowNumbers?.[0] || 1);
        configure();
      };
      header.oninput = configure;
      sheet.onchange();
    } catch (error) {
      ctx.error(error);
    }
  };
}

function downloadTemplate(host, account = false) {
  const content = account ? require("./helm-social-sync-data.js").accountCsvTemplate() : csvTemplate();
  const doc = host.ownerDocument;
  const link = doc.createElement("a");
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  link.href = url;
  link.download = account ? "Helm-账号运营数据模板.csv" : "Helm-作品运营数据模板.csv";
  link.hidden = true;
  doc.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function batchDialog(ctx, state, batches) {
  const brandId = ctx.brandId;
  const dialog = ctx.dialog("导入批次", "按当前品牌整批撤销，只撤销指标，保留登记的历史作品与后续手动修正。");
  const accounts = new Map(state.accounts.filter((a) => a.brandId === brandId).map((a) => [a.id, a]));
  const publications = new Map(state.publications.filter((p) => p.brandId === brandId).map((p) => [p.id, p]));
  const batch = ctx.select(dialog.body, "可撤销批次", batches[0].id, batches.map((b) =>
    [b.id, new Date(b.at).toLocaleString("zh-CN", { hour12: false }) + " · " + b.id.slice(-8) + " · " + b.size + " 项"]));
  const preview = ctx.el(dialog.body, "div", "hs-stack");
  const draw = () => {
    preview.replaceChildren();
    const changes = planUndo(state, brandId, batch.value);
    const count = (action) => changes.filter((item) => item.action === action).length;
    const summary = "移除新增值 " + count("remove") + " 项 · 恢复原值 " + count("restore") + " 项 · 保留后续导入值 " + count("keep") + " 项";
    ctx.el(preview, "div", "hs-note", summary);
    paged(ctx, preview, changes, (target, list) => {
      const body = table(ctx, target, ["作品与账号", "日期与口径", "指标", "当前值", "撤销后"]);
      for (const { current: m, restored, action } of list) {
        const tr = ctx.el(body, "tr");
        const title = ctx.el(tr, "td", "", m.publicationId ? pubTitle(publications.get(m.publicationId) || { id: m.publicationId }) : "账号指标");
        const account = accounts.get(m.accountId);
        ctx.el(title, "div", "hs-muted", account ? account.platform + " · " + account.name : m.accountId);
        ctx.el(tr, "td", "", m.day + (m.mode === "total" ? " 累计" : " 单日"));
        ctx.el(tr, "td", "", m.metric);
        ctx.el(tr, "td", "", format(m.metric, m.value));
        ctx.el(tr, "td", "", action === "remove" ? "移除" : action === "keep" ? "保留当前值" :
          format(m.metric, restored.value) + " · " + SOURCES[restored.source]);
      }
    });
  };
  batch.onchange = draw;
  draw();
  ctx.btn(dialog.footer, "取消", dialog.close);
  ctx.btn(dialog.footer, "撤销此批次", async () => {
    const id = batch.value;
    const ok = await ctx.confirm("确认撤销这批导入？",
      "将按预览更新「" + ctx.brand.name + "」的批次 " + id.slice(-8) + "。如需重新导入，请保留原报表。", "确认撤销");
    if (!ok) return;
    await ctx.write((next) => undoImport(next, brandId, id), state);
    dialog.close();
    ctx.notice("已撤销所选批次，后续修正已保留。");
  }, "danger");
}

function renderRanking(ctx, parent, title, data, metric) {
  const panel = ctx.el(parent, "section", "hs-panel hs-stack");
  ctx.el(panel, "strong", "", title);
  const rows = data.filter((d) => d.value !== null).sort((a, b) => b.value - a.value).slice(0, 5);
  if (!rows.length) return ctx.el(panel, "div", "hs-muted", "暂无 " + metric + " 数据");
  const max = rows[0].value;
  for (const item of rows) {
    const line = ctx.el(panel, "div", "hs-metric-bar");
    const name = ctx.el(line, "span", "", item.name);
    name.title = item.name;
    const track = ctx.el(line, "div", "hs-metric-track");
    const bar = ctx.el(track, "div");
    bar.style.width = (max ? item.value / max * 100 : 0) + "%";
    ctx.el(line, "b", "", format(metric, item.value));
  }
}

function renderMetrics(ctx, root) {
  const scope = scopedData(ctx);
  const { accounts, publications, byId } = scope;
  const host = ctx.el(root, "div", "hs-stack hs-metrics");
  require("./helm-social-sync-ui.js").renderSync(ctx, host);
  require("./helm-social-trends.js").renderTrends(ctx, host);
  const top = ctx.el(host, "div", "hs-split");
  ctx.el(top, "h3", "hs-title", "作品表现");
  const actions = ctx.el(top, "div", "hs-row");
  ctx.btn(actions, "运营复盘", () => ctx.go("ai"), "quiet");
  ctx.btn(actions, "下载 CSV 模板", () => downloadTemplate(host), "quiet");
  const batches = importBatches(scope.state, ctx.brandId);
  if (batches.length) ctx.btn(actions, "导入批次", () => batchDialog(ctx, scope.state, batches), "quiet");
  if (!publications.length) {
    const empty = ctx.el(host, "div", "hs-panel hs-stack");
    ctx.el(empty, "strong", "", "暂无已发布作品");
    ctx.el(empty, "p", "hs-muted", "账号数据可单独查看。导入历史作品时请提供作品标题和作品 ID 或链接，也可以在发布中心确认作品已经公开。");
    ctx.btn(empty, "前往发布中心", () => ctx.go("publish"));
    return;
  }
  const filters = ctx.el(host, "div", "hs-metric-filters");
  const defaultGoal = metricName(accounts.get(ctx.accountId)?.goal || ctx.brand?.goal);
  const available = scope.state.metrics.filter(m => byId.has(m.publicationId) &&
    m.accountId === byId.get(m.publicationId).accountId && m.brandId === ctx.brandId && METRICS.includes(m.metric));
  const preferred = available.find(m => m.metric === defaultGoal) || available.find(m => m.metric === "播放量") || available[0];
  const initial = preferred?.metric || defaultGoal || "播放量";
  const initialMode = available.some(m => m.metric === initial && m.mode === "total") ? "total" : preferred?.mode || "total";
  const mode = ctx.select(filters, "统计口径", initialMode, MODES);
  const metricField = ctx.select(filters, "对比指标", initial, METRICS.map((m) => [m, m]));
  const from = ctx.input(filters, "起始日期", "", { type: "date" });
  const to = ctx.input(filters, "截止日期", "", { type: "date" });
  const writable = publications.filter(p => !accounts.get(p.accountId).deleted);
  const editable = { ...scope, publications: writable, byId: new Map(writable.map(p => [p.id, p])) };
  if (writable.length) {
    ctx.btn(actions, "手动匹配作品列", () => reportDialog(ctx, editable, mode.value, to.value || ctx.today()));
    ctx.btn(actions, "补录作品数据", () => manualDialog(ctx, editable, ctx.focusId, mode.value, to.value || ctx.today()), "primary");
  }
  const content = ctx.el(host, "div", "hs-stack");
  function draw() {
    content.replaceChildren();
    if (from.value && to.value && from.value > to.value) return ctx.el(content, "p", "hs-empty", "起始日期不能晚于截止日期。");
    const opts = { from: from.value, to: to.value, mode: mode.value };
    const rows = summarizeMetrics(ctx.state, publications, opts);
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.accountId)) groups.set(row.accountId, []);
      groups.get(row.accountId).push(row);
    }
    const metric = metricField.value;
    ctx.el(content, "div", "hs-muted", mode.value === "daily"
      ? "单日增量按所选日期相加，完播率取各作品有记录日期的均值。空白不计为零。"
      : "每条作品按指标取所选期间内的最新累计值。完播率为各作品均值。空白不计为零。");
    const tiles = ctx.el(content, "div", "hs-metric-tiles");
    const populated = METRICS.filter(k => rows.some(r => Number.isFinite(r.values[k])));
    const keyMetrics = [...new Set([metric, ...populated, "播放量", "收藏量", "新增关注", "有效咨询"])].slice(0, 4);
    for (const k of keyMetrics) {
      const { n, value } = aggregate(rows, k);
      const tile = ctx.el(tiles, "div", "hs-panel hs-metric-tile");
      ctx.el(tile, "span", "hs-muted", k);
      ctx.el(tile, "b", "", format(k, value));
      ctx.el(tile, "span", "hs-muted", n + " / " + rows.length + " 条作品有记录");
    }
    const rankings = ctx.el(content, "div", "hs-grid");
    const scores = [...groups].map(([id, pool]) => {
      const account = accounts.get(id);
      return { name: account.platform + " · " + account.name, ...aggregate(pool, metric) };
    });
    if (scores.length > 1) renderRanking(ctx, rankings, "账号对比 · " + metric, scores, metric);
    renderRanking(ctx, rankings, "作品前五 · " + metric,
      rows.map((r) => ({ name: pubTitle(byId.get(r.publicationId)), value: r.values[metric] ?? null })), metric);
    const list = ctx.el(content, "section", "hs-panel hs-stack");
    ctx.el(list, "strong", "", "发布记录 · " + rows.length);
    rows.sort((a, b) => (b.values[metric] ?? -1) - (a.values[metric] ?? -1));
    paged(ctx, list, rows, (parent, items) => {
      const tb = table(ctx, parent, ["作品 / 账号", metric, "目标指标", "操作"]);
      for (const row of items) {
        const pub = byId.get(row.publicationId);
        const account = accounts.get(row.accountId);
        const goal = account.goal || ctx.brand?.goal;
        const tr = ctx.el(tb, "tr"), title = ctx.el(tr, "td");
        ctx.el(title, "strong", "", pubTitle(pub));
        ctx.el(title, "div", "hs-muted", pub.platform + " · " + account.name);
        const value = ctx.el(tr, "td", "", format(metric, row.values[metric]));
        if (row.days[metric]) ctx.el(value, "div", "hs-muted", "截至 " + row.days[metric]);
        const objective = ctx.el(tr, "td", "", goal ? goal : "—");
        if (metricName(goal)) ctx.el(objective, "div", "hs-muted", format(metricName(goal), row.values[metricName(goal)]));
        const buttons = ctx.el(ctx.el(tr, "td"), "div", "hs-row");
        if (!account.deleted) ctx.btn(buttons, "补录", () => manualDialog(ctx, editable, pub.id, mode.value, to.value || ctx.today()), "quiet");
        ctx.btn(buttons, "明细", () => historyDialog(ctx, scope, pub), "quiet");
      }
    });
  }
  for (const field of [metricField, mode, from, to]) field.onchange = draw;
  draw();
}

function historyDialog(ctx, scope, pub) {
  const dialog = ctx.dialog("作品数据明细", scope.label(pub));
  ctx.el(dialog.body, "div", "hs-note", "发布记录编号 " + pub.id + (pub.externalId ? " · 作品 ID " + pub.externalId : ""));
  const facts = ctx.state.metrics.filter((m) => m.brandId === pub.brandId && m.publicationId === pub.id &&
    m.accountId === pub.accountId).sort((a, b) => b.day.localeCompare(a.day));
  if (facts.length) paged(ctx, dialog.body, facts, (parent, entries) => {
    const body = table(ctx, parent, ["日期", "口径", "指标", "数值", "来源 / 批次"]);
    for (const m of entries) {
      const line = ctx.el(body, "tr");
      for (const value of [m.day, m.mode === "total" ? "累计" : "单日", m.metric, format(m.metric, m.value)]) {
        ctx.el(line, "td", "", value);
      }
      const source = ctx.el(line, "td", "", SOURCES[m.source] || "其他");
      if (m.batchId) ctx.el(source, "div", "hs-muted", m.batchId.slice(-8)).title = m.batchId;
    }
  });
  else ctx.el(dialog.body, "p", "hs-empty", "还没有记录，可从发布记录中补录。");
  ctx.btn(dialog.footer, "查看发布记录", () => { dialog.close(); ctx.go("publish", pub.id); });
}

module.exports = { METRICS, metricName, summarizeMetrics, renderMetrics, downloadTemplate, paged, table, format };
