// A page read is a user-requested snapshot. The webview has no direct write
// channel, and cannot supply code, paths or instructions for Helm to follow.
const { check } = require("./helm-social-model.js");
const { parseDay } = require("./helm-social-import.js");
const { validOwner, commit } = require("./helm-social-sync.js");
const { parseSyncSheets, planSync } = require("./helm-social-sync-data.js");
const { parsePageMetrics } = require("./helm-social-page-data.js");
const { inspectVisible } = require("./helm-social-visible.js");

// Shared by the host and the fixed guest script. Keep this self-contained.
// Login, account settings, private messages and commercial tools are excluded.
function pagePlatform(address) {
  try {
    const url = new URL(address);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
    const route = decodeURIComponent(url.pathname + (url.hash.startsWith("#/") ? url.hash.slice(1).split("?")[0] : ""));
    if (!/^\/[a-zA-Z0-9/_-]*$/.test(route) ||
        /login|passport|signin|captcha|auth|verify|safety|security|bind|secret|password|wallet|income|trade|order|message|chat|comment|inbox|setting|private|payment|finance|shop|revenue|draft|upload(?!-manager)|editor|publish/i.test(route + url.hash)) return "";
    if (url.hostname === "creator.xiaohongshu.com" &&
        /^\/(?:(?:(?:new|creator)\/)?(?:home|index|overview|data|analytics|statistics|analysis|note-manager|note-management|content|dashboard)(?:[-_/].*)?)?$/i.test(route)) return "小红书";
    if (url.hostname === "creator.douyin.com" &&
        /^\/(?:(?:creator-micro\/)?(?:home|index|overview|data|analytics|statistics|analysis|content|video|dashboard)(?:[-_/].*)?)?$/i.test(route)) return "抖音";
    if (url.hostname === "member.bilibili.com" &&
        /^\/platform\/(?:home|data|analytics|statistics|archive|upload-manager|video)(?:[-_/].*)?$/i.test(route)) return "B站";
  } catch { /* A malformed address is never a data page. */ }
  return "";
}

function readerScript() {
  // No account, URL, page text or user input is interpolated here.
  return "(" + pagePlatform.toString() + ")(location.href) ? (" + inspectVisible.toString() + ")() : null";
}

const INVALID = "页面内容无法可靠识别，请切换到创作后台的账号概览或数据页再试。";
const clean = (v, limit) => typeof v === "string" && v.length <= limit && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v);
const SUBJECT = /^(?:小红书号|抖音号|UID)\s*[:：]\s*/i;
const ID = /^(?:(?:作品|稿件|笔记|视频)(?:ID|编号)|BV号|BVID)$/i;
const DAY = /^(?:统计日期|日期|统计日|数据日期|截止日期)$/;
const TITLE = /^(?:作品|笔记|视频|稿件)?标题$/;
const PUB = /^(?:发布|投稿)(?:时间|日期)$/;
const MODE = /^(?:统计口径|口径)$/;
const fieldTypes = [ID, DAY, TITLE, PUB, MODE];

function publicId(value) {
  return String(value || "").trim().replace(SUBJECT, "").replace(/^@/, "");
}

function checkTable(platform, table) {
  const { headers, rows } = table || {};
  check(Array.isArray(headers) && headers.length >= 2 && headers.length <= 24 && Array.isArray(rows) &&
    rows.length > 0 && rows.length <= 30 && headers.every(h => clean(h, 40) && h), INVALID);
  const work = headers.some(h => ID.test(h));
  const dated = headers.some(h => DAY.test(h));
  check(work || (dated && !headers.some(h => TITLE.test(h) || PUB.test(h))), INVALID);
  const values = rows.map(row => {
    check(Array.isArray(row) && row.length === headers.length, INVALID);
    return row.map((cell, i) => {
      const h = headers[i];
      check(clean(cell, 120), INVALID);
      if (ID.test(h)) check(/^[\w-]{1,48}$/.test(cell), INVALID);
      else if (TITLE.test(h)) check(!/[<>[\]@]|:\/\/|\d{11}|密码|验证码|token|cookie/i.test(cell), INVALID);
      else if (DAY.test(h) || PUB.test(h)) {
        if (DAY.test(h) || cell) check(/^\d{4}[-./年]/.test(cell) && parseDay(cell), INVALID);
      } else if (MODE.test(h)) check(/^(?:累计|单日|单日增量|总量|增量)$/.test(cell), INVALID);
      else {
        check(parsePageMetrics(platform, [{ label: h, value: "1" }]).items.length === 1, INVALID);
        check(!cell || /^[-—]+$/.test(cell) || /^[+−-]?[\d,.]{1,24}\s*[万亿]?[人次个枚条]?$/.test(cell), INVALID);
      }
      return cell;
    });
  });
  check(headers.some(h => !fieldTypes.some(type => type.test(h))), INVALID);
  return { work, dated, headers: headers.slice(), rows: values };
}

function extract(ctx, account, snapshot) {
  check(validOwner(ctx, account), "账号或归属已变化，请重新打开后台。");
  check(snapshot && snapshot.blocked === false, "请先完成登录和验证，关闭页面弹窗，再打开数据概览。");
  const { cards, identity, tables } = snapshot;
  check(clean(identity, 48) && (!identity || /^[\w.-]{1,48}$/.test(identity)) &&
    Array.isArray(cards) && cards.length <= 48 && Array.isArray(tables) && tables.length <= 3, INVALID);
  const expected = publicId(account.identity);
  if (identity) {
    const otherOwner = ctx.state.accounts.some(a => !a.deleted && a.id !== account.id &&
      a.platform === account.platform && publicId(a.identity) === identity);
    check(expected ? expected === identity : !otherOwner, "页面公开账号标识与所选账号不符。请切换到正确账号再读取。");
  }
  const result = parsePageMetrics(account.platform, cards);
  const checked = [];
  for (const table of tables) {
    try { checked.push(checkTable(account.platform, table)); }
    catch { result.issues.push("已跳过表头或数值无法确认的表格。"); }
  }
  if (!checked.length && !result.items.length) {
    throw new Error((result.issues[0] || INVALID) + " 请将指标滚动到可见区域后重试，图表图片可改用报表或补录。");
  }
  return { matched: !!identity && expected === identity, items: result.items, tables: checked,
    issues: result.items.length ? result.issues : result.issues.filter(s => !s.startsWith("没有识别到账号指标")) };
}

function metricDay(hint, today) {
  if (hint === "昨日") return new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  return /^\d{4}-\d\d-\d\d$/.test(hint) ? parseDay(hint) : today;
}

function selection(ctx, account, result, choices, tableChoices) {
  const parsed = { rows: [], issues: [], works: [], publications: [] };
  const today = ctx.today();
  const sheets = [];
  for (let i = 0; i < tableChoices.length; i++) {
    const option = tableChoices[i];
    if (!option.include) continue;
    const table = result.tables[i];
    const day = table.dated ? "" : parseDay(option.day);
    const mode = option.mode;
    check(day <= today && ["total", "daily"].includes(mode), "请核实表格的统计日期和口径。");
    const headers = [...table.headers];
    const extras = [];
    if (!table.dated) { headers.push("统计日期"); extras.push(day); }
    if (!table.headers.some(h => MODE.test(h))) { headers.push("统计口径"); extras.push(mode); }
    sheets.push({ name: "后台表格 " + (i + 1), rows: [headers, ...table.rows.map(row => [...row, ...extras])] });
  }
  if (sheets.length) Object.assign(parsed, parseSyncSheets(ctx.state, account, sheets));
  for (let i = 0; i < choices.length; i++) {
    const { include, day, mode } = choices[i];
    if (!include) continue;
    const { metric, value } = result.items[i];
    check(day && parseDay(day) === day && day <= today, "请核实指标统计日期。");
    parsed.rows.push({ brandId: account.brandId, accountId: account.id, metric, value, day, mode, row: i + 1, sheet: "后台概览" });
  }
  check(parsed.rows.length, parsed.issues[0]?.message || "请至少选择一项要保存的指标或表格。");
  check(parsed.rows.every(row => row.day <= today), "统计日期不能晚于今天。");
  return parsed;
}

function checkbox(ctx, host, text, checked) {
  const label = ctx.el(host, "label", "hs-page-check");
  const box = ctx.el(label, "input");
  box.type = "checkbox";
  box.checked = checked;
  ctx.el(label, "span", "", text);
  return box;
}

function reviewPage(ctx, account, result, guard, done) {
  const state = ctx.state;
  const today = ctx.today();
  const { matched, items, tables, issues } = result;
  const d = ctx.dialog("核对后台数据", [ctx.brand?.name, account.platform, account.name].filter(Boolean).join(" · "));
  d.node.classList.add("hs-wide");
  d.accountId = account.id;
  const note = ctx.el(d.body, "div", "hs-note");
  const owner = matched ? null : checkbox(ctx, note, "我已确认当前页面属于「" + account.name + "」", false);
  if (matched) note.textContent = "页面公开账号标识与档案相符。";
  else ctx.el(note, "small", "hs-muted", "页面和档案中缺少可比对的公开账号标识。");
  if (items.some(item => item.needsReview)) {
    ctx.el(d.body, "div", "hs-muted", "日期或口径不明、按万或亿显示的指标默认不选，请核对后勾选。");
  }
  const kinds = [["total", "累计快照"], ["daily", "单日增量"]];
  const options = items.map(item => {
    const line = ctx.el(d.body, "div", "hs-page-reading");
    const value = ctx.el(line, "div", "hs-stack hs-page-value");
    const include = checkbox(ctx, value, item.metric, !item.needsReview);
    const detail = (item.approximate ? "约 " : "") + item.value.toLocaleString("zh-CN");
    ctx.el(value, "strong", "", detail);
    ctx.el(value, "small", "hs-muted", [item.label, item.hint].filter(Boolean).join(" · "));
    const day = ctx.input(line, "统计日期", metricDay(item.hint, today), { type: "date", max: today });
    const mode = ctx.select(line, "统计口径", item.mode, kinds);
    mode.disabled = ["粉丝数", "净增粉丝"].includes(item.metric);
    return () => ({ include: include.checked, day: day.value, mode: mode.value });
  });
  const selectionOfTables = tables.map((table, index) => {
    const area = ctx.el(d.body, "section", "hs-panel hs-stack");
    const include = checkbox(ctx, area, (table.work ? "作品" : "账号") + "表格 " + (index + 1) + " · " + table.rows.length + " 行", false);
    ctx.el(area, "div", "hs-muted", table.headers.join(" · ") + "。下一步核对明细，万、亿等缩写将换算为近似值。");
    const pair = ctx.el(area, "div", "hs-metric-pair");
    const day = table.dated ? null : ctx.input(pair, "统计日期", today, { type: "date", max: today });
    const mode = table.headers.some(h => MODE.test(h)) ? null :
      ctx.select(pair, "表格口径", table.work ? "total" : "daily", kinds);
    return () => ({ include: include.checked, day: day?.value, mode: mode?.value || "total" });
  });
  for (const reason of issues) ctx.el(d.body, "div", "hs-muted", reason);
  const finish = () => { d.close(); done(); };
  ctx.btn(d.footer, "取消", d.close);
  ctx.btn(d.footer, tables.length ? "下一步核对" : "核对并保存", async () => {
    check(!owner || owner.checked, "请先核对当前登录的账号。");
    check(await ctx.isFresh(state), "运营资料已变化，请重新读取。");
    guard();
    const tableOptions = selectionOfTables.map(get => get());
    const parsed = selection(ctx, account, result, options.map(get => get()), tableOptions);
    const plan = planSync(state, parsed);
    if (plan.conflicts.length || parsed.issues.length || tableOptions.some(o => o.include)) {
      return require("./helm-social-sync-ui.js").preview(ctx, account, parsed, "page", finish, { guard });
    }
    check(plan.newCount, "所选指标已全部记录，无需重复写入。");
    const count = await commit(ctx, account, state, plan, new Map(), "page", guard);
    finish();
    ctx.notice("已保存 " + count + " 项后台指标，可在「导入批次」撤销。");
  }, "primary");
}

module.exports = { readerScript, pagePlatform, extract, metricDay, selection, reviewPage };
