// Small DOM helpers shared by the seven views. User and model content stays text.
const { Notice, setIcon } = require("obsidian");
const { createId } = require("./id-utils.js");
const { check, localDate } = require("./helm-social-model.js");

function el(parent, tag, cls = "", text = "") {
  const node = parent.ownerDocument.createElement(tag);
  if (cls) node.className = cls;
  if (text !== "") node.textContent = text;
  parent.appendChild(node);
  return node;
}

function icon(parent, name) {
  const span = el(parent, "span", "hs-icon");
  span.setAttribute("aria-hidden", "true");
  setIcon(span, name);
  return span;
}

function field(parent, label, tag) {
  const wrap = el(parent, "label", "hs-field");
  if (label) el(wrap, "span", "", label);
  return el(wrap, tag);
}

function input(parent, label, value = "", opts = {}) {
  const tag = opts.type === "textarea" ? "textarea" : "input";
  const node = field(parent, label, tag);
  if (tag === "input") node.type = opts.type || "text";
  node.value = value ?? "";
  for (const key of ["placeholder", "required", "min", "max", "step", "rows", "maxLength", "readOnly", "accept"]) {
    if (opts[key] != null) node[key] = opts[key];
  }
  return node;
}

function select(parent, label, value, options) {
  const box = field(parent, label, "select");
  for (const [id, name] of options) el(box, "option", "", name).value = id;
  box.value = value || "";
  return box;
}

function header(parent, title, detail) {
  const line = el(parent, "div", "hs-split");
  const group = el(line, "div");
  el(group, "h3", "hs-title", title);
  if (detail) el(group, "div", "hs-muted", detail);
  return el(line, "div", "hs-row");
}

function empty(parent, message) {
  return el(parent, "div", "hs-empty", message);
}

function item(parent, title, detail, status, cls) {
  const line = el(parent, "div", "hs-line");
  const copy = el(line, "div", "hs-copy");
  el(copy, "strong", "", title || "未命名");
  if (detail) el(copy, "div", "hs-muted", detail);
  if (status) el(line, "span", "hs-badge " + (cls || ""), status);
  return el(line, "div", "hs-row");
}

function makeContext(store, view = null) {
  const { plugin } = store;
  const rootPath = store.path;
  const generation = view?.generation;
  const brandId = view?.brandId || "";
  const accountId = view?.accountId || "";
  const platform = view?.platform || "";
  const notice = message => new Notice(String(message));
  const error = e => notice(e?.deskMessage || e?.message || "操作未完成，请重试。");
  const ctx = {
    plugin, app: plugin.app, doc: view?.root?.ownerDocument, rootPath, brandId, accountId, platform, focusId: view?.focusId || "",
    el, input, select, id: createId, today: localDate, notice, error,
    get state() { return store.state; },
    get brand() { return store.state.brands.find(row => row.id === brandId); },
    get accounts() { return store.state.accounts.filter(row => row.brandId === brandId && (!platform || row.platform === platform)); },
    get publications() {
      return store.state.publications.filter(row => (!brandId || row.brandId === brandId) && (!platform || row.platform === platform) && (!accountId || row.accountId === accountId));
    },
    get closed() { return store.closed || store.path !== rootPath || !!view?.closed || generation !== view?.generation; },
    async isFresh(expected = store.state) {
      return !ctx.closed && await store.isFresh(expected) && !ctx.closed;
    },
    async write(mutator, expected = store.state) {
      check(!ctx.closed, "页面已关闭，请重新操作。");
      return store.write(state => {
        check(!ctx.closed, "页面已切换，请重新操作。");
        return mutator(state);
      }, expected);
    },
    refresh() { if (view && !ctx.closed) view.render(); },
    go(page, focusId = "") { if (!ctx.closed) view?.go(page, focusId); },
    btn(parent, label, click, kind = "") {
      const button = el(parent, "button", "hs-btn" + (kind ? " " + kind : ""), label);
      button.type = "button";
      button.onclick = async event => {
        event.preventDefault();
        if (button.disabled || ctx.closed) return;
        button.disabled = true;
        const dialogCount = view?.dialogs.size;
        try {
          await click(event);
        } catch (e) {
          const box = button.closest("dialog")?.querySelector(".hs-error");
          if (box?.isConnected) box.textContent = e?.message || "操作未完成。";
          else error(e);
        } finally {
          button.disabled = false;
          if (view && button.isConnected && view.dialogs.size === dialogCount &&
              button.ownerDocument.activeElement === button.ownerDocument.body) button.focus({ preventScroll: true });
        }
      };
      return button;
    },
    dialog(title, description = "") {
      check(view && !ctx.closed, "请打开社媒运营中心。");
      const doc = view.root.ownerDocument;
      const opener = doc.activeElement;
      const node = el(doc.body, "dialog", "helm-social hs-dialog");
      node.dataset.helmTheme = plugin.currentTheme?.() || "warm";
      node.setAttribute("aria-label", title);
      const heading = el(node, "div", "hs-split hs-dialog-title");
      el(heading, "h2", "", title);
      const body = el(node, "div", "hs-stack hs-dialog-body");
      if (description) el(body, "div", "hs-muted", description);
      el(node, "div", "hs-error").setAttribute("role", "alert");
      const footer = el(node, "div", "hs-row hs-dialog-foot");
      let done = false;
      const dialog = {
        node, body, footer,
        close() {
          if (done) return;
          done = true;
          view.dialogs.delete(dialog);
          if (node.open) node.close();
          node.remove();
          if (opener?.isConnected && !opener.disabled) opener.focus?.({ preventScroll: true });
          dialog.onClose?.();
        }
      };
      const requestClose = () => dialog.onCancel ? dialog.onCancel() : dialog.close();
      const exit = ctx.btn(heading, "×", requestClose, "quiet");
      exit.setAttribute("aria-label", "关闭");
      node.addEventListener("cancel", e => { e.preventDefault(); requestClose(); });
      node.addEventListener("close", dialog.close);
      view.dialogs.add(dialog);
      node.showModal();
      return dialog;
    },
    confirm(title, detail, okText = "确认") {
      return new Promise(resolve => {
        const d = ctx.dialog(title, detail);
        d.onClose = () => resolve(false);
        ctx.btn(d.footer, "取消", d.close);
        ctx.btn(d.footer, okText, () => { resolve(true); d.close(); }, "primary");
      });
    }
  };
  return ctx;
}

// Tie edit dialogs to the revision they were opened on, including across panes.
function editor(ctx, title, description, label, apply) {
  const state = ctx.state;
  const d = ctx.dialog(title, description);
  let dirty = false;
  d.body.addEventListener("input", () => { dirty = true; });
  d.onCancel = async () => {
    if (!dirty || await ctx.confirm("放弃本次修改？", "已保存的版本保持不变。", "放弃修改")) d.close();
  };
  ctx.btn(d.footer, "取消", d.onCancel);
  d.submit = ctx.btn(d.footer, label, async () => {
    const invalid = d.body.querySelector(":invalid");
    if (invalid) return invalid.reportValidity();
    await apply(state);
    d.close();
  }, "primary");
  return d;
}

module.exports = { makeContext, el, icon, input, select, item, header, empty, editor };
