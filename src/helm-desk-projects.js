const {
  PHASES, localDay, daysFrom, radar, readingWeek, eligiblePath, viewData, newItem, addEvent
} = require("./helm-desk-model.js");
const { escape, btn, mini, field, select, row, empty, time, deadline, bookRow } = require("./helm-desk-ui.js");
const { resolveTaskRef } = require("./helm-tasks.js");

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { deskMessage: message });
}

function day(value) {
  check(/^\d{4}-\d{2}-\d{2}$/.test(value) && localDay(value + "T12:00:00") === value, "请选择有效日期。");
  return value;
}

function text(value) {
  const result = String(value ?? "").trim();
  check(result, "内容不能为空。");
  return result;
}

function amount(value, limit) {
  const n = Number(value);
  check(String(value ?? "").trim() && Number.isInteger(n) && n >= 0 && n <= limit, "请输入 0 到 " + limit + " 之间的整数。");
  return n;
}

function heading(label, action, caption, id = "") {
  return '<div class="inlineHead"><h3>' + escape(label) + "</h3>" + mini(action, caption, id) + "</div>";
}

function steps(project, single) {
  const stages = PHASES.map((label, i) => btn(single ? "projectPhase" : "phase",
    "<i></i>" + escape(label), project.id + ":" + i, i <= project.phase ? "lit" : "", "切换至" + label));
  return '<div class="steps">' + stages.join("") + "</div>";
}

function deadlineField(value) {
  return field("date", "截止日期（可选）", value || "", "date", "");
}

function waitAge(item) {
  return "已等 " + Math.max(0, -daysFrom(item.since)) + " 天 · " + item.due + " 跟进";
}

// Resolve against the current store again at commit time. A form may outlive a
// rename, a privacy change or a removal from another pane.
function findRow(plugin, state, key, id, previous) {
  const matches = state[key].filter(item => item.id === id);
  const item = matches[0];
  check(matches.length === 1 && (key === "waiting" && !item.path || eligiblePath(plugin, item.path)),
    "记录已移除或不可访问，请重新选择。");
  if (previous) {
    check(item.path === previous.path && JSON.stringify(item) === JSON.stringify(previous),
      "记录已变动，请重新打开后再编辑。");
  }
  return item;
}

class DeskProjects {
  async handleProject(name, id, el) {
    switch (name) {
      case "projects": return this.showProjects();
      case "project": return this.showProject(id);
      case "addProject": return this.pickNote("关联项目笔记", file => this.linkProject(file));
      case "startProjectFocus": return this.projectFocus(this.deskRow("projects", id).path);
      case "phase": case "projectPhase": return this.setProjectPhase(id, name === "projectPhase");
      case "deadline": return this.setProjectDeadline(id);
      case "progress": case "newProgress": return this.logProgress(id);
      case "books": return this.showBooks();
      case "book": return this.bookForm(this.deskRow("books", id));
      case "addBook": {
        check(this.deskRows().books.length < 3, "文献架已满，请先移下一篇文献。");
        return this.pickNote("关联文献笔记", file => this.bookForm(null, file));
      }
      case "ten": {
        const value = el.closest("form").elements.namedItem("value");
        value.value = String(Math.min(100, amount(value.value || 0, 100) + 10));
        return;
      }
      case "readLog": return this.showReadingLog();
      case "removeProject": return this.unlinkItem("projects", id);
      case "removeBook": return this.unlinkItem("books", id);
      case "addWait": return this.waitForm();
      case "wait": return this.showWaiting(id);
      case "editWait": return this.waitForm(this.deskRow("waiting", id));
      case "resolve": return this.resolveWaiting(id);
      case "radar": return this.showRadar();
    }
  }

  deskRows() {
    return viewData(this.plugin, this.store.state);
  }

  deskRow(key, id) {
    return findRow(this.plugin, this.store.state, key, id);
  }

  verifyLink(state, key, file, path) {
    check(eligiblePath(this.plugin, path) && this.app.vault.getAbstractFileByPath(path) === file,
      "笔记已变动或不可访问，请重新选择。");
    check(!state[key].some(item => item.path === path), "已经关联过这篇笔记。");
    if (key === "books") check(viewData(this.plugin, state).books.length < 3, "文献架已满，请先移下一篇文献。");
  }

  showProjects() {
    const list = this.deskRows().projects;
    const body = list.map(p => '<div class="pLine">' +
      row(this.title(p.path), PHASES[p.phase] + " · " + deadline(p), mini("project", "详情", p.id)) +
      steps(p, false) + "</div>").join("");
    this.modal("科研进度管线", heading("项目看板", "addProject", "＋ 关联项目笔记") +
      (body || empty("关联已有论文、专利或项目笔记，在这里跟踪进度。")), true);
  }

  linkProject(file) {
    const path = file.path;
    this.verifyLink(this.store.state, "projects", file, path);
    this.form("关联项目笔记", empty(path) + select("phase", "当前阶段", PHASES, PHASES[0]) +
      deadlineField(), async values => {
      const phase = PHASES.indexOf(values.phase);
      check(phase >= 0, "请选择项目阶段。");
      const project = newItem({ path, phase, deadline: values.date ? day(values.date) : "", logs: [] });
      await this.commit(state => {
        this.verifyLink(state, "projects", file, path);
        state.projects.unshift(project);
        addEvent(state, "关联项目笔记", "科研", path);
      });
      this.showProject(project.id);
    }, "关联项目");
  }

  showProject(id) {
    const p = this.deskRow("projects", id);
    const logs = (p.logs || []).map(log =>
      '<div class="entryText">' + escape(log.day) + " · " + escape(log.text) + "</div>").join("");
    this.modal("项目进度", "<h3>" + escape(this.title(p.path)) + "</h3>" +
      row(PHASES[p.phase] + " · " + deadline(p), p.deadline || "", mini("deadline", "调整截止日期", id)) +
      steps(p, true) + '<div class="options">' + mini("open", "打开项目笔记", p.path) +
      mini("startProjectFocus", "从项目选今日重点", id) + "</div>" +
      heading("进展记录", "newProgress", "＋ 记进展", id) + (logs || empty("尚无进展记录")) +
      '<div class="formEnd">' + mini("removeProject", "解除关联", id, "mutedBtn") +
      mini("projects", "项目看板") + "</div>");
  }

  async setProjectPhase(value, single) {
    const [id, index] = value.split(":");
    const phase = amount(index, PHASES.length - 1);
    await this.commit(state => {
      const p = findRow(this.plugin, state, "projects", id);
      if (p.phase === phase) return false;
      p.phase = phase;
      addEvent(state, "项目进入" + PHASES[phase] + "阶段", "科研", p.path);
    });
    if (single) this.showProject(id);
    else this.showProjects();
  }

  setProjectDeadline(id) {
    const project = this.deskRow("projects", id);
    this.form("调整截止日期", empty(this.title(project.path)) + deadlineField(project.deadline), async values => {
      await this.commit(state => {
        const p = findRow(this.plugin, state, "projects", id, project);
        p.deadline = values.date ? day(values.date) : "";
        addEvent(state, p.deadline ? "调整项目截止日期" : "移除项目截止日期", "科研", p.path);
      });
      this.showProject(id);
    });
  }

  logProgress(id) {
    const projects = this.deskRows().projects;
    if (!projects.length) return this.showProjects();
    if (id) this.deskRow("projects", id);
    const options = projects.map(p => '<option value="' + escape(p.id) + '"' +
      (id === p.id ? " selected" : "") + ">" + escape(p.path) + "</option>").join("");
    this.form("记录进展", '<label class="field">关联项目<select name="project">' + options +
      "</select></label>" + field("detail", "本次进展", "", "textarea"), async values => {
      const selected = projects.find(p => p.id === values.project);
      check(selected, "请重新选择项目。");
      await this.commit(state => {
        const p = findRow(this.plugin, state, "projects", selected.id);
        check(p.path === selected.path, "关联笔记已移动，请重新选择。");
        (p.logs ||= []).unshift({ day: localDay(), text: text(values.detail) });
        addEvent(state, "记录项目进展", "科研", p.path);
      });
      this.showProject(selected.id);
    });
  }

  showBooks() {
    const books = this.deskRows().books;
    const list = books.map((b, i) => bookRow(this, b, i)).join("");
    this.modal("在读文献", heading("文献架 · " + books.length + " / 3", "readLog", "本周阅读") +
      (list || empty("从现有文献笔记开始记录。")) + (books.length < 3 ?
        mini("addBook", "＋ 添加文献", "", "solid") : empty("文献架已满，点击书目可更新进度或移下文献。")));
  }

  bookForm(book, file) {
    const path = book ? book.path : file.path;
    if (!book) this.verifyLink(this.store.state, "books", file, path);
    const title = this.title(path);
    this.form(book ? "更新阅读进度" : "添加在读文献", empty(path) +
      field("book", "文献名称", book?.title || title) + field("kind", "来源", book?.kind || "论文") +
      field("value", "阅读进度（%）", book?.progress ?? 0, "number", 'required min="0" max="100" step="1"') +
      '<div class="options">' + mini("ten", "增加 10%") + "</div>" +
      field("minutes", "本次阅读分钟数（可选）", "", "number", 'min="0" max="1440" step="1"') +
      (book ? '<div class="options">' + mini("open", "打开原文", path) + mini("removeBook", "移下文献", book.id) + "</div>" : ""),
    async values => {
      const name = text(values.book);
      const kind = text(values.kind);
      const progress = amount(values.value, 100);
      const minutes = amount(values.minutes || 0, 1440);
      await this.commit(state => {
        let item;
        if (book) item = findRow(this.plugin, state, "books", book.id, book);
        else {
          this.verifyLink(state, "books", file, path);
          item = newItem({ path });
          state.books.push(item);
        }
        Object.assign(item, { title: name === title ? "" : name, kind, progress });
        // Changes to the title or the initial imported percentage aren't reading sessions.
        if (minutes || (book && progress > book.progress)) {
          addEvent(state, "阅读至 " + progress + "%" + (minutes ? " · " + minutes + " 分钟" : ""), "阅读", path);
          state.events[0].minutes = minutes;
        }
      });
    });
  }

  showReadingLog() {
    const state = this.deskRows();
    const week = readingWeek(state);
    const details = week.items.map(item => {
      const book = state.books.find(b => b.path === item.path);
      return row(book?.title || this.title(item.path), localDay(item.at) + " " + time(item.at) + " · " + item.text,
        book ? mini("book", "进度", book.id) : mini("open", "打开原文", item.path));
    }).join("");
    this.modal("本周阅读", heading("精读 " + week.count + " 篇 · " + week.minutes + " 分钟", "books", "管理文献") +
      (details || empty("本周还没有阅读记录。更新进度或填写阅读时长后会显示在这里。")));
  }

  unlinkItem(key, id) {
    const item = this.deskRow(key, id);
    const book = key === "books";
    this.form(book ? "移下文献" : "解除项目关联", empty(this.title(item.path)) +
      empty(book ? "仅移出文献架，保留原笔记与阅读记录。" : "将从看板移除项目及进展记录，保留原笔记和待办。"), async () => {
      await this.commit(state => {
        const current = findRow(this.plugin, state, key, id, item);
        state[key].splice(state[key].indexOf(current), 1);
      });
      if (book) this.showBooks();
      else this.showProjects();
    }, book ? "确认移下" : "确认解除");
  }

  addWaiting(content, due = localDay(), since = localDay()) {
    const item = newItem({ text: text(content), since: day(since), due: day(due), closed: false });
    check(since <= localDay() && since <= due, "等待起始日不能晚于今天或跟进日期。");
    return this.commit(state => {
      state.waiting.unshift(item);
      addEvent(state, "登记等待反馈", "工作");
    });
  }

  waitingText(item, doc = this.doc) {
    if (!item.path) return item.text;
    const source = item.path === doc?.path && eligiblePath(this.plugin, item.path) &&
      resolveTaskRef(doc.text, item.ref);
    return source ? source.text.replace(/\s+\^[\w-]+$/, "") : "原待办已变更，请核对";
  }

  waitForm(item) {
    this.form(item ? "调整跟进" : "登记等待反馈",
      (item?.path ? empty(this.waitingText(item)) : field("text", "等待事项", item?.text || "")) +
      (item ? "" : field("since", "开始等待", localDay(), "date", 'required max="' + localDay() + '"')) +
      field("due", "跟进日期", item?.due || localDay(), "date"), async values => {
        if (!item) return this.addWaiting(values.text, values.due, values.since);
        await this.commit(state => {
          const current = findRow(this.plugin, state, "waiting", item.id, item);
          check(!current.closed && day(values.due) >= current.since, "请核对等待状态及跟进日期。");
          if (!current.path) current.text = text(values.text);
          current.due = values.due;
          addEvent(state, "调整跟进", "工作", current.path);
        });
      });
  }

  showWaiting(id) {
    const item = this.deskRow("waiting", id);
    this.modal("跟进反馈", '<p class="entryText">' + escape(this.waitingText(item)) + "</p>" +
      (item.path ? empty("这里只更新跟进状态，原待办保持不变。") + mini("open", "查看待办笔记", item.path) : "") +
      (item.closed ? empty("已收到反馈") : empty(waitAge(item)) +
        '<div class="options">' + mini("close", "继续等待") + mini("editWait", "调整跟进", id) +
        mini("resolve", "已收到反馈", id, "solid") + "</div>"));
  }

  async resolveWaiting(id) {
    await this.commit(state => {
      const item = findRow(this.plugin, state, "waiting", id);
      if (item.closed) return false;
      item.closed = true;
      addEvent(state, "收到反馈", "工作", item.path);
    });
    this.close();
  }

  showRadar() {
    const { projects, waiting } = radar(this.deskRows());
    const lines = projects.sort((a, b) => a.deadline.localeCompare(b.deadline))
      .map(p => row(this.title(p.path), p.deadline + " · " + deadline(p), mini("project", "处理", p.id)))
      .concat(waiting.sort((a, b) => a.since.localeCompare(b.since))
        .map(w => row(this.waitingText(w), waitAge(w), mini("wait", "处理", w.id))));
    this.modal("14 天雷达", '<p class="help">未来 14 天内到期或已逾期的项目，以及等待至少 5 天的反馈。</p>' +
      (lines.join("") || empty("暂无需要跟进的事项")));
  }
}

module.exports = { DeskProjects };
