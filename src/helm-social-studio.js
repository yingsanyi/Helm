const { el, header, empty, item, editor } = require("./helm-social-view.js");
const { check } = require("./helm-social-model.js");
const { mine, revoked, shareWork, revokeShare, saveWork } = require("./helm-social-workflow.js");
const { mediaAvailable, planDialog } = require("./helm-social-publish.js");
const { ownSource, permittedRefs, cleanSourceText, isAllowedSource } = require("./helm-social-sources.js");
const { generateDraft } = require("./helm-social-ai.js");

function sheetList(ctx, parent, label, entries, initial, limit) {
  const panel = el(parent, "details", "hs-log");
  const summary = el(panel, "summary");
  const selected = new Set(initial || []);
  const search = ctx.input(panel, "筛选", "", { placeholder: "输入目录或文件名" });
  const list = el(panel, "div", "hs-pick");
  function paint() {
    summary.textContent = label + " · 已选 " + selected.size;
    list.replaceChildren();
    const choices = entries.filter(p => !selected.has(p) && p.toLowerCase().includes(search.value.trim().toLowerCase()));
    for (const path of [...selected, ...choices.slice(0, 40)]) {
      const line = el(list, "label", "hs-choice");
      const input = el(line, "input");
      input.type = "checkbox";
      input.checked = selected.has(path);
      input.onchange = () => {
        if (input.checked && selected.size >= limit) ctx.notice("最多选择 " + limit + " 项。");
        else if (input.checked) selected.add(path);
        else selected.delete(path);
        paint();
      };
      el(line, "span", "", entries.includes(path) ? path : "原文件不可用 · 取消勾选以移除");
    }
    if (!list.children.length) empty(list, "没有符合条件的文件。");
    if (choices.length > 40) el(list, "small", "hs-muted", "仅列出前 40 项，请输入关键词筛选。");
  }
  search.oninput = paint;
  paint();
  return () => [...selected];
}

function topicDialog(ctx, seed = {}) {
  const original = mine(ctx.state.topics, ctx.brandId, seed.id);
  const origins = seed.originPaths || [];
  const safeOrigin = () => origins.every(p => isAllowedSource(ctx.plugin, p, ctx.rootPath));
  check(safeOrigin(), "卡片来源不可用或受隐私保护。");
  const d = editor(ctx, original ? "编辑选题" : "收集选题", "保留原笔记，在「" + ctx.brand.name +
    "」中整理选题。采纳之后才可以起草内容。", original ? "保存修改" : "加入选题库", async state => {
    const paths = seed.sourcePaths || [];
    check(title.value.trim(), "请填写选题。");
    check(safeOrigin() && paths.every(p => ownSource(ctx, ctx.brand, p)), "来源受保护或已归属其他品牌，请先检查共享范围。");
    await ctx.write(next => {
      const patch = { title: title.value.trim(), body: body.value, updatedAt: new Date().toISOString() };
      if (original) Object.assign(mine(next.topics, ctx.brandId, original.id), patch);
      else next.topics.push({ id: ctx.id("topic"), brandId: ctx.brandId, status: "candidate",
        sourcePaths: paths, originPaths: origins, createdAt: patch.updatedAt, ...patch });
    }, state);
  });
  const title = ctx.input(d.body, "选题", seed.title || "", { required: true, maxLength: 160, placeholder: "这次想讲什么？" });
  const body = ctx.input(d.body, "切入角度和受众", seed.body || "", { type: "textarea", rows: 5, placeholder: "给谁看？希望读者带走什么？" });
  if (seed.sourcePaths?.length) el(d.body, "small", "hs-muted", "来自笔记 · " + seed.sourcePaths.length + " 篇");
  if (origins.length) el(d.body, "small", "hs-muted", "已选灵感卡，未读取同月其他卡片。");
  title.focus();
}

function renderTopics(ctx, root) {
  const actions = header(root, "选题中心", "把灵感、笔记和复盘建议变成下一次创作。");
  ctx.btn(actions, "从笔记选择", () => {
    const d = ctx.dialog("引用笔记", "选中后记录来源，保留笔记原文。定稿前可预览本次 AI 取材范围。");
    const paths = ctx.app.vault.getMarkdownFiles().filter(f => ownSource(ctx, ctx.brand, f.path)).map(f => f.path);
    const selection = sheetList(ctx, d.body, "选择笔记", paths, [], 1);
    d.body.querySelector("details").open = true;
    ctx.btn(d.footer, "下一步", () => {
      const path = selection()[0];
      check(path && ownSource(ctx, ctx.brand, path), "请选择一篇当前可用的笔记。");
      d.close();
      topicDialog(ctx, { title: ctx.app.vault.getAbstractFileByPath(path).basename, sourcePaths: [path] });
    }, "primary");
  });
  ctx.btn(actions, "新建选题", () => topicDialog(ctx), "primary");
  const all = ctx.state.topics.filter(t => t.brandId === ctx.brandId);
  const search = ctx.input(root, "查找选题", "", { placeholder: "搜索标题或切入角度" });
  const container = el(root, "div", "hs-stack");
  const paint = () => {
    container.replaceChildren();
    const rows = all.filter(t => [t.title, t.body].join(" ").toLowerCase().includes(search.value.trim().toLowerCase()));
    if (!rows.length) return empty(container, "暂无匹配的选题。也可以从灵感卡菜单或 AI 复盘建议中添加。");
    for (const [key, label] of [["candidate", "待确认"], ["accepted", "已采纳"], ["archived", "已归档"]]) {
      const group = rows.filter(t => t.status === key).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (!group.length) continue;
      const block = el(container, key === "archived" ? "details" : "section", "hs-panel");
      el(block, key === "archived" ? "summary" : "h4", "hs-kicker", label + " · " + group.length);
      for (const topic of group) {
        const links = ctx.state.works.filter(w => w.topicId === topic.id);
        const buttons = item(block, topic.title, (topic.body || "").slice(0, 140) || "暂未填写切入角度", links.length ? links.length + " 份作品" : "");
        const setStatus = status => ctx.write(s => {
          const row = mine(s.topics, ctx.brandId, topic.id);
          check(row?.status === topic.status, "选题已变化。");
          row.status = status;
        });
        if (key === "candidate") ctx.btn(buttons, "采纳选题", () => setStatus("accepted"), "primary");
        if (key === "accepted") ctx.btn(buttons, "起草作品", () => workDialog(ctx, { topic }), "primary");
        if (key !== "archived") ctx.btn(buttons, "编辑", () => topicDialog(ctx, topic), "quiet");
        if (!links.length) ctx.btn(buttons, key === "archived" ? "恢复" : "归档", () =>
          setStatus(key === "archived" ? "candidate" : "archived"), "quiet");
      }
    }
  };
  search.oninput = paint;
  paint();
}

function workDialog(ctx, { work, topic, share, copy = false } = {}) {
  const seed = work || topic || share || {};
  const original = work && !copy ? work : null;
  const shareIds = share ? [share.id] : seed.shareIds || [];
  const sourcePaths = share ? [] : seed.sourcePaths || [];
  const id = original?.id || ctx.id("work");
  const d = editor(ctx, original ? "编辑稿件" : "起草作品",
    ctx.brand.name + (topic ? " · 选题已采纳" : share ? " · 从其他品牌共享的版本改写" : " · 每次保存都会保留历史版本"),
    "保存稿件", async state => {
      const draft = read();
      check(draft.sourcePaths.every(p => ownSource(ctx, ctx.brand, p)), "请取消不可用的参考笔记。");
      check(draft.assetPaths.every(p => mediaAvailable(ctx, p, shareIds)), "请取消不可用的素材。");
      await ctx.write(next => saveWork(next, draft), state);
      ctx.go("studio");
    });
  d.node.classList.add("hs-wide");
  const grid = el(d.body, "div", "hs-grid");
  const title = ctx.input(grid, "作品标题", seed.title || "", { required: true, maxLength: 200 });
  const active = ctx.accounts.filter(a => a.active);
  const account = ctx.select(grid, "写作参考账号", original?.targetId || ctx.accountId || "",
    [["", "通用原稿"], ...active.map(a => [a.id, a.platform + " · " + a.name])]);
  const body = ctx.input(d.body, "正文 / 视频脚本", seed.body || "", {
    type: "textarea", rows: 10, placeholder: "写下正文，或列出演示步骤、镜头与口播要点。"
  });
  const words = el(d.body, "div", "hs-split");
  const count = el(words, "small", "hs-muted");
  const recount = () => { count.textContent = body.value.length + " 字 · 本次修改尚未保存"; };
  body.oninput = recount;
  count.textContent = body.value.length + " 字";
  if (revoked(ctx.state, { ...seed, brandId: ctx.brandId, shareIds })) el(d.body, "div", "hs-note", "来源已撤回。可以保留改写稿，停止 AI 取材，发稿前须重新核对。");
  const paths = ctx.app.vault.getMarkdownFiles().filter(f => ownSource(ctx, ctx.brand, f.path)).map(f => f.path);
  const notes = sheetList(ctx, d.body, "本次 AI 参考笔记", paths, sourcePaths, 10);
  const files = ctx.app.vault.getFiles().filter(f => mediaAvailable(ctx, f.path, shareIds)).map(f => f.path);
  const assets = sheetList(ctx, d.body, "图片、音频与视频", files, seed.assetPaths, 60);
  const read = () => ({
    ...original, id, brandId: ctx.brandId, topicId: topic?.id || work?.topicId || "",
    title: title.value.trim(), body: body.value, targetId: account.value, originPaths: share ? [] : seed.originPaths || [], sourcePaths: notes(), assetPaths: assets(), shareIds
  });
  ctx.btn(words, "AI 创作预览", async () => {
    const draft = read();
    const result = await generateDraft(ctx, draft, active.find(a => a.id === account.value));
    if (!result || !d.node.isConnected) return;
    const preview = ctx.dialog("AI 建议稿", "仅在采用后更新本次编辑内容，保存后才会生成新版本。");
    el(preview.body, "div", "hs-prose", result);
    const apply = append => {
      body.value = append && body.value ? body.value + "\n\n" + result : result;
      body.dispatchEvent(new d.node.ownerDocument.defaultView.Event("input", { bubbles: true }));
      preview.close();
    };
    ctx.btn(preview.footer, "保留原稿", preview.close);
    ctx.btn(preview.footer, "追加", () => apply(true));
    ctx.btn(preview.footer, "采用", () => apply(false), "primary");
  });
  title.focus();
}

function shareDialog(ctx, work) {
  const targets = ctx.state.brands.filter(b => b.id !== work.brandId);
  check(targets.length, "请先在品牌管理中创建另一个品牌。");
  check(work.body.trim() || work.assetPaths?.length, "请先添加正文或素材。");
  const d = editor(ctx, "按需共享", "只共享所选的当前版本。来源笔记、内部批注和运营指标不会随之共享。", "确认共享", async state => {
    check(permittedRefs(ctx, work), "来源不可用，请检查资料权限。");
    await ctx.write(next => shareWork(next, ctx.brandId, work.id, target.value, {
      body: parts.value !== "assets", assets: parts.value !== "body"
    }), state);
  });
  const target = ctx.select(d.body, "接收品牌", targets[0].id, targets.map(b => [b.id, b.name]));
  const choices = [];
  if (work.body) choices.push(["body", "标题与正文"]);
  if (work.assetPaths.length) choices.push(["assets", "标题与素材"]);
  if (choices.length === 2) choices.push(["both", "标题、正文和素材"]);
  const parts = ctx.select(d.body, "共享范围", choices[0]?.[0], choices);
  el(d.body, "div", "hs-prose", work.title);
}

function renderStudio(ctx, root) {
  const actions = header(root, "创作工作台", "一份原稿可以改写为不同作品，也可以直接分发到多个账号。");
  ctx.btn(actions, "从选题起草", () => ctx.go("topics"));
  ctx.btn(actions, "新建稿件", () => workDialog(ctx), "primary");
  const state = ctx.state;
  const works = state.works.filter(w => w.brandId === ctx.brandId && !w.imported).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const inbound = state.shares.filter(s => s.targetBrandId === ctx.brandId && !s.revoked && permittedRefs(ctx, s));
  if (inbound.length) {
    const box = el(root, "div", "hs-panel");
    el(box, "h4", "hs-kicker", "收到的共享");
    for (const share of inbound) {
      const brand = state.brands.find(b => b.id === share.brandId);
      const original = mine(state.works, share.brandId, share.workId);
      if (!original || !permittedRefs(ctx, original)) continue;
      const group = item(box, share.title, brand.name + (share.versionId !== original.versionId ? " · 原稿已更新，当前为已共享版本" : " · 已共享版本"));
      ctx.btn(group, "改写成新稿", () => workDialog(ctx, { share }));
    }
  }
  if (!works.length) empty(root, "在这里整理脚本、关联素材，或从已采纳的选题开始写作。");
  for (const work of works) {
    const box = el(root, "article", "hs-panel hs-stack");
    const pubs = state.publications.filter(p => p.workId === work.id && p.status !== "cancelled");
    const buttons = header(box, work.title, [stampDay(work.updatedAt), work.assetPaths.length + " 个素材", pubs.length + " 条发布安排"].join(" · "));
    ctx.btn(buttons, "编辑", () => workDialog(ctx, { work }));
    ctx.btn(buttons, "安排发布", () => planDialog(ctx, work), "primary");
    if (revoked(state, work)) el(box, "div", "hs-note", "来源共享已撤回，发布前请重新复核。");
    el(box, "div", "hs-excerpt", cleanSourceText(work.body).slice(0, 240) || "暂无正文");
    const tools = el(box, "div", "hs-row");
    ctx.btn(tools, "另存版本", () => workDialog(ctx, { work, copy: true }), "quiet");
    if (!work.shareIds?.length && (work.body || work.assetPaths?.length)) ctx.btn(tools, "跨品牌共享", () => shareDialog(ctx, work), "quiet");
    for (const pub of pubs) {
      const account = ctx.accounts.find(a => a.id === pub.accountId);
      ctx.btn(tools, pub.platform + " · " + (account?.name || "原账号") + " · " + pub.title, () => ctx.go("publish", pub.id), "quiet");
    }
    for (const share of state.shares.filter(s => s.workId === work.id && !s.revoked)) {
      const name = state.brands.find(b => b.id === share.targetBrandId)?.name;
      ctx.btn(tools, "撤回对「" + name + "」的共享", async () => {
        if (await ctx.confirm("撤回共享？", "对方已写好的稿件会保留，尚未提交的发布安排必须重新确认。", "撤回共享")) {
          await ctx.write(s => revokeShare(s, ctx.brandId, share.id), state);
        }
      }, "danger");
    }
  }
  const focused = mine(works, ctx.brandId, ctx.focusId);
  if (focused) workDialog(ctx, { work: focused });
}

function stampDay(iso) { return new Date(iso).toLocaleDateString("zh-CN"); }

module.exports = { renderTopics, renderStudio, topicDialog, workDialog };
