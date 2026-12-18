// Original 拾光 artwork and controls from Helm_挂绳工作台.html.
const template = `<div class="room" tabindex="-1" role="region" aria-label="拾光照片墙">
<div id="scenery" aria-hidden="true"><div class="light"></div></div>
<header id="header">
  <div class="signature">
    <button id="helmBack" class="glass" aria-label="返回工作台" title="返回工作台"><i data-icon="left"></i><span>工作台</span></button>
    <img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0OCA0OCIgZmlsbD0ibm9uZSI+CiAgPGcgdHJhbnNmb3JtPSJyb3RhdGUoLTEwIDI0IDI0KSI+CiAgICA8cmVjdCB4PSI1IiB5PSI3IiB3aWR0aD0iMzUiIGhlaWdodD0iMzYiIHJ4PSI2IiBmaWxsPSIjNDUyZDFlIi8+CiAgICA8cGF0aCBkPSJNOSAyOWM1LTQgNy01IDExLTRzNSAzIDkgMSA1LTUgNy02djEySDl6IiBmaWxsPSIjZjdkZWFlIi8+CiAgICA8Y2lyY2xlIGN4PSIxOSIgY3k9IjE4IiByPSI0LjYiIGZpbGw9IiNmZmVmZDEiLz4KICA8L2c+CiAgPHBhdGggZD0iTTM4IDFjMS4yIDcgMi45IDkgOSAxMC02LjEgMS03LjggMy05IDEwLTEtNy0zLTktOS0xMCA2LTEgOC0zIDktMTBaIiBmaWxsPSIjOWU1NjJhIiBzdHJva2U9IiNmZmY0ZTMiIHN0cm9rZS13aWR0aD0iMS42NSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L3N2Zz4K" alt="" width="42" height="42">
    <h1>拾光</h1><span class="brand-line"></span><span id="count">24 张照片</span>
  </div>
  <nav class="glass tabs" aria-label="工作台视图">
    <button data-view="wall" aria-pressed="true"><i data-icon="photos"></i>照片墙</button>
    <button data-view="grid" aria-pressed="false"><i data-icon="grid"></i>图库</button>
    <button data-view="favorites" aria-pressed="false"><i data-icon="heart"></i>收藏</button>
  </nav>
  <div class="tools">
    <button class="glass round" id="search" aria-label="搜索照片" title="搜索照片 ( / )"><i data-icon="search"></i></button>
    <button class="primary" id="add" aria-label="添加照片"><i data-icon="plus"></i><span>添加照片</span></button>
  </div>
</header>
<main id="main">
  <section id="wall" aria-label="挂绳照片墙">
    <svg id="ropes" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"></svg>
    <div id="prints"></div>
  </section>
  <section id="gallery" aria-label="图库" hidden>
    <div class="gallery-head">
      <h2 id="galleryTitle">全部照片</h2><span id="results"></span>
      <button id="sort" class="text-icon"><i data-icon="sort"></i><span>墙面顺序</span></button>
    </div>
    <div id="tiles"></div>
    <div id="empty" hidden></div>
  </section>
</main>
<div class="dock glass" role="toolbar" aria-label="照片墙控制">
  <button id="wind" aria-label="关闭微风" aria-pressed="true" data-tip="关闭微风"><i data-icon="wind"></i></button>
  <b></b>
  <button id="prev" data-tip="上一张" aria-label="上一张"><i data-icon="prev"></i></button>
  <button id="play" data-tip="播放幻灯片" aria-label="播放幻灯片"><i data-icon="play"></i></button>
  <button id="next" data-tip="下一张" aria-label="下一张"><i data-icon="next"></i></button>
  <b></b>
  <button id="focus" data-tip="沉浸模式" aria-label="沉浸模式"><i data-icon="expand"></i></button>
</div>
<button class="glass round" id="exitFocus" aria-label="退出沉浸模式" title="退出沉浸模式 (Esc)" hidden><i data-icon="shrink"></i></button>
<dialog id="find" class="panel">
  <div class="field"><i data-icon="search"></i><input type="search" id="query" autocomplete="off" placeholder="搜索照片名称、景物…" aria-label="搜索照片名称或景物"><button class="ghost" data-close aria-label="关闭搜索"><i data-icon="x"></i></button></div>
  <div id="searchRows"></div>
</dialog>
<dialog class="panel" id="upload">
  <div class="panel-head"><h2 id="importTitle">添加照片</h2><button data-close class="ghost" aria-label="关闭"><i data-icon="x"></i></button></div>
  <label class="dropzone" id="drop">
    <input type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" multiple id="files">
    <i data-icon="imagePlus"></i>
    <strong>选择照片，或拖到这里</strong>
    <small>支持 JPG、PNG、WebP、AVIF 和 GIF</small>
  </label>
  <div id="photoExtras"></div>
  <p id="importStatus" role="status">照片副本和索引保存在当前 Vault 的专用目录中。</p>
</dialog>
<dialog id="viewer" aria-label="照片预览">
  <div class="viewer-head">
    <span id="position"></span>
    <div>
      <button id="viewHeart" aria-label="收藏" title="收藏"><i data-icon="heart"></i></button>
      <button id="replace" aria-label="替换照片" title="替换照片"><i data-icon="imagePlus"></i></button>
      <button id="rename" aria-label="重命名" title="重命名"><i data-icon="edit"></i></button>
      <button id="remove" aria-label="移除照片" title="移除照片"><i data-icon="trash"></i></button>
      <span></span><button data-close aria-label="关闭预览" title="关闭 (Esc)"><i data-icon="x"></i></button>
    </div>
  </div>
  <div class="view-body">
    <button id="back" aria-label="上一张照片"><i data-icon="left"></i></button>
    <figure>
      <div id="enlarged"></div>
      <figcaption id="caption"></figcaption>
    </figure>
    <button id="forward" aria-label="下一张照片"><i data-icon="right"></i></button>
  </div>
  <div class="view-foot">
    <button id="slideshow" class="text-icon"><i data-icon="play"></i>幻灯播放</button>
  </div>
</dialog>
<dialog id="editDialog" class="panel">
  <form id="editForm"><div class="panel-head"><h2>重命名照片</h2><button data-close class="ghost" type="button" aria-label="取消"><i data-icon="x"></i></button></div>
  <input id="name" required maxlength="60" aria-label="照片名称" autocomplete="off">
  <div class="panel-foot"><button data-close type="button">取消</button><button type="submit" class="primary">保存</button></div>
  </form>
</dialog>
<dialog id="deleteDialog" class="panel">
  <h2>移除这张照片？</h2><p>照片会从墙面、图库和收藏中移除，设备原件和库内副本会保留。</p>
  <div class="panel-foot"><button data-close>取消</button><button id="deleteOK" class="primary">确认移除</button></div>
</dialog>
<div id="toast" role="status" hidden><span></span><button hidden>撤销</button></div>
<div id="fileCover" hidden><div><i data-icon="imagePlus"></i>松开即可添加到照片墙</div></div>
</div>`;
const icons = {
  photos:
    '<rect x="3" y="5.5" width="18" height="15" rx="2.5"/><path d="M7 2.5h10M3 16l5-4 4 3 4-4 5 5"/><circle cx="9" cy="9.5" r="1" fill="currentColor" stroke="none"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  heart:
    '<path d="M20.6 5.6c-2.4-2.6-6-2.3-8.6.7-2.6-3-6.2-3.3-8.6-.7C.5 8.9 2.4 13.3 5 15.8l7 5.1 7-5.1c2.6-2.5 4.5-6.9 1.6-10.2z"/>',
  search: '<circle cx="10.75" cy="10.75" r="7.25"/><path d="m16 16 5 5"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  wind: '<path d="M3 8h10.5A3 3 0 1 0 10.6 4M2 12h17a3 3 0 1 0-2.3-5M5 16h8a3 3 0 1 1-2.8 4"/>',
  still:
    '<path d="M4 8h3m5 0h1.5A3 3 0 1 0 10.6 4M2 12h7m7 0h3a3 3 0 1 0-2.3-5M5 16h7.5a3 3 0 1 1-2.8 4M3 3l18 18"/>',
  next: '<path d="M5 4.8Q5 3.3 6.5 4.3L16 11q1.5 1 0 2l-9.5 6.7Q5 20.7 5 19.2Z" fill="currentColor" stroke="none"/><path d="M19 5v14" stroke-width="2.5"/>',
  prev: '<g transform="translate(24 0) scale(-1 1)"><path d="M5 4.8Q5 3.3 6.5 4.3L16 11q1.5 1 0 2l-9.5 6.7Q5 20.7 5 19.2Z" fill="currentColor" stroke="none"/><path d="M19 5v14" stroke-width="2.5"/></g>',
  play: '<path d="M6 4.6c0-1.1 1.15-1.7 2.1-1.15l12 7.4a1.36 1.36 0 0 1 0 2.3l-12 7.4C7.15 21.1 6 20.5 6 19.4Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  expand: '<path d="M9 3H5q-2 0-2 2v4m12-6h4q2 0 2 2v4M3 15v4q0 2 2 2h4m12-6v4q0 2-2 2h-4"/>',
  shrink: '<path d="M9 3v4q0 2-2 2H3m12-6v4q0 2 2 2h4M3 15h4q2 0 2 2v4m12-6h-4q-2 0-2 2v4"/>',
  x: '<path d="m5 5 14 14M5 19 19 5"/>',
  sort: '<path d="M3 6h18M3 12h13M3 18h8"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  edit: '<path d="m15 5 4 4m-16 12 5-1L21 7q1.5-1.5-1-4T16 2L3.8 15.7z"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 13q0 2 2 2h8q2 0 2-2l1-13m-9 4v7m4-7v7"/>',
  imagePlus:
    '<path d="M12 4H5q-2 0-2 2v13q0 2 2 2h13q2 0 2-2v-7M3 17l5-4 4 3 4-4 4 4M19 2v7m-3.5-3.5h7"/><circle cx="8.5" cy="9" r="1.2"/>'
};
function icon(name) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">' +
    icons[name] +
    "</svg>"
  );
}
const titles = [
  ["浪花拍岸", "海浪 海边 夏天 浪花 大海"],
  ["樱花电车", "火车 春天 铁路 街道"],
  ["云朵来信", "蓝天 白云 夏天"],
  ["向日葵田", "花朵 夏天 阳光 黄色"],
  ["海边栈桥", "黑白 大海 码头"],
  ["山间晴日", "山川 云朵 绿意"],
  ["树隙微光", "树林 阳光 树叶 绿色"],
  ["奔向大海", "海边 沙滩 孩子 夏天"],
  ["海湾小镇", "海边 红屋顶 港湾 城市"],
  ["老街午后", "巷子 房子 灯笼 街道"],
  ["橘子海", "大海 日落 夕阳 黄昏 晚霞"],
  ["单车与树影", "自行车 街头 黑白"],
  ["富士山下", "雪山 田野 日本"],
  ["守望灯塔", "海岸 黑白 大海"],
  ["入夜时分", "夜景 城市 灯光"],
  ["山野花开", "山坡 草地 绿意 野花"],
  ["海边车站", "铁轨 大海 车站 夏天"],
  ["窗前红花", "绿叶 花朵 红色"],
  ["波光粼粼", "海面 阳光 水面 大海"],
  ["通往海的路", "小巷 蓝天 大海 街道"],
  ["绣球花巷", "花朵 街道 房子 小路"],
  ["晚霞漫天", "黄昏 夕阳 日落 天空"],
  ["潮汐", "黑白 海浪 沙滩 海边"],
  ["港湾灯火", "夜景 城市 大海 海岸 夜晚"]
];
const samples = titles.map(([name, tags], frame) => ({
  path: "sample-" + String(frame + 1).padStart(2, "0") + ".webp",
  frame,
  name,
  tags,
  favorite: false,
  ratio: 1.25
}));
module.exports = { template, icon, samples };
