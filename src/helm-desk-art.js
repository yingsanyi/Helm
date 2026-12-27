// Static template, rope textures, covers and icons from the supplied desk design.
const deskTemplate = `<div id="shell">
  <div id="scrim" hidden></div>
  <div id="room">
    <div id="daylight" aria-hidden="true">
      <div id="mural"></div>
    <svg id="voile" viewBox="0 0 100 900" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="weave"><stop stop-color="#fffbf1" stop-opacity=".92"/><stop offset=".35" stop-color="#fff6e4" stop-opacity=".59"/><stop offset="1" stop-color="#fffdf7" stop-opacity=".44"/></linearGradient>
        <linearGradient id="foldShine" x2="0" y2="1"><stop stop-color="#fffdf0"/><stop offset=".3" stop-color="#f9d6a1" stop-opacity=".15"/><stop offset=".66" stop-color="white"/><stop offset=".95" stop-color="#fff7e2"/></linearGradient>
        <pattern id="gauze" width="3" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-4)"><path d="M0 0H3M0 0V4" stroke-width=".48" stroke="#825a32" fill="none" opacity=".3"/></pattern>
      </defs>
      <g id="silk"></g>
    </svg>
    </div>
    <aside class="left" id="nav">
    <div class="brand"><img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0OCA1MiI+CiA8cGF0aCBkPSJNNCA0MCAxMCAxOSAyOSAyIDQwIDExIDQ1IDM4IDI2IDUwIDE3IDQ0WiIgZmlsbD0iIzI1M2QzNSIvPgogPHBhdGggZD0iTTEwIDE5IDI5IDIgMjQgMTcgMTQgMzAgNCA0MFoiIGZpbGw9IiM3OWEwOTIiLz4KIDxwYXRoIGQ9Ik0yOSAyIDQwIDExIDI0IDE3WiIgZmlsbD0iI2E4YmM5YSIvPgogPHBhdGggZD0iTTI0IDE3IDQwIDExIDM5IDI3IDI2IDUwIDIzIDMxWiIgZmlsbD0iIzM4NjA1MSIvPgogPHBhdGggZD0iTTI0IDE3IDIzIDMxIDI2IDUwIDE0IDMwWiIgZmlsbD0iIzU0ODU3NCIvPgogPHBhdGggZD0ibTM5IDI3IDYgMTEtMTkgMTJaIiBmaWxsPSIjMWQzNzMwIi8+CiA8cGF0aCBkPSJNMTQgMzAgMTcgNDQgNCA0MFoiIGZpbGw9IiMzNTVkNGQiLz4KIDxwYXRoIGQ9Im00MCAxMSA1IDI3LTYtMTFaIiBmaWxsPSIjNzg5NTg2Ii8+Cjwvc3ZnPgo=" alt=""><div><strong>Helm</strong><small>个人工作台</small></div><button class="square" data-action="nav" aria-label="收起导航" title="收起导航"><i data-icon="side"></i></button></div>
    <div class="navScroll">
      <button class="searchNav" data-action="search"><i data-icon="search"></i>搜索笔记 <kbd>⌘ K</kbd></button>
      <nav aria-label="主导航" id="groups"></nav>
      <div class="photoPromo">
        <button data-action="photo" title="进入拾光照片墙" aria-label="拾光照片墙"><span><i data-icon="image"></i>拾光照片墙</span></button>
      </div>
    </div>
    <div id="appearance">
      <button data-action="look" title="挂绳与外观" aria-label="挂绳与外观"><i data-icon="palette"></i>外观<span id="paletteDots" aria-hidden="true"></span></button>
      <button data-action="deskSettings" title="工作台设置" aria-label="工作台设置"><i data-icon="settings"></i>设置</button>
    </div>
  </aside>
  <section class="center">
    <header id="tools">
      <button class="square mobileMenu" data-action="nav" aria-label="显示导航" title="显示导航"><i data-icon="side"></i></button>
      <div class="capture">
        <button id="modeBtn" data-action="modes" aria-label="快速记录类型"></button>
        <input id="capture" placeholder="随手记灵感，输入 / 使用指令" aria-label="快速记录" autocomplete="off" maxlength="2000">
        <button class="key" aria-label="保存快速记录" data-action="capture"><i data-icon="return"></i></button>
        <section class="popup" id="modeMenu" hidden></section>
      </div>
      <div class="toolEnd">
        <button data-action="sun" id="sunlight" title="切换日照" aria-label="窗边日照"><i data-icon="sun"></i><span>日照</span></button>
        <button data-action="wind" id="breeze" title="切换微风效果" aria-label="微风效果"><i data-icon="wind"></i><span>微风</span></button>
        <button data-action="radar" id="radar" aria-label="14 天雷达"><i data-icon="radar"></i><span>14 天雷达</span><b id="radarCount">0</b></button>
        <button class="solid" data-action="new" id="new"><i data-icon="plus"></i><span>新建</span></button>
        <button class="square" data-action="timeline" aria-label="切换时间线" title="切换时间线"><i data-icon="aside"></i></button>
      </div>
    </header>
    <main id="surface">
      <div id="wallFrame"><div id="wallStage"><div id="board" aria-label="首页挂墙"></div></div></div>
      <p class="desk-slogan"><strong>在 0 与 1 之间，留一扇向阳的窗。</strong></p>
    </main>
    <main id="pageFrame" hidden>
      <div id="pageCord" aria-hidden="true"></div>
      <div class="deskPage">
        <i aria-hidden="true" class="clothespin pinLeft"></i>
        <i aria-hidden="true" class="clothespin pinRight"></i>
        <slot name="page"></slot>
      </div>
    </main>
  </section>
    <div id="sunRoom" aria-hidden="true">
      <div class="sunWash"></div><div id="rays"></div><div id="boughs"></div><div id="pollen"></div>
    </div>
  </div>
  <aside id="timeline" class="right">
    <div class="timelineHead"><h2>时间线</h2><time id="date"></time><button class="square" data-action="timeline" title="关闭时间线" aria-label="关闭时间线"><i data-icon="x"></i></button></div>
    <div class="energy"><span>今日精力</span><div id="energy"></div></div>
    <div id="logInput"><input id="mood" aria-label="记录今日状态" placeholder="记一句今日状态…" maxlength="360" autocomplete="off"><button data-action="mood" aria-label="记录"><i data-icon="return"></i></button></div>
    <div id="events"></div>
    <section id="deskCalendar" aria-label="月历" hidden></section>
    <section id="shelfCounts" aria-label="模块分布" hidden></section>
    <button class="archive" data-action="history"><i data-icon="history"></i>全部记录</button>
    <slot name="activity"></slot>
    <button class="activitySwitch" data-action="activityRail" aria-pressed="false"><i data-icon="cal"></i><span>近期动态与今日时间轴</span></button>
  </aside>
</div>
<dialog id="modal" class="modal"><div class="modal-h"><h2 id="modalTitle"></h2><button class="square" aria-label="关闭" data-action="close"><i data-icon="x"></i></button></div><div id="modalContent"></div></dialog>
<input type="file" id="mdImport" accept=".md,.markdown,.txt" multiple hidden>
<div id="toastHelm" role="status" hidden></div>
<div id="memory" hidden></div>`;
const Art = (() => {
  const paths = {
    side: '<rect x="3" y="4" width="18" height="16" rx="2.6"/><path d="M9 4v16"/>',
    aside: '<rect x="3" y="4" width="18" height="16" rx="2.6"/><path d="M15 4v16"/>',
    search: '<circle cx="10.5" cy="10.5" r="7"/><path d="M16 16l5 5"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    inbox: '<path d="M2.5 13 6 5h12l3.5 8v5q0 2-2 2h-15q-2 0-2-2zM3 13h5l2 3h4l2-3h5"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M16 8l-2.5 5.5L8 16l2.5-5.5Z"/>',
    bulb: '<path d="M9 17c0-4-4-4.5-4-9a7 7 0 0 1 14 0c0 4.5-4 5-4 9ZM9 20h6m-4 2h2m-1-7v-4"/>',
    canvas: '<path d="M5 4h11v8H5zM10 16v4h11v-8h-2M2 8v10h4"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m3 18 5-5 3 3 5-6 5 6"/>',
    template: '<path d="M14 2 4 14h7l-1 8 10-12h-7z"/>',
    palette:
      '<path d="M13 3C6 3 2 7 2 12s4 9 9 9c2 0 3-1 3-2.5S12.5 17 13 15.5c.6-1.5 2.2-1 4.2-1 7 .1 6.1-10.8-4.2-11.5Z"/><path d="M7 10h.1M10 7h.1M15 7h.1M18 10h.1M6.8 14h.1" stroke-width="2.5"/>',
    settings:
      '<path d="M3 6h4m4 0h10M3 12h11m4 0h3M3 18h4m4 0h10"/><circle cx="9" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    grip: '<path d="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01" stroke-width="3"/>',
    moveDown: '<path d="M12 4v16m-7-7 7 7 7-7"/>',
    expandMap: '<path d="M6 18 18 6M6 6h12v12"/>',
    expandShelf: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6"/>',
    restoreShelf: '<path d="M3 9h6V3m12 6h-6V3M9 21v-6H3m12 6v-6h6"/>',
    trends: '<path d="M3 19V5m0 14h18M6 14l5-5 3 3 7-8m-6 0h6v6"/>',
    activityWave: '<path d="M2 12h4l3-8 5 16 3-8h5" stroke-linecap="round" stroke-linejoin="round"/>',
    distribution: '<path d="M2 19 10 5l8 14H2Zm11.5-8 2.5-4 6 12h-4M7 10l3 2 2.5-2" stroke-linejoin="round"/>',
    repository: '<circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><path d="M6 8v8M18 8c0 7-12 1-12 8"/>',
    swap: '<path d="M3 8h17l-4-4M21 16H4l4 4"/>',
    heatmap: '<g fill="currentColor" stroke="none"><rect x="2" y="2" width="5.5" height="5.5" rx="1.4" opacity=".4"/><rect x="9" y="2" width="5.5" height="5.5" rx="1.4"/><rect x="16" y="2" width="5.5" height="5.5" rx="1.4" opacity=".5"/><rect x="2" y="9" width="5.5" height="5.5" rx="1.4" opacity=".7"/><rect x="9" y="9" width="5.5" height="5.5" rx="1.4" opacity=".45"/><rect x="16" y="9" width="5.5" height="5.5" rx="1.4"/><rect x="2" y="16" width="5.5" height="5.5" rx="1.4"/><rect x="9" y="16" width="5.5" height="5.5" rx="1.4" opacity=".75"/><rect x="16" y="16" width="5.5" height="5.5" rx="1.4" opacity=".3"/></g>',
    more: '<path stroke-width="3" stroke-linecap="round" d="M5 12h.01M12 12h.01M19 12h.01"/>',
    folder: '<path d="M2.5 7V5a2 2 0 0 1 2-2H10l2.5 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2ZM3 9h18"/>',
    x: '<path d="m6 6 12 12M6 18 18 6"/>',
    sun: '<circle cx="12" cy="12" r="4.3"/><path d="M12 1v3m7.8.2-2.1 2.1M23 12h-3m-.2 7.8-2.1-2.1M12 23v-3m-7.8-.2 2.1-2.1M1 12h3m.2-7.8 2.1 2.1"/>',
    wind: '<path d="M3 8h10a3 3 0 1 0-3-4M2 12h17a3 3 0 1 0-2-5M5 16h8a3 3 0 1 1-3 4"/>',
    radar: '<path d="M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 8-8"/><circle cx="12" cy="12" r="1"/>',
    return: '<path d="M20 5v8q0 2-2 2H4m5-5-5 5 5 5"/>',
    history: '<path d="M3 5v5h5m-4-1a8.5 8.5 0 1 1 1 8m7-10v5l3 2"/>',
    focus:
      '<circle cx="12" cy="12" r="8.8"/><circle cx="12" cy="12" r="4.8"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    timer: '<circle cx="12" cy="13.5" r="8"/><path d="M12 9v4.5l2 1.5M9 2h6m-3 0v3m6 2 2-2"/>',
    play: '<path fill="currentColor" d="m7 5 12 7-12 7z"/>',
    pause: '<path d="M8.5 5v14m7-14v14" stroke-width="4"/>',
    research: '<path d="M9 3h6m-5 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M7 15c3-2 6 2 10 0"/>',
    book: '<path d="M12 6C9 4 5 4 2 5v14c3-1.1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"/>',
    spark: '<path d="M10 4c1.3 6 2 7 8 8-6 1-6.7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-8Zm9-3v6m-3-3h6m-2 13v4m-2-2h4"/>',
    finance: '<path d="M3 4v16h18M6 15l5-6 4 3 6-8m-5 0h5v5"/>',
    drone: '<path d="m6 6 12 12M18 6 6 18M9 5a4 4 0 1 0-4 4m10-4a4 4 0 1 1 4 4m0 6a4 4 0 1 1-4 4M5 15a4 4 0 1 0 4 4"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
    file: '<path d="M13 2H6q-2 0-2 2v16q0 2 2 2h12q2 0 2-2V9ZM13 2v7h7m-12 4h8m-8 4h6"/>',
    edit: '<path d="M12 4H5q-2 0-2 2v13q0 2 2 2h13q2 0 2-2v-7M9 15l1-4 9-9 3 3-9 9zM17 4l3 3"/>',
    reset: '<path d="M4 4v6h6M4 10a8.5 8.5 0 1 1 .7 6"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="m3 3 18 18M9 5.5c8-2 13 6.5 13 6.5l-3 4m-3 2c-7 4-14-6-14-6s1-3 4-5"/>',
    check: '<path d="m4 12 5 5L20 6" stroke-width="2.6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    hour: '<path d="M6 3h12M6 21h12M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    tag: '<path d="M3 3v8l10 10 8-8L11 3Z"/><circle cx="8" cy="8" r="1.2"/>',
    pin: '<path d="M9 3h6M10 3v6l-4 6h12l-4-6V3m-2 12v6"/>',
    upload: '<path d="M4 14v6h16v-6m-8 2V3m-5 5 5-5 5 5"/>',
    moon: '<path d="M19 16A9 9 0 0 1 8 4a9 9 0 1 0 11 12Z"/>',
    trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/>'
  };
  function icon(id) {
    return (
      '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      (paths[id] || paths.file) +
      "</svg>"
    );
  }
  function rope(i, kind) {
    const p = "M10 9 Q500 53 990 9";
    const stroke = (color, w, more = "") =>
      '<path d="' + p + '" fill="none" stroke="' + color + '" stroke-width="' + w + '" ' + more + "/>";
    let fiber =
      stroke("#67432b", 4) +
      stroke("#bb8b56", 3.5) +
      stroke("#ffdfad", 1.45, 'transform="translate(0 -.85)"') +
      stroke("#53361c8a", 3.6, 'stroke-dasharray=".8 3.3"') +
      stroke("#fff4d4b0", 1, 'stroke-dasharray="2 3" transform="translate(0 -1.2)"');
    if (kind === "织带")
      fiber = stroke("#394f44", 8) + stroke("#78917a", 6) + stroke("#e3e3be", 1.3, 'stroke-dasharray="3 4"');
    if (kind === "皮绳")
      fiber = stroke("#4f2e1a", 5.5) + stroke("#914825", 4) + stroke("#e49b61", 1.2, 'transform="translate(0 -1)"');
    if (kind === "滚珠链")
      fiber =
        stroke("#695e4e", 1.4) +
        stroke("#5b5041", 5, 'stroke-dasharray=".1 6.2" stroke-linecap="round"') +
        stroke("#eee7d8", 3, 'stroke-dasharray=".1 6.2" stroke-linecap="round" transform="translate(0 -.9)"');
    return (
      '<div class="cord"><svg viewBox="0 0 1000 45" preserveAspectRatio="none" aria-hidden="true">' +
      fiber +
      "</svg><i></i><i></i></div>"
    );
  }
  function cover(n) {
    const art = [
      '<path d="M0 0h52v76H0" fill="#28483e"/><path d="M26 34 43 43 26 53 9 43z M9 43v13l17 10 17-10V43M26 53v13 M9 49l17 10 17-10M17 39l18 9m-18 0 18-9" fill="none" stroke="#d3c087" stroke-width=".85"/><text x="6" y="13">Container</text><text x="6" y="21">Isolation</text>',
      '<path d="M0 0h52v76H0" fill="#ce8841"/><path d="M0 44 52 26v50H0" fill="#eabe78"/><path d="M3 65 43 32M15 75 51 44M32 76 52 55M12 44 44 76M0 51 24 76M29 36l23 23" stroke="#78432b" fill="none"/><circle cx="32" cy="55" r="12" fill="#a84b2a"/><text x="6" y="13">DATA</text><text x="6" y="22">INTENSIVE</text>',
      '<path d="M0 0h52v76H0" fill="#425c79"/><path d="M6 65 19 42 33 58 44 34M6 65 33 58 44 69M19 42l25-8" stroke="#c6dde7" fill="none"/><g fill="#e8eef0"><circle cx="19" cy="42" r="3"/><circle cx="6" cy="65" r="2"/><circle cx="33" cy="58" r="3"/><circle cx="44" cy="34" r="2"/></g><text x="6" y="14">ZERO</text><text x="6" y="23">TRUST</text>'
    ];
    return (
      '<svg class="bookCover" aria-hidden="true" viewBox="0 0 52 76" fill="#fff6de" font-family="Georgia,serif" font-size="7.8" font-weight="700">' +
      art[n % 3] +
      '<path d="M1 0v76" stroke="#0e192041" stroke-width="4"/><path d="M4 0v76" stroke="#fff9e13b"/></svg>'
    );
  }
  function landscape() {
    // 水墨远山采用可重复的分形轮廓。插图不改变笔记正文的可读区域。
    let seed = 288,
      rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ridge = (y, fill) => {
      let d = "M0 90";
      for (let x = 0; x <= 340; x += 2) {
        const k = x / 34,
          j = Math.floor(k),
          t = k - j;
        d += "L" + x + " " + (y[j] * (1 - t) + (y[j + 1] ?? y[j]) * t + rnd() * 3.6).toFixed(1);
      }
      return '<path d="' + d + 'L340 90Z" fill="' + fill + '"/>';
    };
    let trees = "";
    for (let i = 0; i < 110; i++) {
      const x = rnd() * 340,
        h = 3 + Math.pow(rnd(), 3) * 22,
        y = 76 + Math.sin(x * 0.025) * 6;
      trees +=
        '<path transform="translate(' +
        x +
        " " +
        y +
        ") scale(" +
        h / 20 +
        ')" d="M0 0v-21l-3 8 1.5-1-3 7L-2-9l-4 7H6L2-9l2 2-3-7 1 1L0-21Z" fill="#486859" opacity="' +
        (0.18 + rnd() * 0.44) +
        '"/>';
    }
    return (
      '<svg class="mountains" viewBox="0 0 340 90" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="mist" x2="0%" y2="100%"><stop offset="35%" stop-color="#f9f6ea" stop-opacity="0"/><stop offset="99%" stop-color="#fffdf7" stop-opacity=".9"/></linearGradient></defs><circle cx="237" cy="27" r="17" fill="#e9a769" opacity=".85"/><path d="m163 19q5-1 8 3 2-5 8-5m7-8q4 0 6 3 2-4 6-4m-51 19q4 0 5 2 1-3 5-3" fill="none" stroke="#44584a" stroke-width="1.2"/>' +
      ridge([40, 21, 37, 33, 53, 44, 27, 37, 22, 39, 26], "#e0e1cf") +
      ridge([26, 38, 46, 56, 48, 63, 54, 44, 34, 23, 12], "#b7c8b5") +
      ridge([29, 17, 39, 45, 57, 66, 59, 60, 48, 36, 41], "#8eaa9a") +
      ridge([52, 48, 56, 64, 71, 61, 51, 55, 38, 53, 39], "#658878") +
      ridge([58, 63, 72, 75, 79, 68, 73, 64, 63, 49, 48], "#456b5f") +
      trees +
      '<rect width="340" height="90" fill="url(#mist)"/></svg>'
    );
  }
  return { icon, rope, cover, landscape: landscape() };
})();
module.exports = { Art, deskTemplate };
