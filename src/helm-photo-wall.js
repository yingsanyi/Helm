const { Art } = require("./helm-desk-art.js");
const { createPhotoLibrary, FORMATS } = require("./helm-photo-library.js");
const style = require("./helm-photo-style.js");

const symbols = {
  heart: "M12 21 3.5 12.6C-2 6.2 6.4-.8 12 5.9 17.6-.8 26 6.2 20.5 12.6Z",
  left: "M15 5L8 12l7 7", right: "M9 5l7 7-7 7",
  prev: "M6 5v14M19 5 9 12l10 7Z", next: "M18 5v14M5 5l10 7-10 7Z",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  shrink: "M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4",
  sort: "M4 6h16M4 12h11M4 18h6"
};

function icon(key) {
  if (!symbols[key]) return Art.icon(key);
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${symbols[key]}"/></svg>`;
}

// This helper only takes internal labels. Photo names and other user strings
// are assigned as textContent, never as HTML, IDs or CSS selectors.
function button(action, glyph, label, cls = "circle", show = false) {
  return `<button type="button" data-action="${action}" class="${cls}" title="${label}" aria-label="${label}">${icon(glyph)}${show ? "<span>" + label + "</span>" : ""}</button>`;
}

const template = `
<div class="room" tabindex="-1" role="region" aria-label="拾光照片墙">
  <div class="scenery" aria-hidden="true"><div class="light"></div><div class="leaves"></div><div class="veil"></div></div>
  <div class="base">
    <header>
      <div class="brand flex">
        ${button("exit", "left", "工作台", "back glass", true)}
        <span class="stamp">${icon("image")}</span><h1>拾光</h1><span class="count"></span>
      </div>
      <nav class="tabs glass" aria-label="照片视图">
        ${button("wall", "image", "照片墙", "tab", true)}
        ${button("grid", "grid", "图库", "tab", true)}
        ${button("favorites", "heart", "收藏", "tab", true)}
      </nav>
      <div class="tools flex">
        ${button("search", "search", "搜索照片", "glass circle")}
        ${button("import", "plus", "添加照片", "primary", true)}
      </div>
    </header>
    <main class="scroll">
      <div class="wall" hidden></div>
      <section class="gallery" hidden>
        <div class="gallery-title"><h2></h2><small></small>
          ${button("order", "sort", "墙面顺序", "sort glass", true)}
        </div>
        <div class="tiles"></div>
      </section>
      <div class="empty" hidden></div>
    </main>
    <div class="dock glass" role="toolbar" aria-label="照片墙控制" hidden>
      ${button("wind", "wind", "关闭微风")}<i></i>
      ${button("prev", "prev", "上一张")}
      ${button("play", "play", "播放幻灯片", "circle primary")}
      ${button("next", "next", "下一张")}
      <i></i>${button("focus", "expand", "沉浸模式")}
    </div>
    <button class="exit glass circle" data-action="leaveFocus" title="退出沉浸模式" aria-label="退出沉浸模式" hidden>${icon("shrink")}</button>
  </div>
  <div class="overlay" role="dialog" aria-modal="true" aria-label="照片操作" hidden></div>
  <div class="cover" hidden><div class="flex">${icon("upload")}松开即可添加到照片墙</div></div>
  <div class="toast flex" role="status" hidden></div>
</div>`;

// Use the same quadratic as Art.rope (M10 9 Q500 53 990 9). The clip and
// print share its anchor, but only the paper and cast shadow move in the wind.
function layoutPrints(width, height, photos, immersive) {
  const cols = width < 510 ? 2 : width < 720 ? 3 : width < 1000 ? 4 : 6;
  const top = immersive ? 36 : width <= 540 ? 145 : width <= 850 ? 154 : Math.max(99, height * .12);
  const bottom = immersive ? 24 : 106;
  const left = width * (width < 720 ? .05 : .115);
  const span = width * .958 - left;
  const cell = span / cols;
  const rows = Math.ceil(photos.length / cols);
  const step = Math.max(cell * .99, Math.min(cell * 1.31, (height - top - bottom) / 4));
  const strands = [];
  for (let row = 0; row < rows; row++) {
    const y = top + row * step;
    const sag = Math.min(cell * .24, step * .2) * (1 - (row % 4) * .1);
    const line = { left, span, y, sag, prints: [] };
    for (let col = 0; col < cols; col++) {
      const index = row * cols + col;
      const photo = photos[index];
      if (!photo) break;
      const t = (col + .5) / cols;
      const portrait = photo.ratio < .96;
      const w = cell * (portrait ? .57 : photo.ratio > 1.4 ? .8 : .71);
      const h = Math.min(cell * (portrait ? .78 : .645), step * .79);
      line.prints.push({ index, x: left + span * t, y: 4 * sag * t * (1 - t), w, h });
    }
    strands.push(line);
  }
  return { cols, strands, height: Math.max(height, top + rows * step + bottom) };
}

function mountPhotoWall(container, plugin, options = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const controller = new win.AbortController();
  const { signal } = controller;
  const album = createPhotoLibrary(plugin);
  const host = doc.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  const css = doc.createElement("style");
  css.textContent = style;
  shadow.innerHTML = template;
  shadow.prepend(css);
  container.append(host);
  const $ = (selector) => shadow.querySelector(selector);
  const action = (id) => $('button[data-action="' + id + '"]');
  const room = $(".room");
  const wall = $(".wall");
  const scroll = $(".scroll");
  const overlay = $(".overlay");
  const toast = $(".toast");
  const tabs = ["wall", "grid", "favorites"];
  const sortLabels = ["墙面顺序", "倒序排列", "名称排序"];
  const positions = { wall: 0, grid: 0, favorites: 0 };
  let view = "wall";
  let order = 0;
  let wind = options.wind !== false && !win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let immersive = false;
  let ready = false;
  let busy = false;
  let modal = "";
  let restoreFocus;
  let deck = [];
  let cursor = "";
  let replacePath = "";
  let slideshow = 0;
  let toastTimeout = 0;
  let dragged = null;
  let swallowClick = false;

  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function announce(message, undo) {
    if (signal.aborted) return;
    win.clearTimeout(toastTimeout);
    toast.hidden = false;
    toast.replaceChildren(element("span", "", message));
    if (undo) {
      const btn = element("button", "", "撤销");
      btn.onclick = () => run(async () => {
        await undo();
        render();
        announce("已撤销");
      });
      toast.append(btn);
    }
    toastTimeout = win.setTimeout(() => { toast.hidden = true; }, undo ? 8500 : 4200);
  }

  async function run(task) {
    if (busy || signal.aborted) return;
    busy = true;
    room.setAttribute("aria-busy", "true");
    try {
      await task();
    } catch (error) {
      if (signal.aborted) return;
      const message = /^(照片墙|不支持的图片|图片无法|未能创建照片墙)/.test(error.message)
        ? error.message : "保存未完成。请检查照片墙目录与写入权限，再重新打开。";
      announce(message);
      const status = $(".import-status");
      if (status) status.textContent = message;
    } finally {
      busy = false;
      room.removeAttribute("aria-busy");
    }
  }

  function setWind(value) {
    wind = value;
    room.classList.toggle("still", !wind);
    action("wind").setAttribute("aria-pressed", String(wind));
    action("wind").title = wind ? "关闭微风" : "开启微风";
    action("wind").setAttribute("aria-label", action("wind").title);
  }

  function image(photo, large = false) {
    const img = element("img");
    img.alt = photo.name;
    img.draggable = false;
    if (!large) img.loading = "lazy";
    img.decoding = "async";
    const missing = () => {
      img.alt = "无法读取照片";
      img.title = "请检查照片墙目录中的副本";
    };
    img.onerror = missing;
    const src = album.resource(photo.path);
    if (src) img.src = src;
    else missing();
    return img;
  }

  function favoriteLabel(btn, photo) {
    btn.setAttribute("aria-pressed", String(photo.favorite));
    btn.title = photo.favorite ? "取消收藏" : "收藏";
    btn.setAttribute("aria-label", btn.title + " " + photo.name);
  }

  function makePrint(photo, index, hanging) {
    const item = element(hanging ? "div" : "article", hanging ? "hanging" : "tile");
    item.dataset.photo = photo.path;
    const btn = element("button", hanging ? "paper" : "thumb");
    btn.setAttribute("aria-label", photo.name);
    btn.setAttribute("aria-haspopup", "dialog");
    btn.append(image(photo));
    btn.dataset.action = "open";
    const heart = element("button", "heart");
    heart.dataset.action = "star";
    heart.innerHTML = icon("heart");
    favoriteLabel(heart, photo);
    if (hanging) {
      item.style.setProperty("--angle", ((index * 13) % 11 - 5) + "deg");
      item.style.setProperty("--pin", ((index * 7) % 13 - 6) + "deg");
      item.style.setProperty("--period", ((options.gust ? 3 : 5.8) + (index % 5) * .19) + "s");
      const face = element("div", "face");
      const swing = element("div", "swing");
      face.append(btn, heart);
      swing.append(element("div", "shadow"), face);
      item.append(swing, element("div", "pin"));
    } else {
      btn.append(element("span", "", photo.name));
      item.append(btn, heart);
    }
    return item;
  }

  function drawWall() {
    if (signal.aborted || wall.hidden || !scroll.clientWidth) return;
    const geometry = layoutPrints(scroll.clientWidth, scroll.clientHeight, album.photos, immersive);
    wall.style.height = geometry.height + "px";
    // Reuse nodes on resize so the same image and keyboard focus survive.
    const nodes = new Map(Array.from(wall.querySelectorAll(".hanging"), (node) => [node.dataset.photo, node]));
    const focused = shadow.activeElement;
    wall.replaceChildren();
    geometry.strands.forEach((row, n) => {
      const strand = element("div", "strand");
      strand.style.top = row.y + "px";
      const cord = element("div", "rope");
      cord.innerHTML = Art.rope(n, options.rope);
      const w = row.span / .98;
      cord.style.cssText = "width:" + w + "px;height:" + row.sag * 45 / 22 + "px;left:" +
        (row.left - w * .01) + "px;top:" + (-row.sag * 9 / 22) + "px";
      strand.append(cord);
      for (const position of row.prints) {
        const { index, x, y, w, h } = position;
        const photo = album.photos[index];
        const print = nodes.get(photo.path) || makePrint(photo, index, true);
        print.style.left = (x - w / 2) + "px";
        print.style.top = y + "px";
        print.style.width = w + "px";
        print.style.height = h + "px";
        print.style.setProperty("--delay", (index % geometry.cols * .31 + n * .17) + "s");
        strand.append(print);
      }
      wall.append(strand);
    });
    if (focused && wall.contains(focused)) focused.focus({ preventScroll: true });
  }

  function collection() {
    const list = album.photos.filter((p) => view !== "favorites" || p.favorite);
    if (view !== "wall" && order === 1) list.reverse();
    if (view !== "wall" && order === 2) list.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans", { numeric: true }));
    return list;
  }

  function render() {
    if (signal.aborted) return;
    const list = collection();
    const empty = !list.length;
    const hanging = view === "wall" && !empty;
    $(".count").textContent = album.photos.length + " 张照片";
    for (const tab of tabs) action(tab).setAttribute("aria-pressed", String(view === tab));
    $(".dock").hidden = empty;
    action("focus").hidden = action("wind").hidden = !hanging;
    for (const sep of shadow.querySelectorAll(".dock i")) sep.hidden = !hanging;
    wall.hidden = !hanging;
    $(".gallery").hidden = empty || hanging;
    const blank = $(".empty");
    blank.hidden = !empty;
    $(".tiles").replaceChildren();
    wall.replaceChildren();
    if (hanging) {
      drawWall();
    } else if (!empty) {
      $(".gallery h2").textContent = view === "favorites" ? "我的收藏" : "全部照片";
      $(".gallery small").textContent = list.length + " 张";
      action("order").querySelector("span").textContent = sortLabels[order];
      action("order").title = "切换排序方式";
      action("order").setAttribute("aria-label", "切换排序方式，当前为" + sortLabels[order]);
      $(".tiles").replaceChildren(...list.map((p, i) => makePrint(p, i, false)));
    } else {
      if (immersive) focusWall(false);
      const fav = view === "favorites";
      blank.innerHTML = `<div class="sample" aria-hidden="true">
        <div class="rope">${Art.rope(0, options.rope)}</div>
        <div class="illus">${icon(fav ? "heart" : "image")}<i class="pin"></i></div>
      </div>
        <h2>${fav ? "还没有收藏" : "挂上第一张照片"}</h2>
        <p>${fav ? "点亮照片上的爱心，留住喜欢的瞬间。" : "把照片拖到这里，或从设备中选择。照片副本和索引将保存在当前 Vault 的专用目录。"}</p>
        ${fav ? button("grid", "grid", "浏览图库", "primary", true) : button("import", "plus", "添加照片", "primary", true)}`;
    }
  }

  function changeView(tab, reset = false) {
    positions[view] = scroll.scrollTop;
    view = tab;
    render();
    scroll.scrollTop = reset ? 0 : positions[view];
  }

  function focusWall(enabled) {
    immersive = enabled;
    room.classList.toggle("immersive", enabled);
    $(".exit").hidden = !enabled;
    drawWall();
    action(enabled ? "leaveFocus" : "focus").focus();
  }

  function autoPlay(enabled) {
    win.clearInterval(slideshow);
    slideshow = enabled && deck.length > 1 ? win.setInterval(() => step(1), 4000) : 0;
    const btn = action("auto");
    if (!btn) return;
    btn.innerHTML = icon(slideshow ? "pause" : "play") + (slideshow ? "暂停播放" : "幻灯播放");
    btn.setAttribute("aria-label", btn.title = slideshow ? "暂停播放" : "幻灯播放");
  }

  function openPanel(kind, title, content) {
    autoPlay(false);
    if (!modal) restoreFocus = shadow.activeElement;
    modal = kind;
    overlay.hidden = false;
    overlay.setAttribute("aria-label", title);
    $(".base").inert = true;
    room.classList.add("paused");
    overlay.innerHTML = `<section class="panel">
      <div class="flex"><h2>${title}</h2>${button("cancel", "x", "关闭")}</div>${content}</section>`;
    (overlay.querySelector("input") || action("cancel")).focus();
  }

  function closePanel() {
    autoPlay(false);
    modal = "";
    replacePath = "";
    overlay.hidden = true;
    overlay.replaceChildren();
    $(".base").inert = false;
    room.classList.remove("paused");
    (restoreFocus?.isConnected ? restoreFocus : room).focus({ preventScroll: true });
  }

  function current() {
    return album.photos.find((p) => p.path === cursor);
  }

  function showPhoto(path) {
    cursor = path;
    const photo = current();
    if (!photo) return closePanel();
    $(".preview .head span").textContent = (deck.indexOf(cursor) + 1) + " / " + deck.length;
    $(".preview figure").replaceChildren(image(photo, true), element("figcaption", "", photo.name));
    favoriteLabel(action("starCurrent"), photo);
    for (const id of ["back", "forward", "auto"]) action(id).disabled = deck.length < 2;
  }

  function step(delta) {
    if (deck.length) showPhoto(deck[(deck.indexOf(cursor) + delta + deck.length) % deck.length]);
  }

  function preview(path, list, autoplay = false) {
    if (list) deck = list.map((p) => p.path);
    if (!deck.length) return closePanel();
    openPanel("viewer", "照片预览", "");
    overlay.innerHTML = `<section class="preview" tabindex="-1">
      <div class="head"><span></span>
        ${button("starCurrent", "heart", "收藏")}${button("replace", "upload", "替换照片")}
        ${button("rename", "edit", "重命名")}${button("remove", "trash", "移除照片")}${button("cancel", "x", "关闭预览")}
      </div>
      <div class="viewer flex">${button("back", "left", "上一张照片")}<figure></figure>${button("forward", "right", "下一张照片")}</div>
      ${button("auto", "play", "幻灯播放", "slideshow", true)}
    </section>`;
    showPhoto(path);
    autoPlay(autoplay);
    $(".preview")?.focus();
  }

  function cancel() {
    if (["rename", "remove", "replace"].includes(modal)) {
      replacePath = "";
      preview(cursor);
    } else if (modal) closePanel();
    else if (immersive) focusWall(false);
    else options.onClose?.();
  }

  function search() {
    openPanel("search", "搜索照片", '<input class="field" type="search" placeholder="搜索照片名称…" aria-label="搜索照片名称"><div class="matches"></div>');
    const query = $(".field");
    const matches = $(".matches");
    const update = () => {
      const words = query.value.toLowerCase().trim().split(/\s+/);
      const list = album.photos.filter((photo) => words.every((word) => photo.name.toLowerCase().includes(word)));
      matches.replaceChildren();
      for (const p of list) {
        const btn = element("button", "row");
        btn.append(image(p), element("span", "", p.name));
        btn.onclick = () => preview(p.path, list);
        matches.append(btn);
      }
      if (!list.length) matches.append(element("p", "", "没有匹配的照片。"));
    };
    query.oninput = update;
    query.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) matches.firstElementChild?.click();
    };
    update();
  }

  async function measure(bytes, type) {
    const url = win.URL.createObjectURL(new win.Blob([bytes], { type }));
    const img = new win.Image();
    try {
      img.src = url;
      await img.decode();
      if (signal.aborted) throw new Error("照片墙已关闭。");
      return img.naturalWidth / img.naturalHeight;
    } finally {
      win.URL.revokeObjectURL(url);
    }
  }

  function upload(path = "") {
    replacePath = path;
    openPanel(path ? "replace" : "upload", path ? "替换照片" : "添加照片", `
      <label class="drop">
        <input type="file" ${path ? "" : "multiple"} accept="${FORMATS.map((f) => "image/" + f).join(",")}">
        ${icon("upload")}<strong>选择照片，或拖到这里</strong><small>JPG、PNG、WebP、AVIF 和 GIF</small>
      </label>
      <p class="import-status" role="status">${path
        ? "新照片保留原挂位和收藏状态。旧副本仍在 Vault 中。"
        : "将在当前 Vault 中保存副本和索引。若 Vault 启用了同步，照片也可能同步至其他设备。"}</p>
      ${path ? "" : button("relink", "history", "从专用目录重新挂上", "relink", true)}`);
    $(".drop input").onchange = (event) => importFiles(Array.from(event.target.files));
  }

  function relink() {
    const paths = album.unlinked();
    openPanel("relink", "重新挂上", `
      <p>仅列出照片墙专用目录内尚未挂上的图片。选中的文件将直接关联，无需复制。</p>
      <div class="copies"></div>
      <div class="actions"><button data-action="import">返回</button>
        <button class="primary" data-action="linkSelected" disabled>挂上所选照片</button></div>`);
    const list = $(".copies");
    if (!paths.length) list.append(element("p", "", "没有可重新挂上的照片。"));
    for (const path of paths) {
      const row = element("label", "copy");
      row.title = path;
      const check = element("input");
      check.type = "checkbox";
      check.value = path;
      check.onchange = () => {
        action("linkSelected").disabled = !list.querySelector(":checked");
      };
      row.append(check, image({ path, name: path }), element("span", "", path));
      list.append(row);
    }
  }

  async function linkSelected() {
    const paths = Array.from(shadow.querySelectorAll(".copy input:checked"), (input) => input.value);
    if (!paths.length) return;
    const count = await album.relink(paths, measure, signal);
    if (signal.aborted) return;
    closePanel();
    changeView("wall", true);
    announce("已重新挂上 " + count + " 张照片");
  }

  function importFiles(files) {
    if (!files.length) return;
    run(async () => {
      const replace = replacePath;
      const input = $(".drop input");
      if (input) {
        input.value = "";
        input.disabled = true;
      }
      const progress = (i, count) => {
        if (signal.aborted) return;
        const status = $(".import-status");
        if (status) status.textContent = "正在添加 " + i + " / " + count;
        else announce("正在添加 " + i + " / " + count);
      };
      try {
        const { added, skipped, failedVerification } = await album.importFiles(files, measure, { signal, progress, replace });
        if (signal.aborted) return;
        if (replace) {
          cursor = added[0].path;
          deck = deck.map((p) => p === replace ? cursor : p);
          replacePath = "";
          render();
          preview(cursor);
          announce("已替换照片，原副本保留在 Vault 中");
        } else {
          closePanel();
          changeView("wall", true);
          announce("已添加 " + added.length + " 张照片" + (skipped ? "，另有 " + skipped + " 张未能导入" : "") +
            (failedVerification ? "。部分副本未通过回读核验，请检查专用目录。" : ""));
        }
      } finally {
        if (input) input.disabled = false;
      }
    });
  }

  function favorite(path) {
    run(async () => {
      await album.edit("favorite", path);
      if (signal.aborted) return;
      const photo = album.photos.find((p) => p.path === path);
      if (view === "favorites") render();
      for (const node of shadow.querySelectorAll("[data-photo]")) {
        if (node.dataset.photo === path) favoriteLabel(node.querySelector(".heart"), photo);
      }
      if (modal === "viewer") favoriteLabel(action("starCurrent"), current());
      else announce(photo.favorite ? "已加入收藏" : "已取消收藏");
    });
  }

  function rename() {
    openPanel("rename", "重命名照片", `
      <form><input class="field" required maxlength="80" aria-label="照片名称">
      <p>仅修改照片墙中的显示名称。</p>
      <div class="actions"><button type="button" data-action="cancel">取消</button><button class="primary">保存</button></div></form>`);
    const field = $(".field");
    field.value = current().name;
    field.select();
    $("form").onsubmit = (event) => {
      event.preventDefault();
      if (!field.value.trim()) return field.focus();
      run(async () => {
        await album.edit("rename", cursor, field.value.trim());
        if (signal.aborted) return;
        render();
        preview(cursor);
      });
    };
  }

  function remove() {
    openPanel("remove", "移除这张照片？", `<p>仅从照片墙、图库和收藏中移除。设备原件与 Vault 里的副本都会保留。</p>
      <div class="actions"><button data-action="cancel">取消</button><button class="primary" data-action="confirmRemove">确认移除</button></div>`);
  }

  function move(delta, play = false) {
    const list = collection();
    if (!list.length) return;
    const index = list.findIndex((photo) => photo.path === cursor);
    const next = index < 0 ? (delta < 0 ? list.length - 1 : 0) : (index + delta + list.length) % list.length;
    preview(list[next].path, list, play);
  }

  const actions = {
    exit: () => options.onClose?.(),
    search, import: () => upload(), replace: () => upload(cursor), cancel, rename, remove,
    relink: () => run(relink), linkSelected: () => run(linkSelected),
    confirmRemove: () => run(async () => {
      const undo = await album.edit("remove", cursor);
      if (signal.aborted) return;
      closePanel();
      render();
      announce("已从照片墙移除", undo);
    }),
    order: () => { order = (order + 1) % sortLabels.length; render(); },
    open: (path) => preview(path, collection()),
    star: favorite, starCurrent: () => favorite(cursor),
    wind: () => setWind(!wind),
    focus: () => focusWall(true), leaveFocus: () => focusWall(false),
    prev: () => move(-1), play: () => move(0, true), next: () => move(1),
    back: () => step(-1), forward: () => step(1), auto: () => autoPlay(!slideshow)
  };

  room.addEventListener("click", (event) => {
    event.stopPropagation();
    if (swallowClick || busy) return;
    const btn = event.target.closest("button[data-action]");
    if (!btn) {
      if (event.target === overlay || event.target.classList.contains("viewer")) cancel();
      return;
    }
    const name = btn.dataset.action;
    if (!ready && name !== "exit") return;
    if (tabs.includes(name)) changeView(name);
    else actions[name]?.(btn.closest("[data-photo]")?.dataset.photo);
  });

  room.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || busy) return;
    if (event.key === "Escape") {
      event.preventDefault();
      return cancel();
    }
    if (modal && event.key === "Tab") {
      const focusable = overlay.querySelectorAll("button:not(:disabled),input:not(:disabled)");
      const edge = event.shiftKey ? 0 : focusable.length - 1;
      if (shadow.activeElement === focusable[edge]) {
        event.preventDefault();
        focusable[event.shiftKey ? focusable.length - 1 : 0]?.focus();
      }
    }
    if (!ready || event.target.matches("input") || (modal && modal !== "viewer")) return;
    const delta = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (delta) {
      event.preventDefault();
      if (modal) step(delta);
      else move(delta);
    }
    if (!modal && event.key === "/") { event.preventDefault(); search(); }
    if (modal === "viewer" && event.code === "Space" && !event.target.closest("button")) {
      event.preventDefault();
      autoPlay(!slideshow);
    }
  });

  let swipeX = null;
  overlay.addEventListener("touchstart", (event) => {
    swipeX = modal === "viewer" ? event.touches[0].clientX : null;
  }, { passive: true });
  overlay.addEventListener("touchend", (event) => {
    if (swipeX === null || modal !== "viewer") return;
    const dx = event.changedTouches[0].clientX - swipeX;
    if (Math.abs(dx) > 55) step(dx < 0 ? 1 : -1);
    swipeX = null;
  });

  // Pointer capture keeps desktop reordering inside this instance. Touch users
  // keep vertical scrolling and tap-to-preview, including on a split pane.
  wall.addEventListener("pointerdown", (event) => {
    if (busy || event.button !== 0 || event.pointerType === "touch" || !event.target.closest(".paper")) return;
    const node = event.target.closest(".hanging");
    dragged = { node, x: event.clientX, y: event.clientY, id: event.pointerId };
  });
  wall.addEventListener("pointermove", (event) => {
    if (!dragged || dragged.id !== event.pointerId || !event.buttons) return;
    const { node, x, y, id } = dragged;
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (!dragged.active && Math.hypot(dx, dy) < 7) return;
    if (!dragged.active) wall.setPointerCapture(id);
    dragged.active = true;
    node.classList.add("dragging");
    node.style.translate = dx + "px " + dy + "px";
    const target = shadow.elementFromPoint(event.clientX, event.clientY)?.closest(".hanging");
    dragged.target?.classList.remove("target");
    dragged.target = target === node ? null : target;
    dragged.target?.classList.add("target");
  });
  function finishDrag(event) {
    if (!dragged) return;
    const { node, target, active } = dragged;
    dragged = null;
    if (!active) return;
    node.classList.remove("dragging");
    node.style.translate = "";
    target?.classList.remove("target");
    swallowClick = true;
    win.setTimeout(() => { swallowClick = false; }, 0);
    if (event.type === "pointerup" && target) {
      run(async () => {
        const undo = await album.edit("swap", node.dataset.photo, target.dataset.photo);
        render();
        announce("已交换照片挂位", undo);
      });
    }
  }
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) wall.addEventListener(name, finishDrag);
  win.addEventListener("blur", finishDrag, { signal });

  let over = 0;
  for (const name of ["dragenter", "dragover", "dragleave", "drop"]) {
    room.addEventListener(name, (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      if (!ready || busy || (modal && !["upload", "replace"].includes(modal))) return;
      if (name === "dragenter") over++;
      if (name === "dragover") event.dataTransfer.dropEffect = "copy";
      if (name === "dragleave") over = Math.max(0, over - 1);
      if (name === "drop") {
        over = 0;
        importFiles(Array.from(event.dataTransfer.files));
      }
      $(".cover").hidden = !over;
    });
  }

  room.dataset.theme = options.theme || "暖棉白";
  room.classList.toggle("overcast", options.sun === false);
  room.classList.toggle("gust", !!options.gust);
  setWind(wind);
  const scenery = $(".scenery");
  // The workspace is paused while the gallery is visible. Reuse its current
  // gauze, folds and branch silhouette in our own scoped, animated scene.
  const desk = container.getRootNode();
  if (desk.host) {
    const voile = desk.getElementById("voile")?.cloneNode(true);
    if (voile?.querySelector("#silk path")) {
      voile.classList.add("veil");
      $(".veil").replaceWith(voile);
    }
    const branches = desk.getElementById("boughs");
    const pattern = branches && win.getComputedStyle(branches).backgroundImage;
    if (/^url\(["']?data:image\/svg\+xml/.test(pattern)) $(".leaves").style.backgroundImage = pattern;
  }
  for (let i = 0; i < 20; i++) {
    const dot = element("i", "dust");
    dot.style.cssText = "left:" + i * 31 % 74 + "%;top:" + i * 13 % 98 + "%;animation-delay:-" + i * .7 + "s";
    scenery.append(dot);
  }
  room.focus({ preventScroll: true });
  const observer = new win.ResizeObserver(drawWall);
  observer.observe(scroll);
  $(".empty").hidden = false;
  $(".empty").textContent = "正在读取照片墙…";
  album.load().then(() => {
    if (signal.aborted) return;
    ready = true;
    render();
  }).catch(() => {
    if (signal.aborted) return;
    $(".empty").textContent = "照片墙索引不可用。请检查专用目录后重新打开，现有文件已保留。";
  });

  return () => {
    controller.abort();
    observer.disconnect();
    win.clearInterval(slideshow);
    win.clearTimeout(toastTimeout);
    host.remove();
  };
}

module.exports = { mountPhotoWall, layoutPrints };
