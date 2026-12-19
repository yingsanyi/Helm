const { SOURCES, NAMES } = require("./helm-trends.js");
const { LOW_NAME } = require("./helm-low-brief.js");
const { showLow, refreshLow } = require("./helm-low-ui.js");
const { hasTrendModel } = require("./helm-trend-digest.js");
const { validTrendFolder } = require("./helm-trend-archive.js");
const { folderOptions } = require("./helm-vault-tree.js");
const { visibleNote } = require("./helm-desk-model.js");
const { btn, mini, icon, escape, time, empty } = require("./helm-desk-ui.js");

function previewLink(source, id, title) {
  const label = escape(title);
  if (typeof id !== "string") return label;
  let url;
  if (source === "ai" && /^\d{4}\.\d{4,5}(?:v\d+)?$/.test(id)) url = "https://huggingface.co/papers/" + id;
  if (source === "github" && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(id) && !/\/\.+$/.test(id)) {
    url = "https://github.com/" + id;
  }
  return url ? `<a target="_blank" rel="noopener noreferrer" href="${url}" title="打开原文 · ${escape(id)}">${label}</a>` : label;
}

function renderTakeaways(source, snapshot) {
  if (!snapshot) return "";
  const { digest, overview } = snapshot;
  if (!overview?.lead) return empty("这份旧日报还没有中文导读。点「立即更新」获取最新要点。");
  const highlights = (overview.insights || []).map((insight) => {
    const links = insight.ids.map((id) => {
      const title = digest?.items?.find((item) => item.id === id)?.headline;
      return previewLink(source, id, title || id);
    });
    return '<div class="trendInsight"><p>' + escape(insight.text) + '</p><div class="trendEvidence">' +
      links.join('<span aria-hidden="true"> · </span>') + "</div></div>";
  }).join("");
  const covered = digest?.items?.length || 0;
  const partial = covered === snapshot.count ? "" : empty(covered ?
    "已生成 " + covered + " 条中文解读，剩余条目保留原文。" : "当前展示本地统计。开启画布模型并刷新可获取详细解读。");
  return '<p class="trendLead">' + escape(overview.lead) + "</p>" + highlights + partial;
}

function openReport(desk, source) {
  const service = desk.plugin.trends;
  const { folder } = service.state;
  const path = (source === "low" ? service.low.snapshot : service.state[source])?.path || "";
  const dir = folder + "/" + (source === "low" ? LOW_NAME : NAMES[source]);
  if (!folder || (!SOURCES.includes(source) && source !== "low") || !validTrendFolder(desk.plugin, dir) ||
      !path.startsWith(dir + "/") || !/^\d{4}-\d\d-\d\d(?: \(\d+\))?\.md$/.test(path.slice(dir.length + 1))) {
    return desk.toast("原归档位置已变化，请检查日报设置。");
  }
  const file = desk.app.vault.getAbstractFileByPath(path);
  if (!visibleNote(desk.plugin, file)) return desk.toast("日报尚未索引或已移动，请稍后再试。");
  if (source === "low") {
    const meta = desk.app.metadataCache.getFileCache(file)?.frontmatter;
    if (meta?.helm_trending !== true || meta.source !== "low") return desk.toast("低空归档标记已改变，请检查原文件。");
  }
  desk.close();
  desk.view.openEmbeddedNote(file, { viewMode: "read" });
}

function openHistory(desk, source) {
  if (!SOURCES.includes(source) && source !== "low") return;
  const dir = desk.plugin.trends.state.folder + "/" + (source === "low" ? LOW_NAME : NAMES[source]);
  if (!validTrendFolder(desk.plugin, dir)) return desk.toast("归档目录不可用");
  const mod = desk.view.moduleForFolder(dir);
  if (!mod) return desk.toast("首次更新后可查看历史日报");
  desk.close();
  desk.view.go(mod.id || mod.module || mod.name);
}

function showReports(desk) {
  const service = desk.plugin.trends;
  const { state, busy, errors = {} } = service;
  const title = '<div class="trendHead"><span>' + escape(state.folder || "尚未选择归档位置") + "</span>" +
    mini("trendSetup", "归档设置") +
    (state.folder ? busy ? '<small role="status">' + escape(service.stage || "正在更新…") + '</small>' :
      mini("trendRefresh", "立即更新", "", "solid") : "") + "</div>";
  const sections = SOURCES.map((source) => {
    const snapshot = state[source];
    const title = source === "github" ? "GitHub 项目" : "AI 论文";
    const unit = source === "github" ? " 项" : " 篇";
    const updated = snapshot ? escape(snapshot.day) + " " + time(snapshot.at) + " · " + snapshot.count + unit : "";
    const info = errors[source] ? '<p class="trendWarning">' + escape(errors[source]) + "</p>" : "";
    return '<section class="trendSection"><h3>' + icon(source === "github" ? "repository" : "spark") +
      title + "<small>" + updated + "</small></h3>" + info +
      (snapshot ? renderTakeaways(source, snapshot) + '<div class="formEnd">' +
        mini("trendHistory", "历史日报", source) +
        mini("trendOpen", "打开完整日报 ↗", source, "textGreen") + "</div>" :
        empty(source === "github" ? "更新后可查看 GitHub 热门项目的用途和取舍。" : "更新后可查看热门论文的研究方法和主要发现。")) + "</section>";
  });
  const body = '<div class="trendHub">' + title + sections.join("") +
    (service.configError ? empty(service.configError) : "") + "</div>";
  const current = desk.$("modalContent");
  if (desk.dialog.open && current.querySelector(".trendHub")) {
    const top = current.scrollTop;
    current.innerHTML = body;
    current.scrollTop = top;
  } else desk.modal("趋势日报 · 中文导读", body, true);
}

function updateReports(desk) {
  const service = desk.plugin.trends;
  if (service.busy) return;
  void desk.run(async () => {
    const results = await service.refresh(true);
    if (!desk.active || !results) return;
    const saved = Object.values(results);
    const added = saved.reduce((n, item) => n + item.added, 0);
    const updated = saved.reduce((n, item) => n + item.updated, 0);
    const summary = saved.length ? "新增 " + added + " 项 · 更新 " + updated + " 项" : "本次未能更新";
    desk.toast(summary + (saved.length < 2 ? "，未更新的来源保留上期内容" : ""));
  });
}

function setupReports(desk, fromLow = false) {
  const service = desk.plugin.trends;
  const { folder, auto } = service.state;
  if (service.busy || service.low?.busy) return desk.toast("正在更新，请稍后设置");
  if (service.configError) return desk.toast(service.configError);
  const options = folderOptions(desk.view).filter((f) => f.path && validTrendFolder(desk.plugin, f.path));
  const suggestion = options.some((f) => f.path === "Daily") ? "Daily/趋势日报" : "趋势日报";
  const existing = [folder, suggestion, "趋势日报"].find((path) => options.some((f) => f.path === path));
  const choices = options.map((item) => `<option value="${escape(item.path)}"${item.path === existing ? " selected" : ""}>${escape(item.label)}</option>`);
  const el = desk.form("趋势日报 · 归档设置",
    '<label class="field">保存位置<select name="folder"><option value="">＋ 新建文件夹…</option>' + choices.join("") +
    '</select></label><label class="field" data-new-folder>新文件夹路径<input name="trendPath" value="' + escape(suggestion) + '" autocomplete="off"></label>' +
    '<p class="trendHint" data-example></p><label class="trendAuto"><input type="checkbox" name="auto"' +
    (folder && !auto ? "" : " checked") + '>自动更新趋势日报与低空前沿</label>' +
    '<p class="trendHint">Obsidian 运行时，榜单每日更新，低空前沿每日首次启动及约每 6 小时检查一次。按本地日期归档，更换目录不会移动旧文件。</p>' +
    '<label class="trendAuto"><input type="checkbox" name="summarize"' +
    (service.state.summarize === true ? " checked" : "") + '>用画布模型生成全部中文要点</label>' +
    '<p class="trendHint">' + (hasTrendModel(desk.plugin) ? "" : "当前画布模型不可用。") +
    "只发送公开榜单和低空资讯的编号、标题和摘要，不发送私人笔记或批注。模型调用可能产生费用，未变化的摘要会复用。关闭或调用失败时提供本地统计或主题分类。</p>",
    async (v) => {
      await service.configure(v.folder || v.trendPath, !!v.auto, !v.folder, !!v.summarize);
      if (desk.active && el.isConnected) {
        if (fromLow) {
          showLow(desk);
          refreshLow(desk);
        } else {
          showReports(desk);
          updateReports(desk);
        }
      }
      return false;
    }, "保存并更新");
  const select = el.querySelector("select");
  const input = el.querySelector('[name="trendPath"]');
  function update() {
    el.querySelector("[data-new-folder]").hidden = !!select.value;
    input.required = !select.value;
    const dir = select.value || input.value.trim();
    el.querySelector("[data-example]").textContent = dir ?
      [NAMES.github, NAMES.ai, LOW_NAME].map((title) => dir + "/" + title + "/" + desk.day + ".md").join("\n") : "";
  }
  select.onchange = input.oninput = update;
  update();
}

module.exports = { openReport, openHistory, showReports, setupReports, updateReports };
