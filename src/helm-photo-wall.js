const { template, icon, samples } = require("./helm-photo-art.js");
const { createPhotoDisplay, cropPrint } = require("./helm-photo-display.js");
const { createPhotoLibrary } = require("./helm-photo-library.js");
const { normalizeHelmTheme } = require("./helm-themes.js");
const { adoptShadowStyle, replaceWithHtml, setHtml } = require("./dom-utils.js");
const style = require("./helm-photo-style.js");

// The original room lives entirely inside its Helm leaf. The artwork is local;
// a photo imported by the user is resolved only through the Vault library.
function mountPhotoWall(container, plugin, options = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const controller = new win.AbortController();
  const { signal } = controller;
  const album = createPhotoLibrary(plugin, samples);
  const host = doc.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  setHtml(shadow, template);
  adoptShadowStyle(shadow, win, style);
  container.append(host);
  const $ = (id) => shadow.getElementById(id);
  const all = (sel) => Array.from(shadow.querySelectorAll(sel));
  const room = shadow.querySelector(".room");
  const wall = $("wall"),
    prints = $("prints"),
    scroll = $("main"),
    viewer = $("viewer");
  const atlas = new win.Image();
  atlas.src = require("../build/album/prints.webp");
  const studio = new win.Image();
  studio.src = require("../build/album/sunroom.webp");
  room.style.setProperty("--print-atlas", 'url("' + atlas.src + '")');
  // The full-resolution window exceeds the size limit of CSS custom properties.
  studio.className = "studio-wall";
  studio.alt = "";
  $("scenery").prepend(studio);
  function paintTheme(value) {
    const theme = normalizeHelmTheme(value);
    if (room.dataset.theme === theme) return;
    room.dataset.theme = theme;
    room.classList.toggle("galleryWhite", theme === "gallery");
  }
  paintTheme(options.theme);
  if (options.sun === false) room.classList.add("soft-light");
  all("[data-icon]").forEach((node) => replaceWithHtml(node, icon(node.dataset.icon)));
  const motion = win.matchMedia?.("(prefers-reduced-motion: reduce)");
  let wind = options.wind !== false && !motion?.matches;
  const display = createPhotoDisplay({ room, wall, ropes: $("ropes"), prints, icon, wind, gust: options.gust });
  const positions = { wall: 0, grid: 0, favorites: 0 };
  const sortLabels = ["墙面顺序", "倒序排列", "名称排序"];
  const cache = new Map();
  let view = "wall",
    order = 0,
    ready = false,
    busy = false,
    deck = [],
    cursor = "",
    replacePath = "";
  let slideshow = 0,
    toastTimer = 0,
    swallowClick = false,
    dragged = null;
  const current = () => album.photos.find((p) => p.path === cursor);
  const collection = () => {
    const list = album.photos.filter((p) => view !== "favorites" || p.favorite);
    if (view !== "wall" && order === 1) list.reverse();
    if (view !== "wall" && order === 2)
      list.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
    return list;
  };
  const element = (tag, cls, text) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  function button(text, onclick, cls = "primary") {
    const btn = element("button", cls, text);
    btn.type = "button";
    btn.onclick = onclick;
    return btn;
  }
  function announce(message, undo) {
    if (signal.aborted) return;
    const toast = $("toast"),
      again = toast.querySelector("button");
    toast.querySelector("span").textContent = message;
    again.hidden = !undo;
    again.onclick = () =>
      run(async () => {
        await undo();
        toast.hidden = true;
        render();
      });
    win.clearTimeout(toastTimer);
    toast.hidden = false;
    toastTimer = win.setTimeout(
      () => {
        toast.hidden = true;
      },
      undo ? 8500 : 3000
    );
  }
  function run(operation) {
    if (busy || signal.aborted) return;
    busy = true;
    room.setAttribute("aria-busy", "true");
    return Promise.resolve()
      .then(operation)
      .catch((error) => {
        const message = /^(照片墙|不支持的图片|未能创建照片墙|图片无法|操作中止)/.test(error.message)
          ? error.message
          : "操作未完成，请检查照片目录后重试。";
        if ($("upload").open) $("importStatus").textContent = message;
        else announce(message);
      })
      .finally(() => {
        busy = false;
        room.removeAttribute("aria-busy");
      });
  }
  function art(photo) {
    if (photo.frame != null) {
      if (!cache.has(photo.frame)) cache.set(photo.frame, cropPrint(atlas, photo.frame));
      const source = cache.get(photo.frame),
        copy = doc.createElement("canvas");
      copy.width = source.width;
      copy.height = source.height;
      copy.getContext("2d").drawImage(source, 0, 0);
      copy.setAttribute("role", "img");
      copy.setAttribute("aria-label", photo.name);
      copy.style.setProperty("--width", Math.min(630, source.width * 3.2) + "px");
      return copy;
    }
    const img = new win.Image();
    img.alt = photo.name;
    img.draggable = false;
    img.onerror = () => {
      img.alt = "无法读取照片，请检查专用目录中的副本";
    };
    const url = album.resource(photo.path);
    if (url) img.src = url;
    else img.alt = "照片副本已移动";
    return img;
  }
  function updateHeart(el, p) {
    if (!el || !p) return;
    const state = p.favorite ? "取消收藏" : "收藏";
    el.setAttribute("aria-pressed", String(p.favorite));
    el.setAttribute("aria-label", state + " " + p.name);
    el.title = state;
  }
  function tile(photo) {
    const item = element("article", "tile");
    item.dataset.photo = photo.path;
    const thumb = button("", () => preview(photo.path), "thumb");
    thumb.append(art(photo), element("span", "", photo.name));
    const heart = button("", () => favorite(photo.path), "heart");
    setHtml(heart, icon("heart"));
    updateHeart(heart, photo);
    item.append(thumb, heart);
    return item;
  }
  function render() {
    if (signal.aborted) return;
    const list = collection(),
      hanging = view === "wall" && list.length > 0;
    room.classList.toggle("browse", !hanging);
    if (!hanging) setFocus(false);
    wall.hidden = !hanging;
    $("gallery").hidden = hanging;
    $("count").textContent = album.photos.length + " 张照片";
    for (const btn of all("[data-view]")) btn.setAttribute("aria-pressed", String(btn.dataset.view === view));
    for (const id of ["play", "prev", "next"]) $(id).disabled = !list.length;
    $("wind").hidden = $("focus").hidden = !hanging;
    for (const b of all(".dock b")) b.hidden = !hanging;
    shadow.querySelector(".dock").hidden = !list.length;
    $("tiles").replaceChildren();
    if (hanging) {
      display.draw(list.map((p) => ({ ...p, id: p.path, url: p.frame == null ? album.resource(p.path) : "" })));
      setWind(wind);
    } else {
      display.pause();
      $("galleryTitle").textContent = view === "favorites" ? "我的收藏" : "全部照片";
      $("results").textContent = list.length + " 张";
      $("sort").hidden = !list.length;
      $("sort").querySelector("span").textContent = sortLabels[order];
      $("tiles").replaceChildren(...list.map(tile));
      $("empty").hidden = !!list.length;
      if (!list.length) {
        const fav = view === "favorites";
        setHtml($("empty"), icon(fav ? "heart" : "photos"));
        $("empty").append(
          element(
            "p",
            "",
            fav ? "点击照片上的爱心，把喜欢的瞬间留在这里。" : "照片墙空了，挂上你喜欢的照片吧。"
          ),
          button(fav ? "浏览图库" : "添加照片", () => (fav ? switchView("grid") : upload()))
        );
      }
    }
  }
  function switchView(target, reset = false) {
    positions[view] = scroll.scrollTop;
    view = target;
    render();
    scroll.scrollTop = reset ? 0 : positions[target] || 0;
  }
  function setWind(value) {
    wind = value && !motion?.matches;
    const btn = $("wind"),
      tip = wind ? "关闭微风" : "开启微风";
    setHtml(btn, icon(wind ? "wind" : "still"));
    btn.dataset.tip = tip;
    btn.setAttribute("aria-pressed", String(wind));
    btn.setAttribute("aria-label", tip);
    room.classList.toggle("still", !wind);
    display.strength(wind ? (options.gust ? 1.46 : 1.08) : 0);
  }
  function setFocus(value) {
    room.classList.toggle("immersive", value);
    $("exitFocus").hidden = !value;
    if (!wall.hidden) display.layout();
  }

  // Native dialogs are scoped by the shadow tree. Inputs never go through the
  // desk quick-capture handler. Guard destructive edits against stale indexes.
  const openDialog = (dialog) => {
    if (!dialog.open) dialog.showModal();
    display.pause();
  };
  const hasModal = () => !!shadow.querySelector("dialog[open]");
  function auto(value) {
    win.clearInterval(slideshow);
    slideshow = 0;
    if (value && deck.length > 1) slideshow = win.setInterval(() => step(1), 4000);
    setHtml($("slideshow"), icon(slideshow ? "pause" : "play") + (slideshow ? "暂停播放" : "幻灯播放"));
  }
  function showPhoto(id) {
    const p = album.photos.find((p) => p.path === id);
    if (!p) return;
    cursor = id;
    $("position").textContent =
      String(deck.indexOf(id) + 1).padStart(2, "0") + " / " + String(deck.length).padStart(2, "0");
    $("enlarged").replaceChildren(art(p));
    $("caption").textContent = p.name;
    updateHeart($("viewHeart"), p);
    for (const name of ["back", "forward", "slideshow"]) $(name).disabled = deck.length < 2;
  }
  function preview(path, list = collection(), play = false) {
    deck = list.map((p) => p.path);
    if (!deck.includes(path)) return;
    showPhoto(path);
    openDialog(viewer);
    auto(play);
  }
  function step(by) {
    if (deck.length) showPhoto(deck[(deck.indexOf(cursor) + by + deck.length) % deck.length]);
  }
  function move(by, play = false) {
    const list = collection();
    if (!list.length) return;
    const index = list.findIndex((p) => p.path === cursor);
    const next = index < 0 ? (by < 0 ? list.length - 1 : 0) : (index + by + list.length) % list.length;
    preview(list[next].path, list, play);
  }
  function searchRows() {
    const query = $("query").value.trim().toLowerCase().split(/\s+/);
    const list = album.photos.filter((photo) =>
      query.every((q) => (photo.name + " " + (photo.tags || "")).toLowerCase().includes(q))
    );
    const hits = $("searchRows");
    hits.replaceChildren();
    for (const p of list) {
      const result = button("", () => preview(p.path, list), "search-row");
      result.append(art(p), element("span", "result-name", p.name));
      hits.append(result);
    }
    if (!list.length) hits.append(element("p", "", "没有匹配的照片。"));
  }
  function search() {
    $("query").value = "";
    searchRows();
    openDialog($("find"));
    $("query").focus();
  }
  function favorite(path) {
    return run(async () => {
      await album.edit("favorite", path);
      if (signal.aborted) return;
      const p = album.photos.find((p) => p.path === path);
      if (view === "favorites") render();
      for (const el of all("[data-photo]")) {
        if (el.dataset.photo === path) updateHeart(el.querySelector(".heart"), p);
      }
      if (viewer.open) updateHeart($("viewHeart"), current());
      else announce(p.favorite ? "已加入收藏" : "已取消收藏");
    });
  }
  function editName() {
    auto(false);
    $("name").value = current().name;
    openDialog($("editDialog"));
    $("name").select();
  }
  $("editForm").onsubmit = (event) => {
    event.preventDefault();
    const name = $("name").value.trim();
    if (!name) return;
    run(async () => {
      await album.edit("rename", cursor, name);
      if (signal.aborted) return;
      $("editDialog").close();
      render();
      showPhoto(cursor);
      display.pause();
    });
  };
  $("deleteOK").onclick = () =>
    run(async () => {
      const undo = await album.edit("remove", cursor);
      if (signal.aborted) return;
      for (const dialog of all("dialog[open]")) dialog.close();
      render();
      announce("已从墙上移除照片，原文件保留", undo);
    });
  async function requestFolder() {
    if (!await album.requestFolder(signal) || signal.aborted) return false;
    // Keep the original preview open on cancel. Once bound, discard dialogs
    // whose buttons and captions belonged to the previous album.
    for (const dialog of all("dialog[open]")) dialog.close();
    ready = true;
    switchView("wall", true);
    return true;
  }
  function upload(path = "") {
    auto(false);
    if (!album.bound()) return run(async () => {
      const sample = path && current()?.frame != null;
      if (!await requestFolder()) return;
      if (path) {
        // Never carry a replacement over to a different personal album.
        if (!sample || !album.photos.some(p => p.path === path && p.frame != null)) {
          return announce("已更换照片目录，请重新选择要替换的照片。");
        }
        preview(path);
      }
      upload(path);
    });
    replacePath = path;
    $("importTitle").textContent = path ? "替换照片" : "添加照片";
    $("files").multiple = !path;
    $("files").value = "";
    $("drop").hidden = false;
    const extras = $("photoExtras");
    extras.replaceChildren();
    const hasSamples = album.photos.some((p) => p.frame != null);
    const firstImport = hasSamples && album.photos.every((p) => p.frame != null);
    $("importStatus").textContent = path
      ? "新照片保留原挂位和收藏状态。原件与库内副本均保留。"
      : "副本及索引以普通文件保存在「" + plugin.settings.sunPhotoFolder + "」。" +
        (firstImport ? "首次导入默认移下示例照片。" : "");
    if (!path && hasSamples) {
      if (firstImport) {
        const label = element("label", "keep");
        const box = element("input");
        box.type = "checkbox";
        box.id = "keepSamples";
        label.append(box, "导入时保留示例照片");
        extras.append(label);
      }
      extras.append(
        button(
          "移下示例照片",
          () =>
            run(async () => {
              const undo = await album.hideSamples();
              if (signal.aborted) return;
              $("upload").close();
              render();
              announce("已移下示例照片", undo);
            }),
          "secondary"
        )
      );
    }
    if (!path) extras.append(button("从专用目录重新挂上", () => run(async () => {
      if (!await album.canImport()) {
        if (!await requestFolder()) return;
        upload();
      }
      relink();
    }), "secondary"));
    openDialog($("upload"));
  }
  function relink() {
    const paths = album.unlinked(),
      extras = $("photoExtras");
    $("drop").hidden = true;
    $("importTitle").textContent = "重新挂上";
    $("importStatus").textContent = paths.length
      ? "勾选专用目录里的照片即可重新挂上，无需复制。"
      : "没有可重新挂上的照片。";
    extras.replaceChildren();
    const list = element("div", "copies"),
      controls = element("div", "panel-foot");
    const apply = button("挂上所选照片", () =>
      run(async () => {
        const selection = Array.from(list.querySelectorAll(":checked"), (i) => i.value);
        if (!selection.length) return;
        const count = await album.relink(selection, measure, signal);
        if (signal.aborted) return;
        $("upload").close();
        switchView("wall", true);
        announce("已重新挂上 " + count + " 张照片");
      })
    );
    apply.disabled = true;
    for (const path of paths) {
      const node = element("label", "copy");
      const input = element("input");
      input.type = "checkbox";
      input.value = path;
      input.onchange = () => (apply.disabled = !list.querySelector(":checked"));
      node.append(input, art({ path, name: path }), element("span", "", path));
      list.append(node);
    }
    controls.append(
      button("返回", () => upload(), "secondary"),
      apply
    );
    extras.append(list, controls);
  }

  function importFiles(files) {
    if (!files.length) return;
    const replace = $("upload").open ? replacePath : "";
    const keepSamples = !!($("upload").open && $("keepSamples")?.checked);
    return run(async () => {
      $("files").value = "";
      if (!await album.canImport()) {
        if (!await requestFolder()) return;
        if (replace) return announce("已更换照片目录，请重新选择要替换的照片。");
      }
      $("files").disabled = true;
      const progress = (i, count) => {
        const msg = "正在添加 " + i + " / " + count;
        if ($("upload").open) $("importStatus").textContent = msg;
        else announce(msg);
      };
      try {
        const { added, skipped, failedVerification } = await album.importFiles(files, measure, {
          signal,
          progress,
          replace,
          keepSamples
        });
        if (signal.aborted) return;
        $("upload").close();
        if (replace) {
          const next = added[0].path;
          deck = deck.map((id) => (id === replace ? next : id));
          render();
          showPhoto(next);
          display.pause();
        } else {
          switchView("wall", true);
          announce(
            "已添加 " +
              added.length +
              " 张照片" +
              (skipped ? "，另有 " + skipped + " 张未能导入" : "") +
              (failedVerification ? "。部分副本未通过回读核验，请检查专用目录。" : "")
          );
        }
      } finally {
        $("files").disabled = false;
      }
    });
  }
  $("files").onchange = (e) => importFiles(Array.from(e.target.files));
  $("query").oninput = searchRows;
  $("query").onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) $("searchRows").querySelector("button")?.click();
  };
  $("helmBack").onclick = () => options.onClose?.();
  $("exitFocus").onclick = () => setFocus(false);
  const buttons = {
    wind: () => setWind(!wind),
    focus: () => setFocus(true),
    add: () => upload(),
    search,
    replace: () => upload(cursor),
    rename: editName,
    remove: () => {
      auto(false);
      openDialog($("deleteDialog"));
    },
    viewHeart: () => favorite(cursor),
    sort: () => {
      order = (order + 1) % 3;
      render();
    },
    play: () => move(0, true),
    prev: () => move(-1),
    next: () => move(1),
    back: () => step(-1),
    forward: () => step(1),
    slideshow: () => auto(!slideshow)
  };
  for (const [id, handler] of Object.entries(buttons))
    $(id).onclick = () => {
      if (ready && !busy) handler();
    };
  for (const tab of all("[data-view]"))
    tab.onclick = () => {
      if (ready && !busy) switchView(tab.dataset.view);
    };
  for (const close of all("[data-close]")) close.onclick = () => close.closest("dialog").close();
  for (const dialog of all("dialog")) {
    dialog.onclose = () => {
      if (signal.aborted) return;
      if (dialog === viewer && !viewer.open) {
        auto(false);
        $("enlarged").replaceChildren();
        if ($("find").open) searchRows();
      }
      if (!hasModal() && !wall.hidden) display.resume();
    };
    dialog.onclick = (event) => {
      if (dialog === viewer && event.target.classList.contains("view-body")) return viewer.close();
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (
        dialog === viewer ||
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        dialog.close();
    };
  }
  let swipeX = null;
  viewer.addEventListener(
    "touchstart",
    (event) => {
      swipeX = event.touches[0].clientX;
    },
    { passive: true }
  );
  viewer.addEventListener("touchend", (event) => {
    const dx = event.changedTouches[0].clientX - swipeX;
    if (swipeX !== null && Math.abs(dx) > 55) step(dx < 0 ? 1 : -1);
    swipeX = null;
  });
  prints.onclick = (event) => {
    if (swallowClick || busy || !ready) return;
    const item = event.target.closest(".hanging");
    if (!item) return;
    if (event.target.closest(".heart")) favorite(item.dataset.photo);
    else if (event.target.closest(".paper")) preview(item.dataset.photo);
  };
  room.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (
      !ready ||
      busy ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.isComposing ||
      event.target.matches("input")
    )
      return;
    if ($("editDialog").open || $("deleteDialog").open || $("upload").open) return;
    if (viewer.open) {
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
      if (event.code === "Space" && !event.target.closest("button")) {
        event.preventDefault();
        auto(!slideshow);
      }
      return;
    }
    if (hasModal()) return;
    if (event.key === "Escape") {
      if (room.classList.contains("immersive")) setFocus(false);
      else options.onClose?.();
    } else if (event.key === "/") {
      event.preventDefault();
      search();
    } else if (event.key === "ArrowLeft") move(-1);
    else if (event.key === "ArrowRight") move(1);
  });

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
    dragged.target?.classList.remove("droptarget");
    dragged.target = target === node ? null : target;
    dragged.target?.classList.add("droptarget");
  });
  function finishDrag(event) {
    if (!dragged) return;
    const { node, target, active } = dragged;
    dragged = null;
    if (!active) return;
    node.classList.remove("dragging");
    node.style.translate = "";
    target?.classList.remove("droptarget");
    swallowClick = true;
    win.setTimeout(() => {
      swallowClick = false;
    }, 0);
    if (event.type === "pointerup" && target) {
      run(async () => {
        const undo = await album.edit("swap", node.dataset.photo, target.dataset.photo);
        render();
        announce("已交换照片挂位", undo);
      });
    }
  }
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
    wall.addEventListener(name, finishDrag);
  win.addEventListener("blur", finishDrag, { signal });

  let over = 0;
  for (const name of ["dragenter", "dragover", "dragleave", "drop"]) {
    room.addEventListener(name, (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      if (!ready || busy || (hasModal() && !$("upload").open)) return;
      if (name === "dragenter") over++;
      if (name === "dragover") event.dataTransfer.dropEffect = "copy";
      if (name === "dragleave") over = Math.max(0, over - 1);
      if (name === "drop") {
        over = 0;
        importFiles(Array.from(event.dataTransfer.files));
      }
      $("fileCover").hidden = !over;
    });
  }

  const reduce = () => setWind(false);
  motion?.addEventListener?.("change", reduce, { signal });
  const unsubscribe = plugin.deskStore?.subscribe?.(() => paintTheme(plugin.deskStore.state.theme));
  room.focus({ preventScroll: true });
  const loaded = Promise.all([album.load().then(() => true, () => false), atlas.decode(), studio.decode()])
    .then(([valid]) => {
      if (signal.aborted) return;
      if (valid) {
        ready = true;
        render();
      } else {
        $("count").textContent = "目录不可用";
        wall.hidden = true;
        $("gallery").hidden = $("empty").hidden = false;
        $("empty").append(
          element("p", "", "照片目录或索引不可用。请检查文件，或重新绑定文件夹。已有文件均保留。"),
          button("重新绑定文件夹", () => run(requestFolder))
        );
      }
      if (!album.bound() && plugin.choosePhotoFolder) return run(requestFolder);
    })
    .catch(() => {
      if (signal.aborted) return;
      $("count").textContent = "加载失败";
      wall.hidden = true;
      $("gallery").hidden = false;
      $("empty").hidden = false;
      $("empty").textContent = "未能读取照片墙，请检查目录与索引后重新打开。已有文件均保留。";
    });
  function destroy() {
    unsubscribe?.();
    controller.abort();
    display.destroy();
    win.clearInterval(slideshow);
    win.clearTimeout(toastTimer);
    cache.clear();
    for (const dialog of all("dialog[open]")) dialog.close();
    host.remove();
  }
  // The offline showcase can seek the same simulation without faking clicks or opening a real Vault.
  return Object.assign(destroy, { loaded, seek: display.seek });
}
module.exports = { mountPhotoWall };
