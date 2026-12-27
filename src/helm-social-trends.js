const { METRICS, metricName } = require("./helm-social-import.js");
const { ACCOUNT_METRICS } = require("./helm-social-sync-data.js");

const FOLLOWERS = "粉丝数";
const NET = "净增粉丝";
const RATE = "完播率";
const DAY = 86400000;

function validDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day)) return false;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

// Work in calendar days. A local time zone change must not join non-adjacent
// snapshots or create an extra point on a daylight-saving boundary.
function shift(day, n) {
  return new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
}

function validFact(row, byWork) {
  if (!validDay(row.day) || !["daily", "total"].includes(row.mode) ||
      !(byWork ? METRICS : ACCOUNT_METRICS).includes(row.metric)) return false;
  if (row.metric === RATE) return Number.isFinite(row.value) && row.value >= 0 && row.value <= 100;
  if (!Number.isSafeInteger(row.value)) return false;
  if (row.metric === NET) return row.mode === "daily";
  return row.value >= 0 && (row.metric !== FOLLOWERS || row.mode === "total");
}

// A point belongs to one entity, metric, day and measurement mode. Copies
// from different sources collapse, but disagreements stay unresolved (null).
function indexFacts(state, entities, byWork) {
  const facts = new Map();
  for (const row of (byWork ? state.metrics : state.accountMetrics) || []) {
    if (!row || (!byWork && row.publicationId)) continue;
    const id = byWork ? row.publicationId : row.accountId;
    const owner = entities.get(id);
    if (!owner || owner.brandId !== row.brandId || (byWork && owner.accountId !== row.accountId) ||
        !validFact(row, byWork)) continue;
    if (!facts.has(id)) facts.set(id, new Map());
    const metrics = facts.get(id);
    if (!metrics.has(row.metric)) metrics.set(row.metric, { daily: new Map(), total: new Map() });
    const points = metrics.get(row.metric)[row.mode];
    const old = points.get(row.day);
    points.set(row.day, old === undefined || old === row.value ? row.value : null);
  }
  return facts;
}

function accountSummary(state, account, { from = "", to = "" } = {}) {
  const total = {}, daily = {}, days = {};
  const result = { total, daily, days, followerChange: null };
  if (!account?.id || !account.brandId || (from && !validDay(from)) || (to && !validDay(to)) ||
      (from && to && from > to)) return result;
  const metrics = indexFacts(state, new Map([[account.id, account]]), false).get(account.id);
  if (!metrics) return result;
  for (const [name, series] of metrics) {
    let lastTotal = "";
    for (const mode of ["total", "daily"]) {
      for (const [day, value] of series[mode]) {
        if (value == null || (from && day < from) || (to && day > to)) continue;
        if (!days[name] || day > days[name]) days[name] = day;
        if (mode === "daily") daily[name] = (daily[name] ?? 0) + value;
        else if (day > lastTotal) {
          lastTotal = day;
          total[name] = value;
        }
      }
    }
  }

  // Compare the end of the preceding day with the last day of the period.
  // This is a cross-check on reported net growth, never an additional gain.
  const snapshots = metrics.get(FOLLOWERS)?.total;
  if (snapshots?.size >= 2) {
    const sorted = [...snapshots.keys()].sort();
    const start = from ? shift(from, -1) : sorted[0];
    const end = to || sorted[sorted.length - 1];
    const interval = sorted.filter((day) => day >= start && day <= end && snapshots.get(day) != null);
    if (end > start && interval.length === (Date.parse(end) - Date.parse(start)) / DAY + 1) {
      result.followerChange = snapshots.get(end) - snapshots.get(start);
    }
  }
  return result;
}

function availableTargets(ctx, byWork) {
  const accounts = new Map(ctx.accounts.filter((a) => a.brandId === ctx.brandId &&
    (!ctx.accountId || a.id === ctx.accountId) && (!ctx.platform || a.platform === ctx.platform)).map((a) => [a.id, a]));
  if (!byWork) return accounts;
  const pubs = ctx.publications || ctx.state.publications || [];
  return new Map(pubs.filter((p) => p.brandId === ctx.brandId && p.status === "published" &&
    accounts.has(p.accountId) && accounts.get(p.accountId).platform === p.platform).map((p) => [p.id, p]));
}

// A derived daily change is always calculated within a single account/work
// before aggregation. Never subtract sums with different sets of contributors.
function changeFor(metrics, name, day) {
  const raw = metrics.get(name)?.daily;
  if (raw?.has(day)) return { value: raw.get(day), derived: false };
  if (name === RATE) return null;
  const snapshots = metrics.get(name === NET ? FOLLOWERS : name)?.total;
  const value = snapshots?.get(day);
  const previous = snapshots?.get(shift(day, -1));
  return value != null && previous != null ? { value: value - previous, derived: true } : null;
}

function seriesFor(facts, name, mode, first, last) {
  if (!validDay(first) || !validDay(last) || first > last) return [];
  const result = [];
  for (let day = first; day <= last; day = shift(day, 1)) {
    let sum = 0, count = 0, derived = 0, conflicts = 0;
    for (const metrics of facts.values()) {
      const point = mode === "daily" ? changeFor(metrics, name, day) : { value: metrics.get(name)?.total.get(day) };
      if (point?.value === null) conflicts++;
      if (point?.value == null) continue;
      sum += point.value;
      count++;
      if (point.derived) derived++;
    }
    const value = count ? (name === RATE ? Number((sum / count).toFixed(2)) : sum) : null;
    result.push({ day, value, count, derived, conflicts });
    if (day === last) break;
  }
  return result;
}

function measures(facts, byWork, goal) {
  const latest = new Map();
  const record = (key, day) => {
    if (!latest.has(key) || day > latest.get(key)) latest.set(key, day);
  };
  for (const metrics of facts.values()) {
    for (const [name, columns] of metrics) {
      for (const day of columns.daily.keys()) record(name + ":daily", day);
      for (const day of columns.total.keys()) {
        record(name + ":total", day);
        if (name !== RATE && columns.total.get(day) != null && columns.total.get(shift(day, -1)) != null) {
          record((name === FOLLOWERS ? NET : name) + ":daily", day);
        }
      }
    }
  }
  const options = [];
  const order = byWork ? [metricName(goal), ...METRICS] : [NET, FOLLOWERS, metricName(goal), ...ACCOUNT_METRICS];
  for (const name of new Set(order)) {
    for (const mode of ["daily", "total"]) {
      const key = name + ":" + mode;
      if (!latest.has(key)) continue;
      const label = mode === "total" ? "累计快照" : name === RATE ? "当日均值" : "每日增减";
      options.push([key, [NET, FOLLOWERS].includes(name) ? name : name + " · " + label]);
    }
  }
  return { latest, options };
}

function format(value, rate, signed = false) {
  if (value == null) return "—";
  return (signed && value > 0 ? "+" : "") + value.toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + (rate ? "%" : "");
}

function describe(point, expected, unit) {
  const parts = [];
  if (point.count) parts.push(point.count + " / " + expected + " " + unit);
  if (point.derived) parts.push(point.derived + " 项由连续快照计算");
  if (point.conflicts) parts.push(point.conflicts + " 项冲突未计入");
  if (!parts.length) parts.push("暂无记录");
  return parts.join(" · ");
}

function detailTable(ctx, host, rows, label, show, note) {
  const { el } = ctx;
  const details = el(host, "details", "hs-log");
  el(details, "summary", "", "逐日明细");
  const wrap = el(details, "div", "hs-table-wrap hs-trend-table");
  const table = el(wrap, "table", "hs-table");
  table.setAttribute?.("aria-label", label + "逐日明细");
  const header = el(el(table, "thead"), "tr");
  for (const text of ["日期", label, "数据说明"]) el(header, "th", "", text).scope = "col";
  const body = el(table, "tbody");
  for (const point of rows.slice().reverse()) {
    const line = el(body, "tr");
    el(line, "th", "", point.day).scope = "row";
    el(line, "td", "", show(point.value));
    el(line, "td", "hs-muted", note(point));
  }
}

function chart(ctx, host, rows, label, name, mode, expected, byWork) {
  const { el } = ctx;
  const rate = name === RATE;
  const show = (value) => format(value, rate, mode === "daily" && !rate);
  const note = (p) => describe(p, expected, byWork ? "条作品" : "个账号");
  const valid = rows.filter((p) => p.value != null);
  if (!valid.length) {
    el(host, "div", "hs-empty", rows.some((p) => p.conflicts) ?
      "所选日期有冲突记录，暂不计入。请先核对数据。" : "这段时间暂无可用数据，试试其他指标或日期。");
    return;
  }
  const values = valid.map((p) => p.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values) || (min === 0 ? 1 : 0);
  const baseline = max / (max - min) * 100;
  const selected = valid[valid.length - 1];
  const status = el(host, "div", "hs-trend-readout");
  const date = el(status, "time");
  const amount = el(status, "strong");
  const source = el(status, "span", "hs-muted");
  el(status, "span", "hs-badge", valid.length + " / " + rows.length + " 天有记录");
  const chart = el(host, "div", "hs-trend-chart");
  const scale = el(chart, "div", "hs-trend-scale");
  scale.setAttribute?.("aria-hidden", "true");
  el(scale, "span", "", format(max, rate));
  if (baseline > 12 && baseline < 88) el(scale, "span", "", "0").style.top = baseline + "%";
  el(scale, "span", "", format(min, rate));
  const plot = el(chart, "div", "hs-trend-plot");
  plot.setAttribute?.("role", "group");
  plot.setAttribute?.("aria-label", label + "。左右方向键逐日查看，首尾键跳到第一天和最后一天。");
  el(plot, "div", "hs-trend-zero").style.top = baseline + "%";
  const slots = [];
  let active = -1;
  function select(index, focus = false) {
    if (active !== index) {
      if (active >= 0) {
        slots[active].tabIndex = -1;
        slots[active].setAttribute?.("aria-pressed", "false");
      }
      active = index;
      const p = rows[index];
      date.textContent = date.dateTime = p.day;
      amount.textContent = show(p.value);
      source.textContent = note(p);
      slots[index].tabIndex = 0;
      slots[index].setAttribute?.("aria-pressed", "true");
    }
    if (focus) slots[index].focus();
  }
  rows.forEach((p, i) => {
    const node = el(plot, "button", "hs-trend-day");
    slots.push(node);
    node.type = "button";
    node.tabIndex = -1;
    node.title = [p.day, label, show(p.value), note(p)].join(" · ");
    node.setAttribute?.("aria-label", node.title);
    const marker = p.value == null ? "missing" : p.value < 0 ? "down" : p.value === 0 ? "flat" : "up";
    const bar = el(node, "span", "hs-trend-bar is-" + marker);
    const percent = p.value == null ? 0 : p.value / (max - min) * 100;
    bar.style.top = Math.min(baseline, baseline - percent) + "%";
    if (percent !== 0) bar.style.height = Math.abs(percent) + "%";
    node.onfocus = node.onclick = () => select(i);
    node.onpointerenter = () => {
      if (!plot.contains?.(plot.ownerDocument?.activeElement)) select(i);
    };
    node.onkeydown = (e) => {
      const target = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: rows.length - 1 }[e.key];
      if (!Number.isInteger(target)) return;
      e.preventDefault();
      select(Math.max(0, Math.min(rows.length - 1, target)), true);
    };
  });
  select(rows.indexOf(selected));
  const axis = el(chart, "div", "hs-trend-axis");
  for (const p of [rows[0], rows[Math.floor(rows.length / 2)], rows[rows.length - 1]]) {
    el(axis, "span", "", p.day.slice(5).replace("-", "/"));
  }
  const hasDerived = valid.some((p) => p.derived);
  const method = rate ? "完播率取当日有记录作品的算术平均。" :
    mode === "total" ? "按每日快照展示，未记录的日期不沿用前值。" :
    hasDerived ? "优先使用单日记录，缺少时按同一对象连续两天的累计差计算。" : "按单日记录展示。";
  el(host, "div", "hs-muted", method + " 空白表示缺数，圆点表示零。" +
    (expected > 1 ? " 各日仅汇总当日有记录的对象。" : ""));
  detailTable(ctx, host, rows, label, show, note);
}

function showSnapshot(ctx, parent, metrics, day, goal) {
  const items = [];
  for (const name of new Set([FOLLOWERS, NET, goal, "播放量", "阅读量", "互动量", ...ACCOUNT_METRICS])) {
    if (!ACCOUNT_METRICS.includes(name)) continue;
    const total = metrics.get(name)?.total.get(day);
    const change = changeFor(metrics, name, day);
    const value = total ?? change?.value;
    if (value == null) continue;
    const suffix = name === FOLLOWERS || name === NET ? "" : total != null ? " · 累计" : " · 单日";
    const detail = total == null && change?.derived ? " · 由相邻快照计算" : "";
    items.push({ name: name + suffix, value: format(value, false, total == null), detail });
    if (items.length === 4) break;
  }
  if (!items.length) return;
  const tiles = ctx.el(parent, "div", "hs-metric-tiles");
  for (const item of items) {
    const tile = ctx.el(tiles, "div", "hs-panel hs-metric-tile");
    ctx.el(tile, "span", "hs-muted", item.name);
    ctx.el(tile, "b", "", item.value);
    ctx.el(tile, "small", "hs-muted", day + item.detail);
  }
}

function renderTrends(ctx, root) {
  const { el, select, state } = ctx;
  const accounts = availableTargets(ctx, false);
  if (!accounts.size) return;
  const works = availableTargets(ctx, true);
  const accountFacts = indexFacts(state, accounts, false);
  const workFacts = indexFacts(state, works, true);
  const panel = el(root, "section", "hs-panel hs-stack hs-trends");
  const header = el(panel, "div", "hs-split");
  el(header, "h3", "hs-title", "每日增长趋势");
  if (!accountFacts.size && !workFacts.size) {
    el(panel, "div", "hs-muted", "同步账号报表后，可查看每日变化。相邻两天的粉丝数可用于计算净增粉丝。");
    return;
  }
  const controls = el(header, "div", "hs-row");
  const targets = [];
  if (accountFacts.size) {
    if (accountFacts.size > 1) targets.push(["accounts", "账号汇总"]);
    for (const [id, a] of accounts) if (accountFacts.has(id)) targets.push(["a:" + id, a.platform + " · " + a.name]);
  }
  if (workFacts.size) {
    if (workFacts.size > 1) targets.push(["works", "已发布作品汇总"]);
    for (const [id, pub] of works) {
      if (workFacts.has(id)) targets.push(["p:" + id, "作品 · " + (pub.title || "未命名") + " · " + accounts.get(pub.accountId).name]);
    }
  }
  const focus = workFacts.has(ctx.focusId) ? "p:" + ctx.focusId : targets[0][0];
  const entity = select(controls, "对象", focus, targets);
  const measure = el(controls, "div", "hs-row");
  const span = select(controls, "天数", "30", [["7", "7 天"], ["30", "30 天"], ["90", "90 天"]]);
  const until = ctx.input(controls, "截止", "", { type: "date" });
  const body = el(panel, "div", "hs-stack");
  function configure() {
    measure.replaceChildren();
    const byWork = entity.value === "works" || entity.value.startsWith("p:");
    const id = entity.value.slice(2);
    const all = byWork ? workFacts : accountFacts;
    const subset = all.has(id) && entity.value[1] === ":" ? new Map([[id, all.get(id)]]) : all;
    const accountId = byWork ? works.get(id)?.accountId : id;
    const goal = accounts.get(accountId)?.goal || ctx.brand?.goal;
    const { options, latest } = measures(subset, byWork, goal);
    const metric = select(measure, "指标", options[0][0], options);
    until.value = latest.get(metric.value);
    function draw() {
      body.replaceChildren();
      const [name, mode] = metric.value.split(":");
      const last = validDay(until.value) ? until.value : latest.get(metric.value);
      const rows = seriesFor(subset, name, mode, shift(last, 1 - Number(span.value)), last);
      if (!byWork && entity.value.startsWith("a:")) showSnapshot(ctx, body, subset.get(id), last, goal);
      chart(ctx, body, rows, options.find(([key]) => key === metric.value)[1], name, mode, subset.size, byWork);
    }
    metric.onchange = () => {
      until.value = latest.get(metric.value);
      draw();
    };
    span.onchange = until.onchange = draw;
    draw();
  }
  entity.onchange = configure;
  configure();
}

module.exports = { accountSummary, renderTrends, indexFacts, seriesFor };
