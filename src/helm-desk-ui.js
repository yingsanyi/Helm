const { Art } = require("./helm-desk-art.js");
const { UNDATED } = require("./helm-tasks.js");
const { activityCard } = require("./helm-activity-card.js");
const { calendarCard } = require("./helm-calendar-card.js");
const { moduleCard } = require("./helm-module-counts.js");
const { signal, trendHeadlines, trendLabel } = require("./helm-trend-flow.js");
const { localDay, daysFrom, PHASES, readingWeek, CARDS } = require("./helm-desk-model.js");
const { isReviewDue } = require("./helm-investment-data.js");
const { icon } = Art;
const escape = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
  );
const span = (s) => "<span>" + escape(s) + "</span>";
const small = (s) => "<small>" + escape(s) + "</small>";
const progress = (n) =>
  '<i class="progress"><i style="width:' + Math.max(0, Math.min(100, Number(n) || 0)) + '%"></i></i>';
const color = (kind) =>
  ({ 科研: "#426e5b", 专注: "#ac6730", 工作: "#587a98", 阅读: "#976a47", 日常: "#9a829e", 灵感: "#a77a42" })[kind] ||
  "#548374";
function btn(action, label, key = "", cls = "", hint = "") {
  return `<button type="button" data-action="${escape(action)}" data-id="${escape(key)}" class="${escape(cls)}" ${hint ? 'title="' + escape(hint) + '" aria-label="' + escape(hint) + '"' : ""}>${label}</button>`;
}
const mini = (action, label, key, cls = "mini") => btn(action, escape(label), key, cls);
const square = (action, key, i, hint) => btn(action, icon(i), key, "square", hint);
const field = (key, title, value = "", type = "text", attrs = "required") =>
  `<label class="field">${escape(title)}${type === "textarea" ? `<textarea name="${key}" rows="4" ${attrs}>${escape(value)}</textarea>` : `<input name="${key}" type="${type}" value="${escape(value)}" ${attrs}>`}</label>`;
const select = (key, title, options, current) =>
  `<label class="field">${escape(title)}<select name="${key}">${options.map((t) => `<option${t === current ? " selected" : ""}>${escape(t)}</option>`).join("")}</select></label>`;
const row = (title, sub, actions) =>
  `<div class="dataLine"><div>${span(title)}${small(sub)}</div><div>${actions}</div></div>`;
const empty = (s) => '<p class="emptyMsg">' + escape(s) + "</p>";
const time = (ts) => new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const ago = (ts) => {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "刚刚";
  if (mins < 60) return mins + " 分钟前";
  if (mins < 1440) return Math.floor(mins / 60) + " 小时前";
  return localDay(ts).slice(5);
};
function deadline(p) {
  if (p.phase === 4) return "已完成";
  if (!p.deadline) return "未定日期";
  const n = daysFrom(p.deadline);
  return n < 0 ? "逾期 " + -n + " 天" : n === 0 ? "今天截止" : "剩 " + n + " 天";
}
function projectRow(d, p) {
  const title = d.title(p.path);
  return btn(
    "project",
    `<div class="projectName">${span(title)}<small class="${daysFrom(p.deadline) < 7 && p.phase !== 4 ? "soon" : ""}">${deadline(p)}</small></div>
  <div class="stageRow"><div class="steps">${PHASES.map((_, i) => '<i class="' + (i < p.phase ? "past" : i === p.phase ? "now" : "") + '"></i>').join("")}</div>${small(PHASES[p.phase])}</div>`,
    p.id,
    "project",
    "更新进度 · " + title
  );
}
function bookRow(d, b, i) {
  const title = b.title || d.title(b.path);
  return btn(
    "book",
    Art.cover(i) +
      `<div><div class="bookName">${span(title)}</div><div class="readValue">${small(b.kind)}<b>${escape(b.progress)}%</b></div>${progress(b.progress)}</div>`,
    b.id,
    "book",
    "阅读进度 · " + title
  );
}
function itemLabel(item) {
  return (item.text || "").replace(/\s+\^[\w-]+$/, "");
}
function taskButton(item, key) {
  return btn(
    "task",
    '<i class="tick">' + (item.done ? icon("check") : "") + "</i>" + span(itemLabel(item)),
    key,
    "task" + (item.done ? " done" : ""),
    (item.done ? "取消完成 " : "完成 ") + itemLabel(item)
  );
}
function taskDate(item, today) {
  if (item.day === UNDATED) return "无日期";
  if (item.day === today) return "";
  return item.day.slice(0, 4) === today.slice(0, 4) ? item.day.slice(5).replace("-", ".") : item.day;
}

function taskEntry(d, index) {
  const task = d.tasks[index];
  const date = taskDate(task, d.day);
  return '<div class="taskEntry">' + taskButton(task, index) +
    (date ? small(date) : "") + btn("hideTask", icon("eyeOff"), index, "taskHide", "隐藏待办 · " + itemLabel(task)) + "</div>";
}

function taskPager(page, pages, previous, next) {
  if (pages < 2) return "";
  const arrow = (back) => {
    const title = back ? "上一页" : "下一页";
    const disabled = back ? page === 0 : page === pages - 1;
    return `<button type="button" data-action="${back ? previous : next}" title="${title}" aria-label="${title}"${disabled ? " disabled" : ""}>${icon("down")}</button>`;
  };
  return '<div class="taskPager">' + arrow(true) + '<span aria-live="polite">' + (page + 1) + " / " + pages + "</span>" + arrow(false) + "</div>";
}

// Size from the actual paper body, in unscaled wall coordinates. The focus
// and feedback controls have their own slots, outside the paged checklist.
function taskWindow(d) {
  const { focus, taskBox: box } = d;
  const open = [], done = [];
  let count = 0;
  d.tasks.forEach((task, index) => {
    if (task.done) count++;
    if (focus?.path === d.doc.path && task.line === focus?.line && task.text === focus?.text) return;
    (task.done ? done : open).push(index);
  });
  const order = open.concat(done);
  const usable = box ? box.height - 34 - (focus ? 29 : 0) : 0;
  const rows = box ? Math.max(5, Math.min(12, Math.floor(usable / (box.font * 1.52)))) : 5;
  const columns = order.length > rows && box && box.width >= box.font * 31 ? 2 : 1;
  const limit = columns * rows;
  const pages = Math.max(1, Math.ceil(order.length / limit));
  const page = Math.min(pages - 1, Math.floor((d.taskOffset || 0) / limit));
  const indices = order.slice(page * limit, (page + 1) * limit);
  return { indices, total: order.length, count, page, pages, limit, columns, rows: Math.min(rows, order.length) };
}

function waitAdd(cls = "waitAdd") {
  return btn("addWait", icon("plus") + span("登记"), "", cls, "登记等待反馈");
}

function focusCard(d, state, size) {
  const { focus } = d;
  const { indices, total, count, page, pages, columns, rows } = taskWindow(d);
  const dense = total >= 3;
  const picker = d.brokenFocus ? "重新选择重点" : "选择今日重点";
  let status = d.plugin.moduleFolder?.("todo") === null ? btn("bindFolder", "绑定待办", "todo", "counter", "选择待办笔记的保存目录") :
    btn("tasks", count + " / " + d.tasks.length + icon("expandMap"), "", "counter taskAll", "查看全部 " + d.tasks.length + " 条待办");
  if (dense && !focus) {
    status = '<div class="focusTools">' + btn("choose", d.brokenFocus ? "重选重点" : "选重点", "", "focusChoose", picker) + status + "</div>";
  }
  let list = focus ?
    `<div class="chosen">${square("choose", "", "focus", "更换今日重点")}${taskButton(focus, "focus")}${square("open", focus.path, "edit", "打开原文")}</div>` :
    dense ? "" : mini("choose", picker, "", "mini pick-focus");
  const buttons = indices.map((i) => taskEntry(d, i)).join("");
  if (dense) {
    list += `<div class="taskQueue" role="group" aria-label="待办清单" style="--task-rows:${rows};--task-cols:${columns}">${buttons}</div>`;
  } else list += buttons || mini("addTask", "＋ 添加待办", "", "ghost");
  const pending = state.waiting.filter((w) => !w.closed).sort((a, b) => a.due.localeCompare(b.due));
  const wlist = pending.filter((w) => w.due <= d.day)
    .slice(0, 2)
    .map((w) => btn("wait", span(w.text) + small("已等 " + Math.max(0, -daysFrom(w.since)) + " 天"), w.id, "waiting"))
    .join("");
  const waitHead = btn("tasks", icon("hour") + "等待反馈" + (pending.length ? small(pending.length + " 项") : ""), "waiting", "waitHead");
  const hidden = d.hiddenTasks.length ? btn("tasks", icon("eyeOff") + d.hiddenTasks.length, "hidden", "hiddenCount",
    "查看已隐藏的 " + d.hiddenTasks.length + " 条待办") : "";
  const pager = taskPager(page, pages, "taskPrev", "taskNext");
  const feedback = size === "S" || total >= 5 ? "" : wlist || (d.idea ?
    mini("recall", "回看一条灵感 ↗", "", "ghost") : "");
  return [
    status,
    `<div class="taskList">${list}</div><div class="waitingBox"><div class="waitSummary">${waitHead}${waitAdd()}${hidden}${pager}</div>${feedback}</div>`,
    `<div class="time">${icon("timer")}<b id="timerText">25:00</b></div><div>${btn("start", "专注", "", "mini dark", "专注计时")}${square("reset", "", "reset", "重置计时")}</div>`
  ];
}
function swapTool(d, action, target) {
  return d.data.layout.some((item) => item.id === target) ? "" :
    square(action, "", "swap", "切换到" + CARDS[target].title);
}

function cardParts(d, id, size) {
  const state = d.data;
  const limit = size === "S" ? 1 : size === "L" ? 4 : 3;
  const idea = d.idea;
  switch (id) {
    case 1:
      return focusCard(d, state, size);
    case 2:
      return [
        square("projects", "", "grid", "查看项目看板"),
        state.projects
          .slice(0, limit)
          .map((p) => projectRow(d, p))
          .join("") || btn("addProject", icon("plus") + "关联项目笔记", "", "emptyAction"),
        (state.projects.length ? btn("progress", icon("plus") + "记进展") :
          btn("researchNote", icon("plus") + "新建科研笔记")) + mini("projects", "项目看板", "", "textGreen")
      ];
    case 3:
      return trendCard(d);
    case 7: {
      const week = readingWeek(state);
      return [
        '<div class="recentTools">' + btn("books", state.books.length + " / 3", "", "counter", "管理在读文献") +
          swapTool(d, "trendSwap", 3) + "</div>",
        state.books
          .slice(0, Math.min(limit, 3))
          .map((b, i) => bookRow(d, b, i))
          .join("") || btn("addBook", icon("book") + "添加在读文献", "", "emptyAction"),
        btn(
          "readLog",
          icon("book") + "本周精读 " + week.count + " 篇" + (week.minutes ? " · " + week.minutes + " 分钟" : "")
        ) + mini("books", "管理文献", "", "textGreen")
      ];
    }
    case 4:
      return [
        idea ? small(idea.date.replaceAll("-", ".")) : d.plugin.moduleFolder?.("cards") === null ?
          btn("bindFolder", "绑定目录", "cards", "counter", "选择灵感与卡片的保存目录") : small(""),
        (idea
          ? btn("extend", escape(idea.text), idea.key, "quote") +
            `<div class="tags">${idea.tags
              .slice(0, 3)
              .map((t) => span("#" + t))
              .join("")}${mini("ideaOptions", "•••", idea.key, "ghost")}</div>`
          : btn("addIdea", icon("bulb") + "写下一个灵感", "", "emptyAction")) + Art.landscape,
        btn("extend", icon("edit") + "延伸笔记", idea?.key) +
          btn("shuffle", icon("reset") + "换一条", "", "textGreen")
      ];
    case 5:
      return lowCard(d);
    case 8: {
      const needsFolder = d.plugin.moduleFolder?.("finance") === null;
      const hint = needsFolder ? "绑定或新建理财目录" : isReviewDue(d.plugin) ? "有待复盘" : "解锁后查看财务概览";
      return [
        '<div class="recentTools">' + square("finance", "", needsFolder ? "folder" : "eyeOff", needsFolder ? hint : "解锁理财微瞰") +
          swapTool(d, "lowSwap", 5) + "</div>",
        btn(
          "finance",
          '<svg width="38" height="42" viewBox="0 0 38 42" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="6" y="17" width="26" height="21" rx="4"/><path d="M11 17V12a8 8 0 0116 0v5M19 25v6"/><circle cx="19" cy="25" r="1.7"/></svg><strong>投资手记</strong>' +
            small(hint),
          "",
          "vaultLock"
        ),
        btn("finance", icon("file") + "决策日记") + mini("finance", needsFolder ? "绑定目录" : "打开手记", "", "textGreen")
      ];
    }
    case 6:
      return moduleCard(d.moduleData, size);
    case 9:
      return calendarCard(d, size);
    case 11:
      return activityCard(d, size);
    case 12: {
      const summary = d.plugin?.social?.summary?.();
      if (!summary) return ["", btn("social", icon("folder") + "设置社媒运营", "", "emptyAction"), small("选题、发布与复盘")];
      const counters = [
        ["今日待发", summary.today, "cal", "#ac6730"],
        ["待确认选题", summary.topics, "bulb", "#426e5b"],
        ["待复盘", summary.review, "trends", "#587a98"]
      ];
      const lines = counters.map(([label, value, symbol, tone]) => {
        const glyph = size === "S" ? icon(symbol) :
          '<i class="fileIcon" style="--domain:' + tone + '">' + icon(symbol) + "</i>";
        return '<div class="recent" style="display:flex;align-items:center">' + glyph + span(label) +
          small(Number.isSafeInteger(value) && value >= 0 ? value : "—") + "</div>";
      });
      return [small("全部账号"), lines.join(""), mini("social", "进入运营中心 ↗", "", "textGreen")];
    }
    case 10:
      return [
        '<div class="recentTools">' + square("inkDetail", "", "heatmap", "书架足迹") +
          square("search", "", "search", "搜索笔记") + "</div>",
        state.recent
          .slice(0, size === "S" ? 2 : 4)
          .map((r) =>
            btn(
              "open",
              `<i class="fileIcon" style="--domain:#57806b">${icon("file")}</i>` +
                span(d.title(r.path)) +
                small(ago(r.at)),
              r.path,
              "recent",
              r.path
            )
          )
          .join("") || btn("search", icon("search") + "打开 Markdown 笔记", "", "emptyAction"),
        btn("morning", icon("template") + "晨间启动") + mini("templates", "从模板新建", "", "textGreen")
      ];
  }
}

function lowCard(d) {
  const service = d.plugin.trends;
  const low = service?.low;
  const ready = service?.bound?.("low") ?? !!service?.state?.folder;
  const data = ready ? low?.snapshot : null;
  const story = (channel, title, hint) => {
    const item = data?.[channel]?.[0];
    const date = item ? item.date.slice(5).replace("-", ".") : "";
    const headline = item?.headline || (low?.busy ? low.stage : !ready ? hint : "暂无更新，点击查看来源");
    return btn(ready ? "lowHub" : "trendSetup",
      '<span class="lowMeta">' + escape(title) + small(item?.kind) + '<time>' + escape(date) + '</time></span>' +
        '<span class="lowHeadline">' + escape(headline) + '</span>', ready ? channel : "low", "lowStory " + channel,
      item ? item.date + " · " + item.source + " · " + item.title : hint);
  };
  const status = !ready ? (service?.directory?.("low") ? "重新绑定" : "绑定目录") : low?.busy ? "更新中…" : low?.error ? "重试更新" :
    data && data.day !== d.day ? data.day.slice(5).replace("-", ".") + " 更新" : "更新";
  return [
    '<div class="recentTools">' + swapTool(d, "lowSwap", 8) + "</div>",
    '<div class="lowCard"><div class="lowScene" aria-hidden="true"></div>' +
      story("policy", "政策", "追踪低空政策与行业标准") +
      story("technology", "技术", "关注无人机研究与飞控进展") + "</div>",
    btn(ready ? "lowRefresh" : "trendSetup", icon(ready ? "reset" : "settings") + escape(status), "low") +
      mini("lowHub", "查看要点 ↗", "", "textGreen")
  ];
}

function trendCard(d) {
  const service = d.plugin.trends;
  const state = service?.state;
  const sources = [["github", "GitHub 项目", "repository"], ["ai", "AI 大事件", "spark"]];
  const rows = sources.map(([key, name, symbol]) => {
    const configured = service?.bound?.(key) ?? !!state?.folder;
    const snapshot = configured ? state?.[key] : null;
    const top = snapshot?.preview?.[0];
    const stat = top ? snapshot.count + (key === "github" ? " 项" : " 条") : "";
    const title = snapshot?.overview?.lead || (service?.busy ? service.stage || "正在获取…" : configured ?
      (top ? "打开日报查看资料，刷新可生成中文要点" : "打开日报查看更新") :
      key === "github" ? "探索热门开源项目" : "追踪 AI 行业动态与重要发布");
    const note = !configured ? (service?.directory?.(key) ? "重新绑定" : "绑定目录") : service?.errors?.[key] ? "未更新" : snapshot?.day && snapshot.day !== d.day ?
      snapshot.day.slice(5).replace("-", "/") : stat;
    const headlines = configured ? trendHeadlines(snapshot, title) : [title];
    const slides = headlines.map((text, i) =>
      '<span class="trendHeadline' + (i ? "" : " is-current") + '">' + escape(text) + "</span>"
    ).join("");
    return btn(!configured ? "trendSetup" : top ? "trendOpen" : "trendHub",
      '<span class="trendOrigin">' + icon(symbol) + escape(name) + small(note) + "</span>" +
      '<span class="trendWindow" aria-hidden="true">' + slides + "</span>", key, "trendSource " + key,
      trendLabel(key, title, !!top));
  });
  return [
    '<div class="recentTools">' +
      btn("trendPause", icon("pause") + icon("play"), "", "square trendPause", "暂停趋势动效") +
      swapTool(d, "trendSwap", 7) + "</div>",
    '<div class="trendStories">' + rows.join(signal) + "</div>",
    btn("trendSetup", icon("settings") + "归档设置") +
      mini("trendHub", service?.busy ? "更新中…" : "查看要点 ↗", "", "textGreen")
  ];
}

function paper(d, card, position) {
  const [status, body, foot] = cardParts(d, card.id, card.size);
  const { title, icon: symbol, tag } = CARDS[card.id];
  const zoom = btn("zoomPaper", icon(d.zoomedCard ? "restoreShelf" : "expandShelf"), card.id,
    "paperZoom", d.zoomedCard ? "返回全部挂卡" : "放大" + title);
  return `<div class="paperTop">${span("TAG-" + String(position).padStart(2, "0"))}${span(tag)}${zoom}</div><div class="cardTitle">${icon(symbol)}<h2>${title}</h2>${status}</div><div class="paperBody">${body}</div><footer>${foot}</footer>`;
}
function timeline(d, all = false) {
  let last = "";
  const result = [];
  const entries = d.data.events.slice(0, all ? 1200 : 12);
  if (all) {
    for (const [date, value] of Object.entries(d.data.energy)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isInteger(value) || value < 1 || value > 5) continue;
      entries.push({ text: "当天精力 " + value + " / 5", type: "精力", at: Date.parse(date + "T00:00:00") });
    }
  }
  entries.sort((a, b) => b.at - a.at);
  for (const e of entries) {
    const day = localDay(e.at);
    if (last !== day) {
      if (last) result.push("</div>");
      result.push(
        "<h4>" +
          (day === d.day ? "今天" : day === localDay(Date.now(), -1) ? "昨天" : day) +
          "</h4><div class='eventGroup'>"
      );
      last = day;
    }
    const title = e.text + (e.path ? " · " + d.title(e.path) : "");
    const text = e.path ? btn("open", escape(title), e.path, "eventLink") : escape(title);
    result.push(
      `<div class="event"><i class="dot" style="--dot:${color(e.type)}"></i><time>${e.type === "精力" ? "精力记录" : time(e.at)}</time><div>${text}</div></div>`
    );
  }
  return result.length ? result.join("") + "</div>" : empty("写下一句，开始今天的记录");
}
module.exports = {
  icon,
  escape,
  span,
  small,
  btn,
  mini,
  square,
  field,
  select,
  row,
  empty,
  time,
  deadline,
  projectRow,
  bookRow,
  itemLabel,
  taskButton,
  taskWindow,
  taskPager,
  waitAdd,
  paper,
  timeline
};
