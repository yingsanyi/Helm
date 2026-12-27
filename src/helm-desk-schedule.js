const {
  TIMELINE_CATEGORIES, shiftDayKey, formatDayBanner, suggestNextTimeSlot, parseTimeToMinutes,
  addScheduleBlock, updateScheduleBlock, toggleScheduleBlock, deleteScheduleBlock, unscheduledTasks, scheduleTaskDay
} = require("./helm-timeline.js");
const { escape, field, row, empty, itemLabel } = require("./helm-desk-ui.js");

function button(action, label, index = "", cls = "mini") {
  return '<button type="button" class="' + cls + '" data-plan="' + action +
    '" data-index="' + index + '">' + escape(label) + "</button>";
}

function listBody(day, today, blocks, tasks, posts) {
  const date = formatDayBanner(day, new Date(today + "T12:00:00"));
  const done = blocks.filter((block) => block.done).length;
  const next = button("prev", "前一天") + button("next", "后一天");
  const todayBtn = day !== today ? button("today", "回到今天") : "";
  const list = blocks.map((block, i) => {
    const category = TIMELINE_CATEGORIES.find((c) => c.id === block.category)?.label;
    const time = block.startTime + (block.endTime ? " – " + block.endTime : "");
    return row(block.title, time + " · " + category + (block.done ? " · 已完成" : ""),
      button("toggle", block.done ? "撤销完成" : "完成", i) + button("edit", "编辑", i) + button("remove", "删除", i));
  }).join("");
  let html = '<div class="inlineHead"><h3>' + escape(date.primary + " · " + date.secondary) +
    '</h3><div class="options">' + next + todayBtn + "</div></div>" +
    '<div class="inlineHead"><span>已完成 ' + done + " / " + blocks.length + "</span>" +
    button("new", "新建排期", "", "solid") + "</div>" + (list || (posts.length ? "" : empty("这一天还没有排期。")));
  if (posts.length) {
    html += "<h3>社媒待发 · " + posts.length + "</h3>" + posts.map((post, i) =>
      row(post.title, String(post.scheduledAt).slice(11, 16), button("social", "查看发布", i))).join("");
  }
  if (tasks.length) {
    html += "<h3>未排期待办</h3>" + tasks.map((task, i) =>
      row(itemLabel(task), scheduleTaskDay(task, today), button("task", "排入", i))).join("");
  }
  return html + '<p class="help">完成排期只更新计划状态，原待办与实际专注时长保持不变。</p>';
}

function formBody(day, block) {
  const options = TIMELINE_CATEGORIES.map(({ id, label }) =>
    '<option value="' + id + '"' + (id === block.category ? " selected" : "") + ">" + escape(label) + "</option>"
  ).join("");
  return '<form><p class="help">' + escape(day) + "</p>" +
    field("title", "事项", block.title, "text", 'required maxlength="120"') +
    field("startTime", "开始时间", block.startTime, "time") +
    field("endTime", "结束时间（可选）", block.endTime, "time", "") +
    '<label class="field">类别<select name="category">' + options + "</select></label>" +
    '<div class="formEnd">' + button("back", "取消", "", "mutedBtn") +
    '<button class="solid" type="submit">保存排期</button></div></form>';
}

async function openSchedule(desk, selectedDay = desk.day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(selectedDay) ||
      !Number.isFinite(Date.parse(selectedDay)) || new Date(selectedDay).toISOString().slice(0, 10) !== selectedDay) return;
  const timeline = desk.view.timeline;
  if (!timeline || await timeline.ensureScheduleLoaded() === false) {
    desk.toast("排期读取失败，原记录已保留。");
    return;
  }
  if (desk.disposed) return;
  let day = selectedDay;
  let saving = false;

  async function commit(el, previous, next) {
    if (saving || desk.disposed) return;
    if (timeline.scheduleStore !== previous) {
      show();
      desk.toast("排期已在其他窗口更改，请核对后重试。");
      return;
    }
    saving = true;
    timeline.scheduleStore = next;
    let ok;
    try {
      ok = await timeline.saveScheduleStore() !== false;
    } catch (_) {
      ok = false;
    } finally {
      saving = false;
    }
    if (!ok && timeline.scheduleStore === next) timeline.scheduleStore = previous;
    if (desk.disposed || el.isConnected === false || desk.dialog?.open === false) return;
    if (!ok) {
      desk.toast("排期未保存，请重试。");
      return;
    }
    desk.refresh();
    show();
  }

  function edit(previous, block, task, path) {
    const initial = block || {
      title: task ? itemLabel(task).slice(0, 120) : "",
      startTime: day === desk.day ? suggestNextTimeSlot(new Date()) : "09:00",
      endTime: "", category: "focus"
    };
    const el = desk.modal(block ? "编辑排期" : "新建排期", formBody(day, initial));
    el.querySelector("[data-plan=back]").onclick = () => { if (!saving) show(); };
    const form = el.querySelector("form");
    const input = (name) => form.elements.namedItem(name);
    input(task ? "startTime" : "title").focus();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const title = input("title").value.trim();
      const startTime = input("startTime").value;
      const endTime = input("endTime").value;
      if (!title || title.length > 120) return desk.toast("请填写不超过 120 字的事项。");
      if (parseTimeToMinutes(startTime) < 0 || (endTime && parseTimeToMinutes(endTime) <= parseTimeToMinutes(startTime))) {
        return desk.toast("请检查时间，结束时间应晚于开始时间。");
      }
      const entry = { title, startTime, endTime, category: input("category").value };
      if (block) return commit(el, previous, updateScheduleBlock(previous, day, block.id, entry));
      if (task) {
        const link = await timeline.scheduleTaskLink(path, day, task);
        if (desk.disposed || el.isConnected === false || desk.dialog?.open === false) return;
        if (!link) {
          show();
          return desk.toast("待办已变化，请重新选择。");
        }
        Object.assign(entry, link);
      }
      const created = addScheduleBlock(previous, day, entry);
      if (!created.block) return desk.toast("该日期无法再添加排期。");
      return commit(el, previous, created.store);
    };
  }

  function show() {
    const store = timeline.scheduleStore;
    const blocks = store.days[day] || [];
    const path = desk.doc?.path;
    const tasks = day === desk.day && timeline.canShowTodoSource(path)
      ? unscheduledTasks(desk.tasks, blocks, day) : [];
    const posts = desk.plugin?.social?.plans?.(day) || [];
    const el = desk.modal("时间排期", listBody(day, desk.day, blocks, tasks, posts), true);
    el.onclick = (event) => {
      const hit = event.target.closest("[data-plan]");
      if (!hit || saving || desk.disposed) return;
      const index = Number(hit.dataset.index);
      const block = blocks[index];
      switch (hit.dataset.plan) {
        case "prev": day = shiftDayKey(day, -1); return show();
        case "next": day = shiftDayKey(day, 1); return show();
        case "today": day = desk.day; return show();
        case "social": {
          const post = posts[index];
          if (!post || !desk.plugin?.social?.plans?.(day)?.some(row => row.id === post.id)) {
            show();
            return desk.toast("发布安排已变化，请重新核对。");
          }
          desk.close();
          return desk.view.openSocial({ page: "publish", focusId: post.id });
        }
        case "new": return edit(store);
        case "edit": return edit(store, block);
        case "task": return edit(store, null, tasks[index], path);
        case "toggle": return commit(el, store, toggleScheduleBlock(store, day, block.id));
        case "remove": {
          const confirm = desk.modal("删除这条排期？", '<p class="entryText">' + escape(block.title) +
            '</p><div class="formEnd">' + button("back", "取消") + button("confirm", "删除排期", "", "solid") + "</div>");
          confirm.querySelector("[data-plan=back]").onclick = () => { if (!saving) show(); };
          confirm.querySelector("[data-plan=confirm]").onclick = () =>
            commit(confirm, store, deleteScheduleBlock(store, day, block.id));
          return;
        }
      }
    };
  }
  show();
}

module.exports = { openSchedule };
