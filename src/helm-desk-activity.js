const { localDay, visibleNote } = require("./helm-desk-model.js");
const { folderNode, treeFolders } = require("./helm-vault-tree.js");
const { btn, escape, icon, time } = require("./helm-desk-ui.js");

const pad = (n) => String(n).padStart(2, "0");
const periods = ["week", "today"];
const BATCH_SIZE = 50;
const heat = (n) => n >= 5 ? 4 : n >= 3 ? 3 : n;

function columns(range, now) {
  const today = localDay(now);
  if (range === "today") {
    const hour = new Date(now).getHours();
    return Array.from({ length: 6 }, (_, i) => ({
      key: today + "T" + pad(i * 4), short: pad(i * 4),
      label: pad(i * 4) + ":00–" + pad(i * 4 + 4) + ":00",
      current: i === Math.floor(hour / 4), future: i * 4 > hour
    }));
  }
  return Array.from({ length: 7 }, (_, i) => {
    const key = localDay(now, i - 6);
    const date = new Date(key + "T12:00:00");
    const weekday = "日一二三四五六"[date.getDay()];
    return {
      key, short: i === 6 ? "今" : weekday, current: i === 6,
      label: (date.getMonth() + 1) + "月" + date.getDate() + "日 周" + weekday
    };
  });
}

// A snapshot of existing records, never a second log of visits or autosaves.
// Map by path at each level: a note can appear on two days but counts once
// in the period total. Use local dates so DST and midnight follow the vault.
function activityMap(view, state, range = "week", now = Date.now()) {
  const axis = columns(range, now);
  const start = new Date(axis[0].key.slice(0, 10) + "T00:00:00").getTime();
  const inRange = (at) => Number.isFinite(at) && at >= start && at <= now;
  const events = new Map();
  for (const event of [...(state.events || []), ...(state.recent || [])]) {
    if (!event.path || !inRange(event.at)) continue;
    if (!events.has(event.path)) events.set(event.path, []);
    events.get(event.path).push(event);
  }
  const folders = new Map();
  const notes = new Map();
  const allowed = new Map();
  function rowFor(path) {
    if (!folders.has(path)) {
      const label = path ? view.moduleForFolder?.(path)?.name || path : "根目录";
      folders.set(path, { path, label, notes: new Map(), cells: axis.map(() => new Map()) });
    }
    return folders.get(path);
  }
  for (const folder of treeFolders(view, "")) rowFor(folder.path);
  for (const file of view.vaultFiles()) {
    const modified = file.stat?.mtime;
    if (!inRange(modified) && !events.has(file.path)) continue;
    if (!visibleNote(view.plugin, file)) continue;
    if (view.app.metadataCache.getFileCache(file)?.frontmatter?.helm_trending === true) continue;
    const dir = file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")));
    if (dir && !allowed.has(dir)) allowed.set(dir, !!folderNode(view, dir));
    if (dir && !allowed.get(dir)) continue;
    const row = rowFor(dir.split("/")[0]);
    function add(at, source) {
      const day = localDay(at);
      const index = range === "today" ? Math.floor(new Date(at).getHours() / 4) : axis.findIndex((col) => col.key === day);
      if (!row.cells[index]) return;
      const record = { path: file.path, title: file.basename, at, source };
      for (const group of [row.cells[index], row.notes, notes]) {
        if (!group.has(file.path) || group.get(file.path).at < at) group.set(file.path, record);
      }
    }
    if (inRange(modified)) add(modified, "修改");
    for (const event of events.get(file.path) || []) {
      add(event.at, !event.type || event.type === "笔记" ? "打开" : "关联活动");
    }
  }
  const rows = [...folders.values()].sort((a, b) => b.notes.size - a.notes.size);
  return { range, axis, rows, notes };
}

function rangeSwitch(range) {
  return '<div class="inkSwitch" role="group" aria-label="统计时段">' +
    periods.map((id) => `<button type="button" data-action="inkRange" data-id="${id}" aria-pressed="${range === id}">${id === "week" ? "近7天" : "今日"}</button>`).join("") +
    "</div>";
}

function legend() {
  return '<span class="inkLegend" title="每格的笔记篇数：0、1、2、3–4、5 及以上">少' +
    [0, 1, 2, 3, 4].map((level) => `<i data-heat="${level}"></i>`).join("") + "多</span>";
}

function matrix(data, detail, selected = "") {
  const { axis, rows } = data;
  const header = '<div class="inkAxis"><span></span>' + axis.map((col) => {
    const label = detail && data.range === "week" ?
      '<span class="inkMonth">' + col.key.slice(5, 7) + '/</span>' + col.key.slice(8) : col.short;
    return `<span title="${col.label}" class="${col.current ? "inkNow" : ""}">${label}</span>`;
  }).join("") + "</div>";
  const body = (detail ? rows : rows.slice(0, 4)).map((row) => {
    const folder = JSON.stringify([row.path]);
    const name = btn("inkDetail", escape(row.label), folder, "inkFolder", (row.path || row.label) + " · " + row.notes.size + " 篇");
    const cells = row.cells.map((items, i) => {
      const col = axis[i];
      const count = items.size;
      const key = JSON.stringify([row.path, col.key]);
      const hint = escape(row.label + " · " + col.label + " · " + count + " 篇");
      if (col.future) return '<span class="inkCell future" aria-hidden="true"></span>';
      return `<button type="button" class="inkCell" data-heat="${heat(count)}" data-action="inkDetail" data-id="${escape(key)}" aria-label="${hint}"${detail ? ' title="' + hint + '"' : ""} aria-pressed="${selected === key}"${count ? "" : " disabled"}>${detail && count ? (count > 999 ? "999+" : count) : ""}</button>`;
    }).join("");
    return '<div class="inkRow">' + name + cells + "</div>";
  }).join("");
  return `<div class="inkMatrix" style="--ink-cols:${axis.length}">${header}${body || '<p class="inkEmpty">暂无可见笔记</p>'}</div>`;
}

function activityPreview(data) {
  const title = btn("inkDetail", "书架足迹" + icon("expandMap"), "", "inkTitle", "展开书架足迹");
  return '<div class="inkHeading">' + title + rangeSwitch(data.range) + "</div>" +
    matrix(data, false) +
    '<div class="inkCaption">' +
    btn("inkDetail", `<b>${data.notes.size}</b> 篇活跃笔记`, "", "inkTotal", "查看全部文件夹和笔记") +
    legend() + '</div><div class="inkReadout" hidden><span></span><b></b></div>';
}

function activityDetail(data, selection = "", limit = BATCH_SIZE) {
  let group = data.notes;
  let title = "全部书架";
  if (selection) {
    const [path, key] = JSON.parse(selection);
    const row = data.rows.find((item) => item.path === path);
    const i = data.axis.findIndex((col) => col.key === key);
    if (path === null && i !== -1 && !data.axis[i].future) {
      group = new Map();
      for (const folder of data.rows) {
        for (const [filePath, record] of folder.cells[i]) group.set(filePath, record);
      }
      title = "全部书架 · " + data.axis[i].label;
    } else if (row && (!key || i !== -1)) {
      group = key ? row.cells[i] : row.notes;
      title = row.label + (key ? " · " + data.axis[i].label : "");
    } else selection = "";
  }
  const items = [...group.values()].sort((a, b) => b.at - a.at);
  const list = items.slice(0, limit).map((item) => {
    const when = localDay(item.at).slice(5).replace("-", "/") + " " + time(item.at);
    return btn("open", icon("file") + `<span>${escape(item.title)}<small>${escape(item.path)}</small></span>` +
      `<small>${item.source} · ${when}</small>`, item.path, "inkNote", item.path);
  }).join("");
  return '<div class="inkDetailView"><div class="inkHeading">' + rangeSwitch(data.range) + legend() + "</div>" +
    matrix(data, true, selection) +
    '<div class="inkSummary"><strong>' + escape(title) + " · " + items.length + " 篇</strong>" +
    (selection ? btn("inkReset", "查看全部", "", "inkReset") : "") + "</div>" +
    '<div class="inkList">' + (list || '<p class="inkEmpty">这个时段暂无笔记活动</p>') +
    (items.length > limit ? btn("inkMore", "显示更多笔记", "", "inkMore") : "") + "</div>" +
    '<p class="inkHelp">按顶层文件夹归集，含子目录。每格按笔记去重，依据最近一次修改时间和 Helm 已有的打开、阅读等关联记录。' +
    (data.range === "today" ? "每列为当地时间起算的 4 小时。" : "") + "仅展示可见 Markdown 笔记，无法还原所有历史编辑。</p></div>";
}

function bindActivityPreview(map) {
  function inspect(target) {
    const cell = target?.closest("button.inkCell");
    const readout = map.querySelector(".inkReadout");
    if (!readout) return;
    map.querySelector(".inkColumn")?.classList.remove("inkColumn");
    readout.hidden = !cell;
    map.querySelector(".inkCaption").hidden = !!cell;
    if (!cell) return;
    readout.firstElementChild.textContent = cell.parentElement.firstElementChild.textContent;
    readout.lastElementChild.textContent = cell.getAttribute("aria-label").slice(readout.firstElementChild.textContent.length);
    const index = [...cell.parentElement.children].indexOf(cell);
    map.querySelector(".inkAxis").children[index]?.classList.add("inkColumn");
  }
  map.addEventListener("mouseover", (event) => inspect(event.target));
  map.addEventListener("focusin", (event) => inspect(event.target));
  map.addEventListener("mouseleave", () => inspect(null));
  map.addEventListener("focusout", () => inspect(null));
}

module.exports = { activityMap, activityPreview, activityDetail, bindActivityPreview, BATCH_SIZE };
