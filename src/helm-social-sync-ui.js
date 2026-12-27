// Local exports can be used without a browser session or scheduled access.
// All manual paths go through the same preview as an uncertain directory file.
const { check } = require("./helm-social-model.js");
const { MAX_IMPORT_BYTES } = require("./helm-social-import.js");
const { ACCOUNT_METRICS, parseSyncSheets, planSync } = require("./helm-social-sync-data.js");
const { settings, validOwner, sourceDay, parseFile, commit, scanAccount, readPending } = require("./helm-social-sync.js");
const api = require("./helm-social-official.js");
const { renderOfficial } = require("./helm-social-official-ui.js");
const { renderReportSettings } = require("./helm-social-report-settings.js");
const { openInbox } = require("./helm-social-inbox.js");

const MODES = [["total", "累计快照"], ["daily", "单日增量"]];
const titles = { file: "导入运营报表", paste: "粘贴表格", manual: "补录账号数据", review: "核对报表" };

function accountsFor(ctx, account) {
  const list = (account ? [account] : ctx.state.accounts).filter(a => validOwner(ctx, a));
  check(list.length, "请先在账号管理中添加或启用账号。");
  return list;
}

function label(ctx, a) {
  const brand = ctx.state.brands.find(b => b.id === a.brandId);
  return [brand?.name, a.platform, a.name, a.identity].filter(Boolean).join(" · ");
}

function accountField(ctx, host, list) {
  if (list.length === 1) {
    ctx.el(host, "strong", "", label(ctx, list[0]));
    return { value: list[0].id };
  }
  return ctx.select(host, "接收数据的账号", list[0].id, list.map(a => [a.id, label(ctx, a)]));
}

function preview(ctx, account, parsed, source, close, pending) {
  const { paged, table, format } = require("./helm-social-metrics.js");
  const state = ctx.state;
  check(validOwner(ctx, account), "账号已变化，请重新选择。");
  check(parsed.rows.length, parsed.issues[0]?.message || "请至少填入一项有效指标。");
  check(parsed.rows.every(r => r.day <= ctx.today()), "统计日期不能晚于今天。");
  const plan = planSync(state, parsed);
  const dialog = ctx.dialog("核对运营数据", label(ctx, account));
  dialog.accountId = account.id;
  dialog.node.classList.add("hs-wide");
  const { body, footer } = dialog;
  const selected = new Map();
  const posts = new Map([...state.publications, ...plan.publications].map(p => [p.id, p]));
  const heading = ctx.el(body, "div", "hs-note");
  if (source === "import" && parsed.rows.some(r => !r.accountMatched)) {
    ctx.el(body, "div", "hs-muted", "部分行没有账号标识。请确认这些数据都属于「" + account.name + "」。");
  }
  if (plan.issues.length) {
    const issues = ctx.el(body, "details");
    ctx.el(issues, "summary", "", "跳过 " + plan.issues.length + " 处异常，展开核对");
    issues.open = true;
    paged(ctx, issues, plan.issues, (host, rows) => {
      for (const r of rows) ctx.el(host, "div", "hs-muted", r.sheet + " · 第 " + r.row + " 行 · " + r.message);
    }, 5);
  }
  if (plan.publications.length) {
    ctx.el(body, "strong", "", "登记历史作品 · " + plan.publications.length);
    paged(ctx, body, plan.publications, (host, rows) => {
      for (const p of rows) ctx.el(host, "div", "hs-muted", [p.title, p.externalId || p.url, p.publishedAt?.slice(0, 10)].filter(Boolean).join(" · "));
    }, 5);
    ctx.el(body, "small", "hs-muted", source === "official" ?
      "确认后将保存公开稿件标题与指标，后续同步会更新同一作品的指标。" : "只登记有指标写入的作品。撤销导入会撤回指标，保留作品档案。");
  }
  const conflicts = new Set(plan.conflicts);
  if (conflicts.size) ctx.el(body, "p", "hs-muted", "冲突项排在前面。默认保留原值，同一批次内有多个值时默认跳过。");
  ctx.btn(footer, "返回修改", dialog.close);
  if (pending && source === "import" && !plan.newCount && !plan.issues.length) {
    ctx.btn(footer, "保留原值并忽略此文件", async () => {
      check(await ctx.isFresh(state), "数据已发生变化，请重新同步。");
      pending.finish();
      dialog.close();
      close();
      ctx.notice("已在本机忽略这份报表的当前版本。");
    }, "quiet");
  }
  const confirm = ctx.btn(footer, "确认写入", async () => {
    check(plan.newCount + selected.size > 0, "没有需要写入的指标。");
    const added = await commit(ctx, account, state, plan, selected, source, pending?.guard);
    if (pending?.finish && (source === "official" || !plan.issues.length)) {
      try { pending.finish(); } catch { ctx.notice("已写入指标，本机同步进度未保存。下次同步会去重。"); }
    }
    dialog.close();
    close();
    ctx.notice(account.name + " · 已写入 " + added + " 项指标" + (plan.issues.length ? "，异常行未写入。" : "。"));
  }, "primary");
  function stats() {
    const count = plan.newCount + selected.size;
    heading.textContent = "将写入 " + count + " 项 · 过滤重复 " + plan.duplicates + " 项 · 跳过冲突 " + (conflicts.size - selected.size) + " 项";
    confirm.disabled = !count;
    confirm.textContent = plan.issues.length ? "仅写入有效项" : "确认写入";
  }
  stats();
  const ordered = [...conflicts, ...plan.entries.filter(e => !conflicts.has(e))];
  if (!ordered.length) ctx.el(body, "div", "hs-muted", "可识别的指标均已存在。");
  else paged(ctx, body, ordered, (host, entries) => {
    const tb = table(ctx, host, ["对象", "日期与口径", "指标", "原值", "写入值"]);
    for (const entry of entries) {
      const { choices, key, prev } = entry;
      const m = choices[0];
      const row = ctx.el(tb, "tr");
      const title = m.publicationId ? posts.get(m.publicationId)?.title || m.publicationId : "账号";
      for (const value of [title, m.day + (m.mode === "daily" ? " 单日" : " 累计"), m.metric, format(m.metric, prev?.value)]) {
        ctx.el(row, "td", "", value);
      }
      const cell = ctx.el(row, "td");
      if (!conflicts.has(entry)) cell.textContent = format(m.metric, m.value);
      else {
        const select = ctx.select(cell, "", String(selected.get(key) ?? ""), [["", prev ? "保留原值" : "跳过"],
          ...choices.map((v, i) => [String(i), format(v.metric, v.value) + " · " + v.sheet + " 第 " + v.row + " 行"])]);
        select.setAttribute("aria-label", title + " " + m.day + " " + m.metric + " 冲突处理");
        select.onchange = () => {
          if (select.value === "") selected.delete(key);
          else selected.set(key, Number(select.value));
          stats();
        };
      }
    }
  });
}

function inputDialog(ctx, kind, account, pending, done) {
  const list = accountsFor(ctx, account);
  const d = ctx.dialog(titles[kind]);
  d.body.classList.add("hs-metric-input");
  const target = accountField(ctx, d.body, list);
  const current = () => list.find(a => a.id === target.value);
  const manual = kind === "manual";
  let file, paste, values;
  if (kind === "file") {
    file = ctx.input(d.body, "创作后台报表 · 单个文件不超过 25 MB", "", { type: "file", accept: ".csv,.tsv,.xlsx,.xls" });
  } else if (kind === "paste") {
    paste = ctx.input(d.body, "从后台或电子表格复制，含表头", "", { type: "textarea", rows: 6,
      placeholder: "统计日期,粉丝数,播放量,点赞量\n" + ctx.today() + ",350,8000,90" });
  } else if (pending) ctx.el(d.body, "div", "hs-muted", pending.file.name);
  const pair = ctx.el(d.body, "div", "hs-metric-pair");
  const day = ctx.input(pair, manual ? "统计日期" : "表中缺日期时使用", manual ? ctx.today() : sourceDay(pending?.file.name),
    { type: "date", max: ctx.today() });
  const mode = ctx.select(pair, manual ? "统计口径" : "表中缺口径时使用", settings(ctx, current()).mode, MODES);
  target.onchange = () => { mode.value = settings(ctx, current()).mode; };
  if (file) file.onchange = () => { day.value = sourceDay(file.files?.[0]?.name); };
  if (manual) {
    d.node.classList.add("hs-wide");
    ctx.el(d.body, "div", "hs-muted", "只填有记录的指标。粉丝数取当天总数，净增粉丝按单日计算，可填负数。");
    const grid = ctx.el(d.body, "div", "hs-metric-tiles");
    values = ACCOUNT_METRICS.map(name => ctx.input(grid, name, "", { type: "number", step: 1, min: name === "净增粉丝" ? undefined : 0 }));
  } else {
    ctx.el(d.body, "div", "hs-muted", "自动识别账号和作品表。登记历史作品需要标题和作品 ID 或链接。粉丝数按总数记录，净增粉丝按单日记录。");
  }
  ctx.btn(d.footer, "取消", d.close);
  ctx.btn(d.footer, "预览数据", async () => {
    const a = current(), when = day.value, scope = mode.value;
    let parsed;
    if (manual) {
      check(when && values.some(v => v.value !== ""), "请选择统计日期并填写至少一项指标。");
      check(values.every(v => v.validity?.valid !== false), "请填写有效的整数。");
      parsed = parseSyncSheets(ctx.state, a, [{ name: "手动补录", rows: [ACCOUNT_METRICS, values.map(v => v.value)] }],
        { day: when, mode: scope });
    } else {
      let data = pending?.file;
      if (file) {
        const chosen = file.files?.[0];
        check(chosen && chosen.size <= MAX_IMPORT_BYTES, "请选择不超过 25 MB 的报表。");
        data = { name: chosen.name, bytes: new Uint8Array(await chosen.arrayBuffer()) };
        check(file.files?.[0] === chosen && target.value === a.id && d.node.open, "文件或账号已切换，请重新预览。");
      } else if (paste) {
        check(paste.value.trim(), "请粘贴含表头的表格。");
        data = { name: paste.value.includes("\t") ? "表格.tsv" : "表格.csv", bytes: new TextEncoder().encode(paste.value) };
      }
      pending?.guard();
      parsed = parseFile(ctx, a, data, scope, when);
    }
    preview(ctx, a, parsed, manual ? "manual" : "import", () => { d.close(); done?.(a); }, pending);
  }, "primary");
}

function inputs(ctx, parent, account, done) {
  for (const [kind, name] of [["file", "选择报表"], ["paste", "粘贴表格"], ["manual", "补录账号数据"]]) {
    ctx.btn(parent, name, () => inputDialog(ctx, kind, account, null, done));
  }
}

function syncDialog(ctx, account) {
  const list = accountsFor(ctx, account);
  const d = ctx.dialog("同步设置", "每个账号独立选择数据来源。网页登录和数据授权分别管理。");
  const target = accountField(ctx, d.body, list);
  const panel = ctx.el(d.body, "div", "hs-stack");
  function draw() {
    if (!d.node.open) return;
    panel.replaceChildren();
    const a = list.find(item => item.id === target.value);
    const start = source => { d.close(); return syncNow(ctx, a, source); };
    renderOfficial(ctx, panel, a, { redraw: draw, sync: () => start("official") });
    renderReportSettings(ctx, panel, a, { redraw: draw, sync: () => start("reports") });
    ctx.el(panel, "strong", "", "页面读取与手动录入");
    const row = ctx.el(panel, "div", "hs-row");
    if (ctx.brandId === a.brandId && !ctx.doc?.querySelector?.("dialog.hs-web-dialog[open]") &&
        require("./helm-social-browser.js").creatorUrl(a.platform)) {
      if (require("./helm-social-webview.js").canEmbed(ctx.doc)) {
        ctx.btn(row, "读取页面数据", () => {
          d.close();
          return require("./helm-social-accounts.js").openBackend(ctx, a, "helm", true);
        });
      } else ctx.btn(row, "打开创作后台", () => require("./helm-social-accounts.js").openBackend(ctx, a), "quiet");
    }
    inputs(ctx, row, a, () => { d.close(); ctx.go("metrics", a.id); });
  }
  target.onchange = draw;
  draw();
  ctx.btn(d.footer, "完成", d.close);
}

function officialResult(ctx, d, a, box, result) {
  ctx.el(box, "div", "hs-muted", "官方接口 · 写入 " + result.added + " 项" +
    (result.skipped ? " · 保留手填或导入值 " + result.skipped + " 项" : "") +
    (result.invalid ? " · 跳过异常记录 " + result.invalid + " 条" : ""));
  if (result.review) ctx.btn(ctx.el(box, "div", "hs-row"), "确认 " + result.pending + " 条历史作品", () => {
    result.guard();
    const config = api.binding(ctx, a);
    check(!result.review.publications.some(p => ctx.state.publications.some(v => v.id === p.id)), "作品已变化，请重新同步。");
    preview(ctx, a, result.review, "official", () => { d.close(); ctx.go("metrics", a.id); }, {
      guard: result.guard, finish: () => api.update(ctx, a, config, { pending: 0 })
    });
  });
}

function reportResult(ctx, d, a, box, result) {
  const row = ctx.el(box, "div", "hs-split");
  ctx.el(row, "div", "hs-muted", result.files ? "报表 · 写入 " + result.added + " 项 · 去重 " + result.duplicates +
    " 项 · 待核对 " + result.pending + " 份" : "报表 · 没有新数据");
  if (settings(ctx, a).source.kind === "inbox") ctx.btn(row, "打开目录", () => openInbox(ctx, a), "quiet");
  for (const detail of result.details) {
    const line = ctx.el(box, "div", "hs-line");
    const text = ctx.el(line, "div", "hs-copy");
    ctx.el(text, "strong", "", detail.name);
    ctx.el(text, "div", "hs-muted", detail.reason);
    if (detail.reviewable) ctx.btn(line, "核对", async () => {
      const pending = await readPending(ctx, a, detail);
      if (d.node.open) inputDialog(ctx, "review", a, pending, () => { d.close(); ctx.go("metrics", a.id); });
    });
  }
}

async function syncNow(ctx, account, source = "all") {
  const list = accountsFor(ctx, account);
  const ready = list.map(a => ({ a, official: source !== "reports" && api.binding(ctx, a),
    reports: source !== "official" && settings(ctx, a).enabled })).filter(r => r.official || r.reports);
  if (!ready.length) return syncDialog(ctx, account);
  const d = ctx.dialog("同步运营数据", "正在检查 " + ready.length + " 个账号。关闭窗口后本次检查会继续。");
  const status = d.body.firstElementChild;
  const first = ready.length === 1 ? ready[0].a : null;
  ctx.btn(d.footer, "同步设置", () => { d.close(); syncDialog(ctx, account); });
  ctx.btn(d.footer, "查看数据", () => { d.close(); ctx.go("metrics", first?.id); }, "primary");
  let total = 0, held = 0, failed = 0;
  for (const { a, official, reports } of ready) {
    if (ctx.closed) return;
    const box = ctx.el(d.body, "div", "hs-stack hs-panel");
    ctx.el(box, "strong", "", label(ctx, a));
    for (const type of ["official", "reports"]) {
      const remote = type === "official";
      if (ctx.closed || !(remote ? official : reports)) continue;
      try {
        const result = remote ? await api.syncOfficial(ctx, a) : await scanAccount(ctx, a);
        total += result.added;
        held += result.pending;
        if (d.node.open) (remote ? officialResult : reportResult)(ctx, d, a, box, result);
      } catch (e) {
        failed++;
        if (d.node.open) ctx.el(box, "p", "hs-note", (remote ? "官方接口" : "报表") + " · " + (e.message || "检查未完成。"));
      }
    }
  }
  if (ctx.closed) return;
  const note = "本轮写入 " + total + " 项 · 待核对 " + held + " 项" + (failed ? " · " + failed + " 个来源未完成" : "") +
    (ready.length < list.length ? " · 另有 " + (list.length - ready.length) + " 个账号未设置来源" : "");
  if (d.node.open) status.textContent = note;
  else ctx.notice(note);
  ctx.refresh();
}

function renderSync(ctx, host) {
  const active = ctx.accounts.filter(a => a.active && validOwner(ctx, a));
  if (!active.length) return;
  const group = ctx.el(host, "section", "hs-stack");
  const top = ctx.el(group, "div", "hs-split");
  ctx.el(top, "h3", "hs-title", "运营数据");
  const actions = ctx.el(top, "div", "hs-row");
  ctx.btn(actions, "同步设置", () => syncDialog(ctx), "quiet");
  ctx.btn(actions, "同步数据", () => syncNow(ctx), "primary");
  const configs = active.map(a => settings(ctx, a)).filter(c => c.enabled);
  const bindings = active.map(a => api.binding(ctx, a)).filter(Boolean);
  const pending = [...configs, ...bindings].reduce((sum, c) => sum + (Number(c.pending) || 0), 0);
  const alerts = bindings.filter(c => c.issue || c.stale).length;
  const msg = configs.length || bindings.length ? bindings.length + " 个官方连接 · " + configs.length +
    " 个报表来源 · " + pending + " 项待核对" + (alerts ? " · " + alerts + " 个连接需检查" : "") :
    "在同步设置中连接官方数据，或绑定当前知识库的报表文件或文件夹。也可直接导入、粘贴或手动补录。";
  ctx.el(group, "div", "hs-muted", msg);
  const row = ctx.el(group, "div", "hs-row");
  inputs(ctx, row);
  ctx.btn(row, "下载账号模板", () => require("./helm-social-metrics.js").downloadTemplate(host, true), "quiet");
}

module.exports = { syncNow, syncDialog, renderSync, preview };
