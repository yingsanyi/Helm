const { Modal } = require("obsidian");
const {
  InvestmentSession, JournalError, availableIds, isReviewDue, pendingDay, todayKey
} = require("./helm-investment-data.js");

const activeModals = new WeakMap();
const number = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const statusNames = { done: "完成复盘", continue: "继续跟踪", defer: "延期" };

function percent(value) {
  return value === null ? "—" : number.format(value) + "%";
}

function button(parent, label, handler, main = false) {
  const el = parent.createEl("button", {
    text: label, cls: main ? "hij-primary" : "", attr: { type: handler ? "button" : "submit" }
  });
  if (handler) el.onclick = handler;
  return el;
}

function field(parent, name, type, options = {}) {
  const label = parent.createEl("label", { cls: options.wide ? "hij-wide" : "" });
  label.createSpan({ text: name });
  const tag = type === "textarea" || type === "select" ? type : "input";
  const el = label.createEl(tag, {
    attr: { autocomplete: "off", spellcheck: "false", autocorrect: "off", autocapitalize: "off" }
  });
  if (tag === "input") el.type = type;
  if (type === "number") el.step = "0.01";
  if (options.placeholder) el.placeholder = options.placeholder;
  if (options.value != null) el.value = options.value;
  el.required = !options.optional;
  return el;
}

function showTrend(parent, snapshots) {
  if (snapshots.length < 2) return;
  const values = snapshots.map(row => row.total);
  let min = values[0];
  let max = min;
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const points = values.map((v, i) => [
    4 + i / (values.length - 1) * 592,
    max === min ? 36 : 66 - (v - min) / (max - min) * 60
  ]);
  const doc = parent.ownerDocument;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 600 72");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "资产总额走势，按记录顺序排列。下方可查看记录明细。");
  const line = doc.createElementNS(svg.namespaceURI, "polyline");
  line.setAttribute("points", points.map(pair => pair.join(",")).join(" "));
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-width", "2");
  line.setAttribute("stroke-linejoin", "round");
  svg.appendChild(line);
  parent.appendChild(svg);
  const details = parent.createEl("details");
  details.createEl("summary", { text: "资产记录 · " + snapshots[0].date + " 至 " + snapshots[snapshots.length - 1].date });
  const table = details.createEl("table");
  const head = table.createEl("thead").createEl("tr");
  for (const col of ["记录日", "总额（元）", "变化比例", "结余率"]) head.createEl("th", { text: col });
  const body = table.createEl("tbody");
  for (const row of snapshots.slice().reverse()) {
    const tr = body.createEl("tr");
    for (const text of [row.date, number.format(row.total), percent(row.change), percent(row.balance)]) {
      tr.createEl("td", { text });
    }
  }
}

class InvestmentModal extends Modal {
  constructor(plugin, onChange) {
    super(plugin.app);
    this.plugin = plugin;
    this.onChange = onChange;
    this.session = new InvestmentSession(plugin);
    this.busy = false;
    this.timer = null;
  }

  async onOpen() {
    this.modalEl.addClass("helm-investment");
    this.titleEl.setText("投资手记");
    this.plugin.trackSensitiveSession(this);
    this.activity = () => this.resetLockTimer();
    for (const type of ["keydown", "pointerdown", "input"]) this.modalEl.addEventListener(type, this.activity);
    this.resetLockTimer();
    try {
      const data = await this.plugin.readHostData();
      if (!this.session.closed) this.showGate(!data.sunJournal);
    } catch (error) {
      if (!this.session.closed) {
        this.contentEl.setText(error instanceof JournalError ? error.message : "无法读取手记设置，请检查存储后重新打开。");
      }
    }
  }

  resetLockTimer() {
    clearTimeout(this.timer);
    const minutes = Number(this.plugin.settings?.privacy?.autoLockMinutes ?? 5);
    if (minutes > 0 && !this.session.closed) this.timer = setTimeout(() => this.lock(), minutes * 60000);
  }

  clearPage() {
    for (const input of this.contentEl.querySelectorAll("input, textarea")) input.value = "";
    this.contentEl.empty();
    this.contentEl.scrollTop = 0;
  }

  lock() {
    this.close();
  }

  onClose() {
    clearTimeout(this.timer);
    this.session.lock();
    this.clearPage();
    for (const type of ["keydown", "pointerdown", "input"]) this.modalEl.removeEventListener(type, this.activity);
    this.plugin.untrackSensitiveSession(this);
    activeModals.delete(this.plugin);
    this.onChange = null;
  }

  // All forms submit explicitly. Errors keep unsaved fields in this modal only.
  bindForm(form, submit, next) {
    const status = form.createDiv({ cls: "hij-error", attr: { role: "alert" } });
    form.onsubmit = async event => {
      event.preventDefault();
      if (this.busy || this.session.closed) return;
      this.busy = true;
      status.setText("正在核验密文…");
      const controls = form.querySelectorAll("input, select, textarea, button");
      for (const el of controls) el.disabled = true;
      try {
        await submit();
      } catch (error) {
        if (!this.session.closed) {
          status.setText(error instanceof JournalError ? error.message :
            this.session.state ? "未能确认保存，请检查存储或重新解锁核对。"
              : "无法打开手记，请核对密码、文件及存储权限。");
        }
        return;
      } finally {
        this.busy = false;
        for (const el of controls) el.disabled = false;
      }
      if (this.session.closed) return;
      this.resetLockTimer();
      next();
      if (this.onChange) this.onChange();
    };
  }

  showGate(first) {
    this.clearPage();
    this.modalEl.addClass("hij-locked");
    this.session.checkLocation();
    const { folder } = this.session;
    const choices = first ? availableIds(this.app.vault, folder) : [];
    if (first && !folder && !choices.length) {
      this.contentEl.setText("请先绑定理财目录，再创建投资手记。");
      return;
    }
    const form = this.contentEl.createEl("form", { attr: { autocomplete: "off" } });
    let source;
    if (choices.length) {
      source = field(form, folder ? "关联已有手记，或新建" : "恢复根目录中的旧版手记", "select");
      for (const id of choices) source.createEl("option", { text: "helm-" + id + ".helm-workspace", attr: { value: id } });
      if (folder) source.createEl("option", { text: "新建独立手记", attr: { value: "create" } });
    }
    const hint = form.createEl("p", { cls: "hij-muted" });
    const password = field(form, "手记密码", "password");
    const confirmation = first && folder ? field(form, "再次输入密码", "password") : null;
    const confirm = button(form, "解锁", null, true);
    const refresh = () => {
      const creating = first && (!source || source.value === "create");
      hint.setText(creating ? "使用至少 8 个字符。手记直接存入独立加密文件，请妥善保存密码。仅下次复盘日期用于锁定提醒。"
        : "解锁后查看理财微瞰与复盘记录。关闭窗口会锁定手记。");
      if (confirmation) {
        confirmation.parentElement.hidden = !creating;
        confirmation.required = creating;
        confirmation.value = "";
      }
      password.value = "";
      confirm.setText(creating ? "创建并解锁" : "解锁");
    };
    if (source) source.onchange = refresh;
    refresh();
    this.bindForm(form, () => {
      const mode = !first ? "open" : source && source.value !== "create" ? "recover" : "create";
      const secret = password.value;
      const same = !confirmation || secret === confirmation.value;
      password.value = "";
      if (confirmation) confirmation.value = "";
      if (mode === "create" && !same) throw new JournalError("两次输入的密码不一致。");
      return this.session.unlock(secret, mode, source?.value);
    }, () => this.showBook());
    password.focus();
  }

  header(name, back) {
    this.clearPage();
    this.modalEl.removeClass("hij-locked");
    const bar = this.contentEl.createDiv({ cls: "hij-bar" });
    if (back) button(bar, "‹ 返回", () => { if (!this.busy) back(); });
    bar.createEl("h3", { text: name });
    button(bar, "锁定", () => this.lock());
    if (!this.session.reminderSaved) {
      this.contentEl.createDiv({ cls: "hij-error", text: "手记已加密保存，侧栏提醒更新失败。下次解锁时重试。" });
    }
  }

  showBook() {
    const { snapshots, decisions } = this.session.state.book;
    this.header("理财微瞰");
    const summary = this.contentEl.createDiv({ cls: "hij-overview" });
    const last = snapshots[snapshots.length - 1];
    if (last) {
      const values = summary.createDiv({ cls: "hij-stats" });
      for (const [name, value] of [
        ["资产总额（元）", number.format(last.total)],
        ["变化比例", percent(last.change)], ["本月结余率", percent(last.balance)]
      ]) {
        const item = values.createDiv();
        item.createSpan({ text: name });
        item.createEl("strong", { text: value });
      }
      showTrend(summary, snapshots);
    }
    const controls = summary.createDiv({ cls: "hij-bar" });
    controls.createSpan({ text: last ? "记录于 " + last.date : "还没有资产记录。", cls: "hij-muted" });
    button(controls, last ? "更新概览" : "记录资产", () => this.snapshotForm());
    const head = this.contentEl.createDiv({ cls: "hij-bar" });
    head.createEl("h3", { text: "决策与复盘" });
    button(head, "新建判断", () => this.decisionForm(), true);
    if (!decisions.length) {
      this.contentEl.createEl("p", { cls: "hij-muted", text: "记下判断和依据，复盘时再对照实际结果。" });
    }
    const rows = decisions.map((entry, index) => ({ entry, index, due: pendingDay(entry) }));
    rows.sort((a, b) => (a.due || "z").localeCompare(b.due || "z") || b.index - a.index);
    const today = todayKey();
    for (const { entry, index, due } of rows) {
      const row = button(this.contentEl, "", () => this.showDecision(index));
      row.addClass("hij-row");
      const info = row.createSpan();
      info.createEl("strong", { text: entry.title });
      info.createEl("small", { text: entry.date + " · " + entry.judgment });
      row.createSpan({
        cls: due && due <= today ? "hij-due" : "hij-muted",
        text: !due ? "已复盘" : due + (due <= today ? " 待复盘" : " 复盘")
      });
    }
  }

  editForm(name, back) {
    this.header(name, back);
    const form = this.contentEl.createEl("form", { attr: { autocomplete: "off" } });
    const grid = form.createDiv({ cls: "hij-grid" });
    form.createEl("p", { cls: "hij-muted", text: "请在离开前保存。返回或锁定会清除未保存的输入。" });
    button(form, "加密保存", null, true);
    return { form, grid };
  }

  snapshotForm() {
    const { form, grid } = this.editForm("记录资产概览", () => this.showBook());
    const date = field(grid, "记录日期", "date", { value: todayKey() });
    date.max = todayKey();
    const total = field(grid, "资产总额（元）", "number");
    const change = field(grid, "变化比例（%）", "number", { optional: true, placeholder: "可选，可填负数" });
    const balance = field(grid, "本月结余率（%）", "number", { optional: true, placeholder: "可选" });
    this.bindForm(form, () => this.session.save({
      type: "snapshot",
      item: {
        date: date.value, total: total.valueAsNumber,
        change: change.value ? change.valueAsNumber : null,
        balance: balance.value ? balance.valueAsNumber : null
      }
    }), () => this.showBook());
    total.focus();
  }

  decisionForm() {
    const { form, grid } = this.editForm("新建投资判断", () => this.showBook());
    const title = field(grid, "研究对象", "text", { wide: true });
    const judgment = field(grid, "当时的判断", "textarea", { wide: true });
    const reason = field(grid, "判断依据与理由", "textarea");
    const observation = field(grid, "市场观察（可选）", "textarea", { optional: true });
    const mood = field(grid, "当时的情绪（可选）", "text", { optional: true });
    const reviewDate = field(grid, "复盘日期", "date");
    this.bindForm(form, () => this.session.save({
      type: "decision",
      item: {
        date: todayKey(), title: title.value.trim(), judgment: judgment.value.trim(),
        reason: reason.value.trim(), observation: observation.value.trim(),
        mood: mood.value.trim(), reviewDate: reviewDate.value
      }
    }), () => this.showBook());
    title.focus();
  }

  showDecision(index) {
    const record = this.session.state.book.decisions[index];
    this.header(record.title, () => this.showBook());
    const grid = this.contentEl.createDiv({ cls: "hij-grid" });
    const original = grid.createDiv({ cls: "hij-note" });
    original.createEl("strong", { text: "当时的判断 · " + record.date });
    original.createEl("p", { text: record.judgment });
    for (const [label, value] of [
      ["理由", record.reason], ["市场观察", record.observation], ["当时的情绪", record.mood], ["原定复盘", record.reviewDate]
    ]) {
      if (!value) continue;
      original.createEl("small", { text: label });
      original.createEl("p", { text: value });
    }
    const history = grid.createDiv({ cls: "hij-note" });
    history.createEl("strong", { text: "后来发生了什么" });
    if (!record.reviews.length) history.createEl("p", { cls: "hij-muted", text: "还没有复盘记录。" });
    for (const review of record.reviews) {
      history.createEl("small", { text: review.date + " · " + statusNames[review.status] });
      if (review.text) history.createEl("p", { text: review.text });
      if (review.nextDate) history.createEl("p", { text: "下次复盘 " + review.nextDate });
    }
    const footer = this.contentEl.createDiv({ cls: "hij-bar" });
    const day = pendingDay(record);
    footer.createSpan({ text: day ? "待复盘 · " + day : "已复盘" });
    button(footer, "追加复盘", () => this.reviewForm(index), true);
  }

  reviewForm(index) {
    const record = this.session.state.book.decisions[index];
    const { form, grid } = this.editForm("追加复盘", () => this.showDecision(index));
    grid.createDiv({ cls: "hij-wide hij-note", text: record.title + " · " + record.judgment });
    const text = field(grid, "实际结果与反思", "textarea", { wide: true });
    const status = field(grid, "处理方式", "select");
    for (const [value, label] of Object.entries(statusNames)) {
      if (value === "defer" && !pendingDay(record)) continue;
      status.createEl("option", { text: label, attr: { value } });
    }
    const next = field(grid, "下次复盘日期", "date");
    status.onchange = () => {
      next.parentElement.hidden = status.value === "done";
      next.required = status.value !== "done";
      text.required = status.value !== "defer";
      next.min = todayKey();
    };
    status.onchange();
    this.bindForm(form, () => this.session.save({
      type: "review", index,
      item: {
        date: todayKey(), status: status.value, text: text.value.trim(),
        nextDate: status.value === "done" ? "" : next.value
      }
    }), () => this.showDecision(index));
    text.focus();
  }
}

function openInvestmentJournal(plugin, onChange) {
  const existing = activeModals.get(plugin);
  if (existing) {
    existing.modalEl.ownerDocument.defaultView?.focus();
    return existing;
  }
  const modal = new InvestmentModal(plugin, onChange);
  activeModals.set(plugin, modal);
  modal.open();
  return modal;
}

module.exports = { openInvestmentJournal, isReviewDue };
