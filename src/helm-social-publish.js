const { el, header, empty, item, editor } = require("./helm-social-view.js");
const { LOOKUP, pending, mine, revoked, planPublication, validateRelease, changeRelease, reviewKey } = require("./helm-social-workflow.js");
const { check, localDate, cleanPath } = require("./helm-social-model.js");
const { capabilities, openBackend, verifyIdentity } = require("./helm-social-accounts.js");
const { buildCalendarMonth } = require("./helm-journal-data.js");
const { platformIcon } = require("./helm-social-icons.js");
const { generateDraft } = require("./helm-social-ai.js");
const { permittedAfterReview, permittedRefs } = require("./helm-social-sources.js");

function timeValue(date) {
  return localDate(date) + "T" + String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
}
const stamp = value => value?.replace("T", " ").slice(0, 16) || "时间待定";

function mediaAvailable(ctx, path, shareIds = []) {
  const state = ctx.state;
  const otherOwner = state.works.some(w => w.brandId !== ctx.brandId && !w.shareIds?.length && w.assetPaths?.includes(path));
  if (otherOwner && !state.shares.some(s => !s.revoked && s.targetBrandId === ctx.brandId &&
    shareIds.includes(s.id) && s.assetPaths?.includes(path))) return false;
  const file = path && ctx.app.vault.getAbstractFileByPath(path);
  return !!(file && file.path === path && cleanPath(ctx.plugin, path) &&
    /\.(?:png|jpg|jpeg|gif|webp|mp4|mov|m4v|webm|mp3|wav|aac|m4a)$/i.test(path) && !path.startsWith(ctx.rootPath + "/运营记录/"));
}

function choiceList(ctx, parent, label, accounts, selected) {
  const box = el(parent, "div", "hs-stack");
  el(box, "b", "", label);
  const options = el(box, "div", "hs-row");
  const choices = accounts.map(a => {
    const line = el(options, "label", "hs-choice");
    const input = el(line, "input");
    input.type = "checkbox";
    input.checked = a.id === selected;
    platformIcon(line, a.platform);
    el(line, "span", "", a.platform + " · " + a.name);
    return { input, account: a };
  });
  return () => choices.filter(x => x.input.checked).map(x => x.account);
}

function planDialog(ctx, work, previous) {
  const accounts = ctx.accounts.filter(a => a.active && (!previous || a.id === previous.accountId));
  if (!accounts.length) {
    ctx.notice("请先添加或启用目标账号。");
    return ctx.go("accounts");
  }
  const updated = previous && previous.versionId !== work.versionId;
  const d = editor(ctx, previous ? "编辑发布安排" : "安排发布",
    (updated ? "原稿已更新。可选用新版，或继续使用此处的账号文案。" : "同一作品可以安排给多个账号，分别调整文案、封面和时间。") +
    "保存后仍须核对终稿和账号。", "保存排期", async state => {
      const selected = getAccounts();
      check(selected.length, "请选择至少一个账号。");
      const fields = { title: title.value, body: body.value, scheduledAt: date.value, tags: tags.value.trim(), cover: cover.value };
      await ctx.write(next => {
        for (const a of selected) {
          const old = previous && mine(next.publications, ctx.brandId, previous.id);
          if (!previous) check(!next.publications.some(pub => pub.workId === work.id && pub.accountId === a.id &&
            !["published", "cancelled"].includes(pub.status)), a.name + " 已有待处理的同稿安排，请编辑原记录。");
          planPublication(next, work, a, fields, old);
        }
      }, state);
      ctx.go("publish", previous?.id);
    });
  const getAccounts = choiceList(ctx, d.body, "目标账号", accounts, previous?.accountId || ctx.accountId || accounts[0].id);
  if (previous) d.body.querySelector("input").disabled = true;
  const title = ctx.input(d.body, "标题", (previous || work).title, { required: true, maxLength: 200 });
  const body = ctx.input(d.body, "文案 / 视频简介", (previous || work).body, { type: "textarea", rows: 6 });
  const actions = el(d.body, "div", "hs-row");
  if (updated) ctx.btn(actions, "载入新版原稿", () => { title.value = work.title; body.value = work.body; });
  ctx.btn(actions, "为选中账号生成文案", async () => {
    const targets = getAccounts();
    check(targets.length === 1, "请先选中一个目标账号，其他账号可在各自的排期中改写。");
    const text = await generateDraft(ctx, { ...work, title: title.value, body: body.value }, targets[0]);
    if (!text || !d.node.isConnected) return;
    const preview = ctx.dialog("预览账号文案", "接受后替换当前输入框，不会修改原稿。");
    el(preview.body, "div", "hs-prose", text);
    ctx.btn(preview.footer, "取消", preview.close);
    ctx.btn(preview.footer, "采用文案", () => { body.value = text; preview.close(); }, "primary");
  });
  ctx.btn(actions, "查看素材", () => showAssets(ctx, work.assetPaths || [], work.shareIds), "quiet");
  const grid = el(d.body, "div", "hs-grid");
  const date = ctx.input(grid, "计划时间 · 本机时区", previous?.scheduledAt || "", { type: "datetime-local" });
  const tags = ctx.input(grid, "话题标签", previous?.tags || "", { placeholder: "#话题一 #话题二", maxLength: 500 });
  const covers = (work.assetPaths || []).filter(p => mediaAvailable(ctx, p, work.shareIds) && /\.(png|jpe?g|webp)$/i.test(p));
  const cover = ctx.select(d.body, "封面（在原稿的素材中添加）", previous?.cover || "",
    [["", "在平台选择封面"], ...covers.map(p => [p, p])]);
}

function showAssets(ctx, paths, shareIds) {
  const d = ctx.dialog("发布素材", "素材引用笔记库里的原文件。请检查实际上传的版本。");
  if (!paths.length) empty(d.body, "未关联文件，可在平台后台自行选择。");
  for (const path of paths) {
    const file = ctx.app.vault.getAbstractFileByPath(path);
    const ok = mediaAvailable(ctx, path, shareIds);
    const actions = item(d.body, ok ? file.name : "素材不可用", ok ? path : "请检查同步或隐私设置。");
    if (ok) ctx.btn(actions, "打开", async () => {
      check(await ctx.isFresh() && mediaAvailable(ctx, path, shareIds), "素材已变化。");
      await ctx.app.workspace.getLeaf("tab").openFile(file);
    });
  }
  ctx.btn(d.footer, "关闭", d.close);
}

function accountName(ctx, row) {
  return row.platform + " · " + (mine(ctx.accounts, row.brandId, row.accountId)?.name || "未找到账号");
}

function releaseDetail(ctx, row) {
  const state = ctx.state;
  const account = mine(state.accounts, row.brandId, row.accountId);
  const work = mine(state.works, row.brandId, row.workId);
  const d = ctx.dialog(row.title, ctx.brand.name + " / " + accountName(ctx, row) + "  ·  " + LOOKUP[row.status]);
  const canEdit = pending(row);
  const isOld = work.versionId !== row.versionId || row.accountIdentity !== (account.identity || "");
  const isRevoked = revoked(state, work);
  const available = () => row.assetPaths.every(p => mediaAvailable(ctx, p, row.shareIds)) &&
    (!row.cover || row.assetPaths.includes(row.cover));
  const stampMedia = () => JSON.stringify(row.assetPaths.map(path => {
    const stat = ctx.app.vault.getAbstractFileByPath(path)?.stat;
    return [path, stat?.size, stat?.mtime];
  }));
  const approved = () => row.confirmedAt && row.reviewKey === reviewKey(ctx.state, work) && row.mediaStamp === stampMedia();
  const eligible = () => permittedAfterReview(ctx, work) && permittedAfterReview(ctx, row);
  const detail = [row.scheduledAt && "计划 " + stamp(row.scheduledAt), row.zone,
    row.publishedAt && "公开 " + (row.publishedAt.length === 10 ? row.publishedAt : new Date(row.publishedAt).toLocaleString("zh-CN"))].filter(Boolean);
  el(d.body, "div", "hs-muted", detail.join(" · "));
  if (canEdit && !account.active) el(d.body, "div", "hs-note", "账号已停用，请先在账号管理中重新启用，或取消本次安排。");
  if (canEdit && isOld) el(d.body, "div", "hs-note", "原稿版本或账号标识已变化。请编辑排期，重新核对素材和文案。");
  if (canEdit && row.confirmedAt && !approved()) el(d.body, "div", "hs-note", "素材或共享范围发生变化，请重新核对。");
  if (canEdit && isRevoked) el(d.body, "div", "hs-note", "来源共享已撤回。已保留改写稿，请重新核对内容及素材的使用范围。");
  if (!available()) el(d.body, "div", "hs-note", "部分文件未同步或已受保护，请先检查本机素材。");
  if (row.status === "unknown") el(d.body, "div", "hs-note", "已进入手动交稿环节。请先查看平台的投稿结果，避免重复发布。");
  if (row.url) el(d.body, "div", "hs-prose", row.url);
  el(d.body, "div", "hs-prose", [row.body, row.tags].filter(Boolean).join("\n\n") || (row.imported ? "从报表登记的历史作品" : "仅发布素材"));
  if (row.cover && available()) el(d.body, "small", "hs-muted", "封面 · " + row.cover);
  const actions = el(d.body, "div", "hs-row");
  async function act(action, data) {
    await ctx.write(next => changeRelease(next, row.id, action, data), state);
    d.close();
    releaseDetail(ctx, ctx.state.publications.find(p => p.id === row.id));
  }
  if (canEdit) {
    if (account.active) ctx.btn(actions, "编辑排期", async () => {
      check(await ctx.isFresh(state), "原稿或账号有变化，请关闭窗口后重新打开。");
      d.close();
      planDialog(ctx, work, row);
    });
    ctx.btn(actions, "取消安排", async () => {
      if (await ctx.confirm("取消这次安排？", "只取消本地排期，已保存的原稿仍然保留。", "取消安排")) await act("cancel");
    }, "quiet");
  }
  if (row.assetPaths.length) ctx.btn(actions, "查看素材 · " + row.assetPaths.length, () => showAssets(ctx, row.assetPaths, row.shareIds));
  const cap = capabilities(account);
  if (canEdit || ["unknown", "submitted"].includes(row.status)) {
    el(d.body, "div", "hs-muted", cap.reason);
    if (cap.backend && account.active) ctx.btn(actions, "打开创作后台", async () => {
      check(await ctx.isFresh(state), "状态已变化，请重新核对。");
      await openBackend(ctx, account);
    });
  }
  if (row.attempts?.length) {
    const log = el(d.body, "details", "hs-log");
    el(log, "summary", "", "提交与核对记录 · " + row.attempts.length);
    const names = { manual: "已核对账号，转交官方后台", published: "已公开", notSent: "核实未提交", failed: "未通过", submitted: "审核中" };
    for (const a of row.attempts) el(log, "div", "hs-muted", [stamp(timeValue(new Date(a.at))), names[a.type], a.note].filter(Boolean).join(" · "));
  }
  if (["unknown", "submitted", "published"].includes(row.status)) {
    for (const [name, text] of [["标题", row.title], ["文案", [row.body, row.tags].filter(Boolean).join("\n\n")], ["链接", row.url]]) {
      if (text) ctx.btn(actions, "复制" + name, async () => {
        check(await ctx.isFresh(state), "资料已变化，请重新核对。");
        check((row.status === "published" && permittedRefs(ctx, row)) || (approved() && eligible()),
          "来源失效，请复核后再使用。");
        await d.node.ownerDocument.defaultView.navigator.clipboard.writeText(text);
        ctx.notice("已复制" + name);
      });
    }
  }
  ctx.btn(d.footer, "关闭", d.close, "quiet");
  if (canEdit && !isOld && account.active) {
    if (!approved()) {
      ctx.btn(d.footer, row.status === "review" ? "复核终稿与账号" : "确认终稿与账号", async () => {
        check(available(), "部分附件不可访问，请先检查素材。");
        check(eligible(), "原始资料已失效或转为私密，请核对引用。");
        const mediaStamp = stampMedia();
        if (!await ctx.confirm("确认使用本版稿件？", [accountName(ctx, row), row.title,
          isRevoked ? "部分共享已撤回。请确认已检查改写稿和附件，仍可使用这些内容。" : "确认后可核验身份并前往创作后台。"].join("\n"), "已核对，确认终稿")) return;
        check(available() && eligible() && mediaStamp === stampMedia(), "确认期间资料发生变化，请重新核对。");
        await act("confirm", { reviewed: true, mediaStamp });
      }, "primary");
    } else {
      ctx.btn(d.footer, "核对身份，准备交稿", async () => {
        validateRelease(state, row);
        check(available() && eligible(), "素材或来源已变化，请重新核对。");
        if (!await verifyIdentity(ctx, account)) return;
        check(available() && eligible(), "资料已变化。");
        await act("handoff", { verified: true, mediaStamp: stampMedia() });
      }, "primary");
    }
  } else if (["unknown", "submitted"].includes(row.status)) {
    ctx.btn(d.footer, "登记平台结果", () => {
      const r = editor(ctx, "登记平台结果", "请在官方后台确认账号和作品。尚未提交时选择「核实未提交」，以解除本次交稿。", "保存结果", async () => {
        check(result.value, "请选择核实结果。");
        await ctx.write(s => changeRelease(s, row.id, result.value, {
          publishedAt: time.value, url: url.value, externalId: external.value.trim(), note: note.value.trim()
        }), state);
        d.close();
      });
      const result = ctx.select(r.body, "平台状态", "", [["", "请选择"], ["submitted", "审核中"], ["published", "已公开"],
        ["failed", "未通过"], ["notSent", "核实未提交"]]);
      const info = el(r.body, "div", "hs-stack");
      const url = ctx.input(info, "公开作品链接", "", { placeholder: "https://…" });
      const external = ctx.input(info, "平台作品编号（可选）", "", { maxLength: 150 });
      const time = ctx.input(info, "实际公开时间", timeValue(new Date()), { type: "datetime-local" });
      const note = ctx.input(r.body, "备注 / 平台回执（选填）", "", { maxLength: 400 });
      info.hidden = true;
      result.onchange = () => { info.hidden = result.value !== "published"; };
    }, "primary");
  } else if (row.status === "published") {
    ctx.btn(d.footer, "查看运营数据", () => { d.close(); ctx.go("metrics", row.id); }, "primary");
  }
}

function monthPicker(ctx, root, dateField, filter, draw) {
  const box = el(root, "section", "hs-panel hs-stack");
  box.hidden = true;
  let month = ctx.today().slice(0, 7);
  function paint() {
    box.replaceChildren();
    const [year, index] = month.split("-").map(Number);
    const calendar = buildCalendarMonth(year, index, null, ctx.today());
    const actions = header(box, calendar.label, "点日期筛选当天的发布安排");
    function move(amount) {
      month = amount ? localDate(new Date(year, index - 1 + amount, 1, 12)).slice(0, 7) : ctx.today().slice(0, 7);
      dateField.value = "";
      draw();
    }
    ctx.btn(actions, "上月", () => move(-1), "quiet");
    ctx.btn(actions, "本月", () => move(0));
    ctx.btn(actions, "下月", () => move(1), "quiet");
    const grid = el(box, "div", "hs-month");
    for (const week of "一二三四五六日") el(grid, "span", "hs-muted", week);
    const grouped = new Map();
    for (const row of ctx.publications) {
      if (!row.scheduledAt || (filter.value ? row.status !== filter.value : row.status === "cancelled")) continue;
      const day = row.scheduledAt.slice(0, 10);
      if (!grouped.has(day)) grouped.set(day, []);
      grouped.get(day).push(row);
    }
    for (const cell of calendar.cells) {
      const rows = grouped.get(cell.dateKey) || [];
      const button = ctx.btn(grid, "", () => {
        dateField.value = cell.dateKey === dateField.value ? "" : cell.dateKey;
        month = cell.dateKey.slice(0, 7);
        draw();
      }, "hs-day" + (cell.isCurrentMonth ? "" : " outside"));
      button.setAttribute("aria-pressed", String(dateField.value === cell.dateKey));
      if (cell.isToday) button.setAttribute("aria-current", "date");
      button.setAttribute("aria-label", cell.dateKey + "，" + rows.length + " 项排期");
      el(button, "span", "", String(cell.day));
      if (rows.length) {
        el(button, "small", "", rows.length + " 条");
        button.title = rows.map(row => row.scheduledAt.slice(11) + " " + accountName(ctx, row) + " · " + row.title).join("\n");
      }
    }
  }
  dateField.addEventListener("change", () => { if (dateField.value) month = dateField.value.slice(0, 7); });
  return { box, paint };
}

function renderPublish(ctx, root) {
  const actions = header(root, "发布中心", "每个账号独立安排，时间到达后由你核对并投稿。");
  const works = ctx.state.works.filter(w => w.brandId === ctx.brandId && !w.imported);
  ctx.btn(actions, "安排发布", () => {
    if (!works.length) return ctx.go("studio");
    const d = ctx.dialog("选择稿件");
    const work = ctx.select(d.body, "已保存的作品", works[0].id, works.map(w => [w.id, w.title]));
    ctx.btn(d.footer, "下一步", () => { d.close(); planDialog(ctx, works.find(w => w.id === work.value)); }, "primary");
  }, "primary");
  const tools = el(root, "div", "hs-row");
  const filter = ctx.select(tools, "进度", "", [["", "全部进度"], ...Object.entries(LOOKUP)]);
  const day = ctx.input(tools, "排期日期", "", { type: "date" });
  ctx.btn(tools, "清除筛选", () => { filter.value = day.value = ""; paint(); }, "quiet");
  const calendar = monthPicker(ctx, root, day, filter, paint);
  const show = ctx.btn(actions, "发布日历", () => {
    calendar.box.hidden = !calendar.box.hidden;
    show.textContent = calendar.box.hidden ? "发布日历" : "收起日历";
    paint();
  });
  const list = el(root, "div", "hs-list");
  function paint() {
    if (!calendar.box.hidden) calendar.paint();
    list.replaceChildren();
    const rows = ctx.publications.filter(p => (!filter.value || p.status === filter.value) &&
      (!day.value || p.scheduledAt?.startsWith(day.value))).sort((a, b) => {
        const rank = p => pending(p) ? 0 : p.status === "published" ? 2 : p.status === "cancelled" ? 3 : 1;
        return rank(a) - rank(b) || (a.scheduledAt || "z").localeCompare(b.scheduledAt || "z");
      });
    if (!rows.length) empty(list, ctx.publications.length ? "没有符合条件的排期。" : "还没有发布安排。选择已保存的稿件，设置发布账号与时间。");
    for (const row of rows) {
      const when = row.imported ? ["历史作品", row.publishedAt?.slice(0, 10)].filter(Boolean).join(" · ") : stamp(row.scheduledAt);
      const group = item(list, row.title, accountName(ctx, row) + " · " + when, LOOKUP[row.status],
        row.status === "published" ? "is-ok" : ["review", "unknown", "failed"].includes(row.status) ? "is-warn" : "");
      const line = group.parentElement;
      line.prepend(platformIcon(line, row.platform));
      ctx.btn(group, "详情", () => releaseDetail(ctx, row));
    }
  }
  filter.onchange = day.onchange = paint;
  paint();
  const pub = mine(ctx.state.publications, ctx.brandId, ctx.focusId);
  if (pub) releaseDetail(ctx, pub);
}

module.exports = { renderPublish, planDialog, releaseDetail, stamp, mediaAvailable };
