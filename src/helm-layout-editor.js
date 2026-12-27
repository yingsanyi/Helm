const { CARDS, CARD_GROUPS, MAX_CARDS, defaultLayout, validLayout } = require("./helm-desk-model.js");
const { icon, span, mini, btn, escape } = require("./helm-desk-ui.js");
const { setHtml } = require("./dom-utils.js");

const sizes = { S: "小", M: "中", L: "大" };
const copyLayout = (cards) => cards.map(({ id, size }) => ({ id, size }));

function cardName(id) {
  const card = CARDS[id];
  return icon(card.icon) + '<span class="layoutName">' + escape(card.title) + "</span>";
}

function sortRow({ id, size }, index, count) {
  const title = CARDS[id].title;
  const arrow = (up) => {
    const label = (up ? "上移" : "下移") + title;
    const disabled = up ? index === 0 : index === count - 1;
    return `<button type="button" class="layoutArrow" data-action="${up ? "up" : "down"}" data-id="${index}"
      aria-label="${label}" title="${label}"${disabled ? " disabled" : ""}>${icon("moveDown")}</button>`;
  };
  return `<div class="sortRow" data-sort="${index}" data-card="${id}" draggable="true" role="listitem">
    <span class="layoutGrip" aria-hidden="true">${icon("grip")}</span>${cardName(id)}
    <select aria-label="${title}尺寸" data-size="${index}">${Object.entries(sizes).map(([value, text]) =>
      `<option value="${value}"${size === value ? " selected" : ""}>${text}</option>`).join("")}</select>
    ${arrow(true)}${arrow(false)}${btn("hideCard", icon("x"), index, "layoutRemove", "移出首页 · " + title)}
  </div>`;
}

function catalogGroup(group, index, editor) {
  const { draft, replacing } = editor;
  const full = draft.length === MAX_CARDS;
  const selected = (id) => draft.findIndex((item) => item.id === id);
  const count = group.ids.filter((id) => selected(id) !== -1).length;
  const entries = group.ids.map((id) => {
    const at = selected(id);
    const active = at !== -1;
    const pending = replacing === id;
    const action = active ? (replacing ? "replaceCard" : "hideCard") : pending ? "cancelReplace" : "showCard";
    const label = active ? (replacing ? "替换此卡" : "移出首页") : pending ? "取消替换" : full ? "替换一张挂卡" : "加入首页";
    const tail = active ? icon("check") : pending ? icon("x") : full ? span("替换") : icon("plus");
    return btn(action, cardName(id) + '<span class="catalogMark">' + tail + "</span>", active ? at : id,
      "catalogEntry" + (active ? " selectedCard" : pending ? " pendingCard" : ""), label + " · " + CARDS[id].title);
  });
  return `<details data-group="${index}"${editor.expanded.has(index) ? " open" : ""}>
    <summary>${icon("down")}${span(group.title)}<small>${count} / ${group.ids.length}</small></summary>
    ${entries.join("")}</details>`;
}

function layoutMarkup(editor) {
  const { draft, replacing } = editor;
  const count = draft.length;
  const heading = replacing ? "选择要换下的挂卡" : "已选挂卡";
  const needsFolder = editor.addingFinance() && editor.desk.plugin.moduleFolder?.("finance") === null;
  const hint = replacing ? "「" + CARDS[replacing].title + "」将沿用原位置与尺寸。" :
    needsFolder ? "保存时请选择投资手记的文件夹，也可以新建。" :
    count ? "拖动或用箭头排序。移出挂卡会保留内容。" : "从模块库添加挂卡，或恢复默认布局。";
  const rows = draft.map((item, i) => replacing ?
    btn("replaceCard", span(String(i + 1).padStart(2, "0")) + cardName(item.id) + span("替换"),
      i, "layoutTarget", "替换" + CARDS[item.id].title) : sortRow(item, i, count));
  return `<div class="layoutEditor">
    <div class="layoutColumns">
      <section class="layoutChosen">
        <div class="layoutHeading"><h3>${heading}</h3>${replacing ? mini("cancelReplace", "取消替换") :
          '<strong aria-live="polite">' + count + " / " + MAX_CARDS + "</strong>"}</div>
        <p class="layoutHint" role="status">${hint}</p>
        <div class="layoutRows"${replacing ? "" : ' role="list"'}>${rows.join("")}</div>
      </section>
      <section class="layoutGroups">
        <div class="layoutHeading"><h3>模块库</h3><small>${Object.keys(CARDS).length} 个模块</small></div>
        ${CARD_GROUPS.map((group, i) => catalogGroup(group, i, editor)).join("")}
      </section>
    </div>
    <div class="layoutFooter">${btn("defaultLayout", icon("reset") + "恢复默认", "", "layoutReset")}
      ${mini("close", "取消", "", "mutedBtn")}
      <button type="button" class="solid" data-action="saveLayout"${replacing ? " disabled" : ""}>保存</button>
    </div>
  </div>`;
}

class LayoutEditor {
  constructor(desk) {
    this.desk = desk;
    this.draft = copyLayout(desk.data.layout);
    this.original = JSON.stringify(this.draft);
    this.expanded = new Set([0, 1]);
    this.replacing = null;
  }

  addingFinance() {
    return this.draft.some((item) => item.id === 8) && !this.desk.data.layout.some((item) => item.id === 8);
  }

  open() {
    const panel = this.panel = this.desk.modal("编辑挂卡布局", layoutMarkup(this), true);
    panel.onchange = (event) => {
      const select = event.target;
      if (!select.matches("[data-size]") || !Object.hasOwn(sizes, select.value)) return;
      const item = this.draft[Number(select.dataset.size)];
      if (item) item.size = select.value;
    };
    let from = null;
    const target = (event) => event.target.closest("[data-sort]");
    const clear = () => {
      from = null;
      for (const el of panel.querySelectorAll(".dragSource,.dropTarget")) el.classList.remove("dragSource", "dropTarget");
    };
    panel.ondragstart = (event) => {
      const row = target(event);
      if (!row || this.replacing || this.desk.busy) return event.preventDefault();
      from = Number(row.dataset.sort);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", CARDS[this.draft[from].id].title);
      row.classList.add("dragSource");
    };
    panel.ondragover = (event) => {
      const row = target(event);
      if (from === null || !row) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      for (const el of panel.querySelectorAll(".dropTarget")) if (el !== row) el.classList.remove("dropTarget");
      row.classList.toggle("dropTarget", Number(row.dataset.sort) !== from);
    };
    panel.ondragend = clear;
    panel.ondrop = (event) => {
      if (from === null) return;
      event.preventDefault();
      const index = from;
      const row = target(event);
      clear();
      if (row && !this.desk.busy) this.move(index, Number(row.dataset.sort));
    };
  }

  render(focus) {
    const panel = this.panel;
    this.expanded = new Set([...panel.querySelectorAll("details[open]")].map((el) => Number(el.dataset.group)));
    const columns = panel.querySelector(".layoutColumns");
    const scroll = columns?.scrollTop || 0;
    const groups = panel.querySelector(".layoutGroups");
    const groupScroll = groups?.scrollTop || 0;
    setHtml(panel, layoutMarkup(this));
    const next = panel.querySelector(".layoutColumns");
    if (next) next.scrollTop = scroll;
    const catalog = panel.querySelector(".layoutGroups");
    if (catalog) catalog.scrollTop = groupScroll;
    const control = focus && panel.querySelector(focus);
    if (control) {
      control.focus({ preventScroll: true });
      if (this.replacing) next.scrollTop = 0;
      else control.scrollIntoView({ block: "nearest" });
    }
  }

  move(from, to) {
    if (this.replacing || !this.draft[from] || !this.draft[to] || from === to) return;
    this.draft.splice(to, 0, this.draft.splice(from, 1)[0]);
    const selector = '[data-sort="' + to + '"]';
    const arrow = to > from ? "down" : "up";
    const action = this.draft[to + (to > from ? 1 : -1)] ? '[data-action="' + arrow + '"]' : "select";
    this.render(selector + " " + action);
  }

  async handle(action, value) {
    if (!this.panel?.isConnected || !this.desk.dialog.open) return;
    const id = Number(value);
    const list = this.draft;
    switch (action) {
      case "defaultLayout":
        this.draft = defaultLayout();
        this.replacing = null;
        return this.render('[data-action="defaultLayout"]');
      case "saveLayout": {
        if (this.replacing || !validLayout(list)) return;
        const layout = copyLayout(list);
        if (this.addingFinance()) {
          if (JSON.stringify(this.desk.data.layout) !== this.original) return this.desk.toast("其他窗口已更改布局，请重新打开后再编辑。");
          if (!await this.desk.ensureFinanceFolder() || !this.panel.isConnected || !this.desk.dialog.open) return;
        }
        const ok = await this.desk.commit((state) => {
          if (JSON.stringify(state.layout) !== this.original) return false;
          state.layout = layout;
        });
        if (ok === false) return this.desk.toast("其他窗口已更改布局，请重新打开后再编辑。");
        if (this.panel.isConnected) this.desk.close();
        return;
      }
      case "up":
      case "down":
        return this.move(id, id + (action === "up" ? -1 : 1));
      case "hideCard":
        if (this.replacing || !list[id]) return;
        list.splice(id, 1);
        return this.render(list.length ? '[data-sort="' + Math.min(id, list.length - 1) + '"] .layoutRemove' :
          ".layoutGroups summary");
      case "showCard":
        if (!Object.hasOwn(CARDS, id) || list.some((item) => item.id === id)) return;
        if (list.length >= MAX_CARDS) {
          this.replacing = id;
          return this.render(".layoutTarget");
        }
        list.push({ id, size: "M" });
        return this.render('[data-size="' + (list.length - 1) + '"]');
      case "replaceCard":
        if (!this.replacing || !list[id] || list.some((item) => item.id === this.replacing)) return;
        list[id].id = this.replacing;
        this.replacing = null;
        return this.render('[data-size="' + id + '"]');
      case "cancelReplace": {
        const previous = this.replacing;
        this.replacing = null;
        return this.render('[data-action="showCard"][data-id="' + previous + '"]');
      }
    }
  }
}

module.exports = { LayoutEditor };
