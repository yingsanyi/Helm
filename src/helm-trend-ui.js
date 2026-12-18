const { SOURCES, NAMES } = require("./helm-trends.js");
const { validTrendFolder } = require("./helm-trend-archive.js");
const { folderOptions } = require("./helm-vault-tree.js");
const { visibleNote } = require("./helm-desk-model.js");
const { btn, mini, icon, escape, time, empty } = require("./helm-desk-ui.js");

function previewLink(source, item) {
  const label = escape(item.title);
  const id = item.id;
  if (typeof id !== "string") return label;
  let url;
  if (source === "ai" && /^\d{4}\.\d{4,5}(?:v\d+)?$/.test(id)) url = "https://huggingface.co/papers/" + id;
  if (source === "github" && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(id) && !/\/\.+$/.test(id)) {
    url = "https://github.com/" + id;
  }
  return url ? `<a target="_blank" rel="noopener noreferrer" href="${url}">${label}</a>` : label;
}

function openReport(desk, source) {
  const service = desk.plugin.trends;
  const { folder } = service.state;
  const path = service.state[source]?.path || "";
  const dir = folder + "/" + NAMES[source];
  if (!SOURCES.includes(source) || !validTrendFolder(desk.plugin, dir) ||
      !path.startsWith(dir + "/") || !/^\d{4}-\d\d-\d\d(?: \(\d+\))?\.md$/.test(path.slice(dir.length + 1))) {
    return desk.toast("原归档位置已变化，请检查日报设置。");
  }
  const file = desk.app.vault.getAbstractFileByPath(path);
  if (!visibleNote(desk.plugin, file)) return desk.toast("日报尚未索引或已移动，请稍后再试。");
  desk.close();
  desk.view.openEmbeddedNote(file, { viewMode: "read" });
}

function openHistory(desk, source) {
  if (!SOURCES.includes(source)) return;
  const dir = desk.plugin.trends.state.folder + "/" + NAMES[source];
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
    (state.folder ? busy ? '<small role="status">正在更新…</small>' : mini("trendRefresh", "立即更新", "", "solid") : "") + "</div>";
  const sections = SOURCES.map((source) => {
    const snapshot = state[source];
    const origin = source === "github" ? "GitHub 今日热门项目" : "Hugging Face Daily Papers";
    const updated = snapshot ? escape(snapshot.day) + " " + time(snapshot.at) + " · " + snapshot.count + " 项" : "";
    const stories = snapshot?.preview?.map((item, i) =>
      '<li><b>0' + (i + 1) + "</b><span>" + previewLink(source, item) + "</span></li>"
    ).join("") || "";
    const info = errors[source] ? '<p class="trendWarning">' + escape(errors[source]) + "</p>" : "";
    return '<section class="trendSection"><h3>' + icon(source === "github" ? "repository" : "spark") +
      NAMES[source] + "<small>" + updated + "</small></h3>" +
      '<small>' + origin + "</small>" + info +
      (stories ? '<ol>' + stories + '</ol><div class="formEnd">' +
        mini("trendHistory", "历史日报", source) +
        mini("trendOpen", "打开完整日报 ↗", source, "textGreen") + "</div>" : "") + "</section>";
  });
  const body = '<div class="trendHub">' + title + sections.join("") +
    (service.configError ? empty(service.configError) : "") + "</div>";
  const current = desk.$("modalContent");
  if (desk.dialog.open && current.querySelector(".trendHub")) {
    const top = current.scrollTop;
    current.innerHTML = body;
    current.scrollTop = top;
  } else desk.modal("趋势日报", body, true);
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

function setupReports(desk) {
  const service = desk.plugin.trends;
  const { folder, auto } = service.state;
  if (service.busy) return desk.toast("正在更新，请稍后设置");
  if (service.configError) return desk.toast(service.configError);
  const options = folderOptions(desk.view).filter((f) => f.path && validTrendFolder(desk.plugin, f.path));
  const suggestion = options.some((f) => f.path === "Daily") ? "Daily/趋势日报" : "趋势日报";
  const existing = [folder, suggestion, "趋势日报"].find((path) => options.some((f) => f.path === path));
  const choices = options.map((item) => `<option value="${escape(item.path)}"${item.path === existing ? " selected" : ""}>${escape(item.label)}</option>`);
  const el = desk.form("趋势日报 · 归档设置",
    '<label class="field">保存位置<select name="folder"><option value="">＋ 新建文件夹…</option>' + choices.join("") +
    '</select></label><label class="field" data-new-folder>新文件夹路径<input name="trendPath" value="' + escape(suggestion) + '" autocomplete="off"></label>' +
    '<p class="trendHint" data-example></p><label class="trendAuto"><input type="checkbox" name="auto"' +
    (folder && !auto ? "" : " checked") + '>每天自动更新</label>' +
    '<p class="trendHint">Obsidian 运行时，按本地日期获取 GitHub 今日榜和 Hugging Face 热门论文。仅请求公开榜单，无需模型密钥。换目录不会移动以前的文件。</p>',
    async (v) => {
      await service.configure(v.folder || v.trendPath, !!v.auto, !v.folder);
      if (desk.active && el.isConnected) {
        showReports(desk);
        updateReports(desk);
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
      dir + "/GitHub Trending/" + desk.day + ".md\n" + dir + "/AI Trending/" + desk.day + ".md" : "";
  }
  select.onchange = input.oninput = update;
  update();
}

module.exports = { openReport, openHistory, showReports, setupReports, updateReports };
