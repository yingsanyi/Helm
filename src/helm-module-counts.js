const { visibleNote } = require("./helm-desk-model.js");
const { folderNode, treeFolders } = require("./helm-vault-tree.js");

const BATCH_SIZE = 50;
const number = new Intl.NumberFormat("zh-CN");
const names = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

// The shelf defines the modules, including empty folders. Each visible note
// belongs to exactly one top-level folder regardless of depth or modification date.
function moduleCounts(view) {
  const groups = new Map();
  const notes = new Map();
  const allowed = new Map();
  for (const folder of treeFolders(view, "")) {
    const label = view.moduleForFolder?.(folder.path)?.name || folder.name;
    groups.set(folder.path, { path: folder.path, label, notes: new Map() });
  }
  for (const file of view.vaultFiles()) {
    if (!file || notes.has(file.path) || !visibleNote(view.plugin, file)) continue;
    const path = file.path;
    const slash = path.lastIndexOf("/");
    if (slash !== -1) {
      const parent = path.slice(0, slash);
      if (!allowed.has(parent)) allowed.set(parent, !!folderNode(view, parent));
      if (!allowed.get(parent)) continue;
    } else if (!groups.has("")) {
      groups.set("", { path: "", label: "收集箱", notes: new Map() });
    }
    const group = groups.get(slash === -1 ? "" : path.slice(0, path.indexOf("/")));
    if (!group) continue;
    const note = { path, title: file.basename || file.name };
    group.notes.set(path, note);
    notes.set(path, note);
  }
  const rows = [...groups.values()].sort((a, b) => b.notes.size - a.notes.size);
  return { rows, notes };
}

function bars(data, selection, limit) {
  // This renderer can itself be called from helm-desk-ui's paper renderer.
  const { escape } = require("./helm-desk-ui.js");
  const max = data.rows[0]?.notes.size || 0;
  const content = data.rows.slice(0, limit).map(({ label, path, notes }) => {
    const key = JSON.stringify([path]);
    const value = number.format(notes.size);
    const width = max ? (100 * notes.size / max).toFixed(3) : "0";
    const hint = escape((path || "收集箱 · 仓库根目录") + " · " + value + " 篇");
    const pressed = selection == null ? "" : ' aria-pressed="' + (key === selection) + '"';
    return `<button type="button" class="moduleBar" data-action="moduleDetail" data-id="${escape(key)}" title="${hint}" aria-label="${hint}"${pressed}>
      <span class="moduleName">${escape(label)}</span>
      <span class="moduleTrack" aria-hidden="true"><i style="width:${width}%"></i></span>
      <span class="moduleAmount">${value}</span></button>`;
  }).join("");
  return '<div class="moduleBars">' + (content || '<p class="moduleBlank">书架暂无笔记</p>') + "</div>";
}

function modulePreview(data) {
  const { btn, icon } = require("./helm-desk-ui.js");
  const head = btn("moduleDetail", '<span>模块分布</span>' + icon("expandMap") +
    '<small>共 ' + number.format(data.notes.size) + " 篇</small>", "", "moduleHead", "查看全部模块和笔记");
  const more = data.rows.length > 4 ? btn("moduleDetail", "查看全部 " + data.rows.length + " 项 ↗", "", "moduleExpand") : "";
  return head + bars(data, null, 4) + more;
}

function moduleCard(data, size) {
  const { btn } = require("./helm-desk-ui.js");
  const footer = '<span>含子目录</span>' + btn("moduleDetail", "全部模块 ↗", "", "textGreen");
  if (!data) return ["", '<p class="emptyMsg">正在读取书架…</p>', footer];
  const status = btn("moduleDetail", "共 " + number.format(data.notes.size) + " 篇", "", "counter", "查看全部笔记");
  const count = size === "S" ? 3 : size === "L" ? 5 : 4;
  return [status, '<div class="modulePaper">' + bars(data, null, count) + "</div>", footer];
}

function moduleDetail(data, selection = "", limit = BATCH_SIZE) {
  const { btn, escape, icon } = require("./helm-desk-ui.js");
  const row = selection && data.rows.find((item) => JSON.stringify([item.path]) === selection);
  const title = selection ? row?.label || "目录已变更" : "全部笔记";
  const notes = selection ? row?.notes : data.notes;
  const items = notes ? [...notes.values()].sort((a, b) => names.compare(a.title, b.title) || names.compare(a.path, b.path)) : [];
  const list = items.slice(0, limit).map(({ path, title }) => btn("open",
    icon("file") + "<span>" + escape(title) + "<small>" + escape(path) + "</small></span>",
    path, "moduleNote", path)).join("");
  return '<div class="moduleDetailView">' + bars(data, selection, data.rows.length) +
    '<div class="moduleSummary"><strong>' + escape(title) + " · " + number.format(items.length) + " 篇</strong>" +
    (selection ? btn("moduleReset", "查看全部", "", "moduleReset") : "") + "</div>" +
    '<div class="moduleNoteList">' + (list || '<p class="moduleBlank">暂无可见笔记</p>') +
    (items.length > limit ? btn("moduleMore", "显示更多笔记", "", "moduleMore") : "") + "</div>" +
    '<p class="moduleHint">按顶层文件夹统计可见的 Markdown 笔记，含子目录。根目录笔记归入收集箱。</p></div>';
}

module.exports = { moduleCounts, modulePreview, moduleCard, moduleDetail, BATCH_SIZE };
