const { SOURCES } = require("./helm-trends.js");
const { canonicalNewsLink } = require("./helm-trend-sources.js");
const { validTrendFolder } = require("./helm-trend-archive.js");
const { visibleNote } = require("./helm-desk-model.js");
const { btn, mini, icon, escape, time, empty } = require("./helm-desk-ui.js");
const { setHtml } = require("./dom-utils.js");

function previewLink(source, id, title) {
  const label = escape(title);
  if (typeof id !== "string") return label;
  let url;
  if (source === "ai" && /^\d{4}\.\d{4,5}(?:v\d+)?$/.test(id)) url = "https://huggingface.co/papers/" + id;
  if (source === "ai" && id.startsWith("event:")) {
    const candidate = "https://" + id.slice("event:".length);
    if (canonicalNewsLink({ id, url: candidate })) url = candidate;
  }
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
  const path = (source === "low" ? service.low.snapshot : service.state[source])?.path || "";
  const dir = service.directory(source);
  if (!service.bound(source) || !validTrendFolder(desk.plugin, dir) ||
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
  const dir = desk.plugin.trends.directory(source);
  if (!validTrendFolder(desk.plugin, dir)) return desk.toast("归档目录不可用");
  const mod = desk.view.moduleForFolder(dir);
  if (!mod) return desk.toast("首次更新后可查看历史日报");
  desk.close();
  desk.view.go(mod.id || mod.module || mod.name);
}

function showReports(desk) {
  const service = desk.plugin.trends;
  const { state, busy, errors = {} } = service;
  const ready = SOURCES.some((key) => service.bound(key));
  const title = '<div class="trendHead"><span>' + (ready ? state.auto ? "每日自动归档" : "手动更新" : "尚未选择归档位置") + "</span>" +
    mini("trendSetup", "归档设置") +
    (ready ? busy ? '<small role="status">' + escape(service.stage || "正在更新…") + '</small>' :
      mini("trendRefresh", "立即更新", "", "solid") : "") + "</div>";
  const sections = SOURCES.map((source) => {
    const snapshot = state[source];
    const title = source === "github" ? "GitHub 项目" : "AI 大事件与论文";
    if (!service.bound(source)) return '<section class="trendSection"><h3>' + title + '</h3>' +
      empty(service.directory(source) ? "原归档目录不可用，请重新绑定。" : "绑定后才能获取并保存此类日报。") +
      mini("trendSetup", "绑定或新建文件夹", source, "textGreen") + "</section>";
    const unit = source === "github" ? " 项" : " 条";
    const updated = snapshot ? escape(snapshot.day) + " " + time(snapshot.at) + " · " + snapshot.count + unit : "";
    const info = errors[source] ? '<p class="trendWarning">' + escape(errors[source]) + "</p>" : "";
    return '<section class="trendSection"><h3>' + icon(source === "github" ? "repository" : "spark") +
      title + "<small>" + updated + "</small></h3>" + info +
      (snapshot ? renderTakeaways(source, snapshot) + '<div class="formEnd">' +
        mini("trendHistory", "历史日报", source) +
        mini("trendOpen", "打开完整日报 ↗", source, "textGreen") + "</div>" :
        empty(source === "github" ? "更新后可查看 GitHub 热门项目的用途和取舍。" : "更新后可查看行业动态、重要发布和精选论文。")) + "</section>";
  });
  const body = '<div class="trendHub">' + title + sections.join("") +
    (service.configError ? empty(service.configError) : "") + "</div>";
  const current = desk.$("modalContent");
  if (desk.dialog.open && current.querySelector(".trendHub")) {
    const top = current.scrollTop;
    setHtml(current, body);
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
    desk.toast(summary + (saved.length < SOURCES.filter((key) => service.bound(key)).length ? "，未更新的来源保留上期内容" : ""));
  });
}

async function setupReports(desk, source = "") {
  const service = desk.plugin.trends;
  if (service.configError) return desk.toast(service.configError);
  if (source === "low" || SOURCES.includes(source)) {
    await desk.plugin.ensureModuleFolder(source, true);
  } else await desk.plugin.openFolderBindings(true);
  if (desk.active) desk.board();
}

module.exports = { openReport, openHistory, showReports, setupReports, updateReports };
