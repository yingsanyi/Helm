const { MODULES, REPORTS, boundPath, configured, choices, saveBinding, checkChoice } = require("./helm-folder-bindings.js");
const { hasTrendModel } = require("./helm-trend-digest.js");

// A native dialog can open above an existing paper or editor dialog without
// closing it, so backing out of a picker does not discard a draft.
function element(parent, tag, cls, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function button(parent, label, click, cls = "") {
  const node = element(parent, "button", cls, label);
  node.type = "button";
  node.onclick = click;
  return node;
}

function dialog(plugin, title, body) {
  const doc = typeof activeDocument !== "undefined" ? activeDocument : document;
  const modal = element(doc.body, "dialog", "helm-binding");
  modal.setAttribute("aria-label", title);
  const panel = element(modal, "div", "helm-binding-panel");
  const heading = element(panel, "header");
  element(heading, "h2", "", title);
  const quit = button(heading, "×", () => close(), "helm-binding-close");
  quit.setAttribute("aria-label", "关闭");
  let locked = false;
  const hold = (busy) => { locked = busy; quit.disabled = busy; };
  let resolve;
  const result = new Promise((done) => { resolve = done; });
  const close = (value = null) => {
    if (locked) return;
    modal.close();
    modal.remove();
    plugin.bindingDialogs?.delete(modal);
    resolve(value);
  };
  modal.oncancel = (e) => { e.preventDefault(); close(); };
  modal.onclick = (e) => { if (e.target === modal) close(); };
  modal.onkeydown = (e) => e.stopPropagation();
  try {
    body(panel, close, hold);
    (plugin.bindingDialogs ||= new Set()).add(modal);
    modal.showModal();
  } catch (error) {
    modal.remove();
    throw error;
  }
  return result;
}

function checkbox(panel, title, value) {
  const row = element(panel, "label", "helm-binding-check");
  const box = element(row, "input");
  box.type = "checkbox";
  box.checked = value;
  element(row, "span", "", title);
  return box;
}

function chooseFolder(plugin, key, selectionOnly = false) {
  const [name, suggested, description] = MODULES[key];
  const initial = configured(plugin, key);
  const current = boundPath(plugin, key);
  const options = choices(plugin, key);
  const reports = Object.hasOwn(REPORTS, key);
  return dialog(plugin, name + " · 保存位置", (panel, close, hold) => {
    element(panel, "p", "", description);
    if (key === "finance" && plugin.hostData?.sunJournal) {
      element(panel, "p", "", "已有投资手记只会关联原密文文件。更换位置前请先在仓库中移动原文件。");
    }
    if (initial && !current) element(panel, "p", "helm-binding-error", "原目录已移动或不可用。请重新绑定后再保存。");
    if (current !== null) element(panel, "p", "", "当前为「" + (current || "仓库根目录") + "」。更换后原文件留在原处。");
    const form = element(panel, "form");
    const tabs = element(form, "div", "helm-binding-tabs");
    const existing = button(tabs, "绑定已有", () => switchMode(false));
    const create = button(tabs, "新建文件夹", () => switchMode(true));
    const search = element(form, "input", "helm-binding-input");
    search.type = "search";
    search.placeholder = "按名称或路径查找";
    search.setAttribute("aria-label", "筛选当前仓库文件夹");
    const list = element(form, "div", "helm-binding-list");
    const path = element(form, "input", "helm-binding-input");
    path.placeholder = "例如 资料/" + suggested;
    path.setAttribute("aria-label", "新文件夹相对路径");
    path.autocomplete = "off";
    path.value = suggested;
    const preview = element(form, "p", "helm-binding-preview");
    let auto, summarize;
    if (reports) {
      const state = plugin.trends.state;
      auto = checkbox(form, "已绑定的资讯模块自动更新", state.folder || state.paths ? state.auto : true);
      summarize = checkbox(form, "用画布模型生成中文要点", state.summarize === true);
      element(form, "p", "", (hasTrendModel(plugin) ? "" : "当前画布模型不可用。") +
        "两项设置适用于全部资讯。启用模型仅发送公开编号、标题及摘要，可能产生费用。");
    }
    const error = element(form, "p", "helm-binding-error");
    error.setAttribute("role", "alert");
    const actions = element(form, "footer");
    const cancel = button(actions, "稍后设置", () => close());
    const submit = element(actions, "button", "mod-cta");
    submit.type = "submit";
    let creating = false;
    let selected = options.find((option) => option.path === current)?.path ?? null;
    function update() {
      const dir = creating ? path.value.trim() : selected;
      const suffix = reports ? "/YYYY-MM-DD.md" : key === "todo" ? "/待办.md" : key === "cards" ? "/YYYY-MM.md" : "";
      const legacy = !creating && key === "finance" && dir === "";
      preview.textContent = legacy ? "仓库根目录 · 仅恢复已有手记" : dir ? dir + suffix :
        creating ? "请填写仓库内的相对路径，可使用 / 新建多级目录。" : "请选择保存位置";
      error.textContent = "";
      submit.disabled = !dir && !legacy;
      submit.textContent = creating ? "新建并绑定" : "确认绑定";
      if (selectionOnly || key === "journal") submit.textContent = creating ? "新建并选择" : "选择此目录";
    }
    function paint() {
      list.replaceChildren();
      const query = search.value.trim().toLowerCase();
      for (const item of options.filter((f) => (f.label || f.path).toLowerCase().includes(query))) {
        const b = button(list, item.label || item.path, () => {
          selected = item.path;
          for (const other of list.children) other.setAttribute("aria-pressed", String(b === other));
          update();
        }, "helm-binding-option");
        b.setAttribute("aria-pressed", String(item.path === selected));
        if (item.match) element(b, "small", "", "名称匹配");
      }
      if (!list.children.length) element(list, "p", "", "没有匹配的可用目录，可以新建一个。");
    }
    function switchMode(newFolder) {
      creating = newFolder;
      existing.setAttribute("aria-pressed", String(!creating));
      create.setAttribute("aria-pressed", String(creating));
      path.hidden = !creating;
      search.hidden = list.hidden = creating;
      update();
    }
    search.oninput = () => { selected = null; paint(); update(); };
    path.oninput = update;
    paint();
    switchMode(!options.length);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const choice = { folder: creating ? path.value.trim() : selected, create: creating };
      if (reports) Object.assign(choice, { auto: auto.checked, summarize: summarize.checked });
      hold(true);
      form.inert = true;
      submit.disabled = cancel.disabled = true;
      try {
        if (configured(plugin, key) !== initial) throw new Error("目录设置已更改，请重新打开。");
        if (selectionOnly) await checkChoice(plugin, key, choice);
        const value = selectionOnly ? choice : await saveBinding(plugin, key, choice);
        hold(false);
        close(value);
      } catch (e) {
        error.textContent = e?.deskMessage || (key === "photos" ? e?.message : "") || "未能保存，请检查目录和设置的写入权限。";
      } finally {
        form.inert = false;
        submit.disabled = cancel.disabled = false;
        hold(false);
      }
    };
  });
}

function openBindings(plugin, reportsOnly = false) {
  return dialog(plugin, reportsOnly ? "资讯归档" : "目录绑定", (panel, close) => {
    element(panel, "p", "", "按需选择或新建文件夹。更换后，原文件留在原处。");
    const list = element(panel, "div", "helm-binding-rows");
    function paint() {
      list.replaceChildren();
      const groups = reportsOnly ? [] : [["笔记与模板", ["todo", "cards", "research", "work", "daily", "canvas"]]];
      groups.push(["资讯归档", ["github", "ai", "low"]]);
      if (!reportsOnly) groups.push(["拾光与手记", ["photos", "journal", "finance"]]);
      for (const [title, keys] of groups) {
        element(list, "h3", "", title);
        for (const key of keys) {
          const current = boundPath(plugin, key);
          const missing = current === null;
          const row = element(list, "div", "helm-binding-row");
          const text = element(row, "div");
          element(text, "strong", "", MODULES[key][0]);
          const state = missing ? (configured(plugin, key) ? "原目录不可用" : "尚未绑定") :
            key === "journal" ? "已关联 · 在拾光中管理" : key === "finance" ? "已绑定 · 独立密文" : current || "仓库根目录";
          element(text, "span", "", state);
          const edit = button(row, key === "journal" ? "进入拾光" : missing ? "绑定 / 新建" : "更换", async () => {
            if (key === "journal") {
              close();
              plugin.app.setting?.close?.();
              await plugin.activateView();
              plugin.currentHelmLeaf()?.view?.go("journal");
              return;
            }
            await plugin.ensureModuleFolder(key, true);
            paint();
            list.querySelector('[data-bind="' + key + '"]')?.focus({ preventScroll: true });
          }, missing ? "helm-binding-pick" : "");
          edit.dataset.bind = key;
          edit.setAttribute("aria-label", MODULES[key][0] + " · " + edit.textContent);
        }
      }
    }
    paint();
    const end = element(panel, "footer");
    button(end, "完成", () => close(), "mod-cta");
  });
}

module.exports = { chooseFolder, openBindings };
