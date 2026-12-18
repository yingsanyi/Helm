// Isolated in the photo wall shadow tree. All measurements follow the Helm pane.
module.exports = `
:host { position:relative; width:100%; height:100%; display:block; container-type:size; isolation:isolate; overflow:hidden; }
* { box-sizing:border-box; }
[hidden] { display:none!important; }
.room {
  --ink:#412c1d; --muted:#745e4e; --accent:#533421; --panel:#fff9ee; --glass:#fff7e6d9;
  --border:#fffaebb3; --head:96px; --paper:#fffaf0;
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  position:absolute; inset:0; overflow:hidden; isolation:isolate; color:var(--ink); background:#efdcbd;
  color-scheme:light; -webkit-font-smoothing:antialiased;
}
.room[data-theme="复古斑驳"] {
  --ink:#4d2c18; --accent:#774126; --panel:#f6e7cb; --paper:#f7e4bd; --glass:#f5e3c6df;
}
.room[data-theme="清晰绿"] {
  --ink:#143c2d; --muted:#356b55; --accent:#175d42; --panel:#f7fff9; --glass:#edfff4dd; --paper:#f4fbf8;
}
.room[data-theme="画廊白"] {
  --ink:#282b2c; --muted:#606563; --accent:#37433d; --panel:#fdfefd; --glass:#ffffffdb; --paper:#fff;
}
button, input, select { font:inherit; color:inherit; }
button, .flex { display:flex; align-items:center; justify-content:center; gap:8px; }
button {
  cursor:pointer; border:none; background:transparent; padding:0; line-height:1.35; border-radius:24px;
  touch-action:manipulation; transition:background .2s,opacity .2s,transform .2s;
}
button:disabled { opacity:.48; cursor:default; }
button:hover:not(:disabled) { background:#ffffff9e; }
button:focus-visible, input:focus-visible, .drop:focus-within { outline:3px solid #ad6724; outline-offset:3px; }
button svg, .ico { width:20px; height:20px; flex:none; pointer-events:none; }
img { display:block; user-select:none; -webkit-user-drag:none; }
h1,h2,p,figure { margin:0; }
small { font-size:12px; color:var(--muted); }
.glass {
  border:1px solid var(--border); background:var(--glass);
  box-shadow:0 5px 17px #5333181c,0 1px 4px #53331815,inset 0 1px #ffffff54;
  backdrop-filter:blur(18px) saturate(1.18);
}
.scenery,.light,.leaves,.veil { position:absolute; pointer-events:none; }
.scenery {
  inset:0; z-index:-1; overflow:hidden;
  background:var(--wall-art,linear-gradient(117deg,#fff7e6 5%,#e4c598 65%,#cfaa7f 100%)) center/cover no-repeat;
}
.scenery:after {
  content:""; position:absolute; inset:0;
  background:linear-gradient(168deg,#fff4da0a,transparent 35%,#40241316 83%,#41251220);
}
[data-theme="画廊白"] .scenery { filter:grayscale(.88) brightness(1.08); }
[data-theme="复古斑驳"] .scenery { filter:sepia(.6) contrast(1.12); }
[data-theme="清晰绿"] .scenery { background-color:#cceed4; background-blend-mode:luminosity; }
.veil {
  left:-7%; top:-1%; bottom:-4%; width:19%; transform-origin:top left;
  mask-image:linear-gradient(90deg,#000 30%,transparent);
  background:repeating-linear-gradient(95deg,#fffdf189,#c3956938 18%,#fffdf9cc 30%,#fffdf172 45%);
  animation:drape 6s alternate ease-in-out infinite;
}
svg.veil {
  left:-3%; width:22%; height:103%; overflow:visible; opacity:var(--silk,.4);
  background:none; mask-image:linear-gradient(90deg,transparent,#000 36%,#000b);
}
svg.veil #silk { transform-origin:top center; animation:pleat 4.4s ease-in-out alternate infinite; }
.light {
  inset:-15%; background:linear-gradient(123deg,transparent 11%,#fff5aa59 15%,transparent 18%,#ffefb049 23%,transparent 32%,#ffffdb4d 37%,transparent 52%);
  mix-blend-mode:screen; animation:shine 12s ease-in-out alternate infinite;
}
.leaves {
  inset:-5%; opacity:.13; filter:blur(7px);
  background:radial-gradient(ellipse 6% 2% at 80% 32%,#504223 54%,transparent 62%),
    radial-gradient(ellipse 4% 7% at 86% 23%,#504223 50%,transparent 66%),
    radial-gradient(ellipse 7% 3% at 96% 35%,#504223 55%,transparent 66%),
    radial-gradient(ellipse 4% 8% at 78% 46%,#504223 46%,transparent 62%),
    linear-gradient(150deg,transparent 66%,#48330f 67%,transparent 68%) right top/42% 49% no-repeat;
  transform-origin:top right; animation:leaves 7s ease-in-out infinite alternate;
}
.dust { position:absolute; border-radius:50%; width:2px; height:2px; background:#fffee7; box-shadow:0 0 6px 2px #fff4bd88; animation:dust 7s ease-in-out infinite alternate; }
@keyframes shine { from {transform:translateX(-5%);opacity:.5} to {transform:translateX(7%);opacity:.98} }
@keyframes drape { to { transform:skewX(4deg) scaleX(1.24) } }
@keyframes pleat { to { transform:scaleX(.95) skewX(1.2deg) } }
@keyframes leaves { to { transform:rotate(2deg) translate(-7px,7px) } }
@keyframes dust { from {opacity:.16} to { transform:translate(27px,-40px);opacity:.9 } }
.overcast .light,.overcast .leaves,.overcast .dust,.still .dust { display:none; }
.room:is(.still,.paused) .scenery *, .room:is(.still,.paused) #silk { animation-play-state:paused; }
header, .dock, .exit { position:absolute; z-index:12; }
header {
  top:0; left:0; right:0; display:flex; align-items:center; justify-content:space-between;
  padding:clamp(16px,2.7cqh,30px) clamp(22px,3cqw,62px) 14px; user-select:none;
  background:linear-gradient(180deg,var(--glass),transparent); pointer-events:none;
}
header>* { pointer-events:auto; }
.brand { gap:12px; text-shadow:0 1px 8px #ffefcf,0 0 17px #fff6db; white-space:nowrap; }
.back { padding:9px 14px 9px 10px; font-weight:560; gap:4px; }
.brand .stamp { width:34px; height:34px; padding:6px 6px 8px; border-radius:5px; transform:rotate(-9deg); background:var(--accent); color:var(--panel); }
h1 { font:750 27px/1.15 "Songti SC",STSong,"Noto Serif CJK SC",serif; letter-spacing:.09em; }
.count { border-left:1px solid #64462961; padding-left:12px; font-weight:550; }
.tabs,.dock { display:flex; align-items:center; border-radius:100px; }
.tabs { position:absolute; left:50%; transform:translateX(-50%); padding:5px; gap:3px; }
.tabs button { white-space:nowrap; font-size:15px; font-weight:550; height:38px; padding-inline:19px; }
.tabs button svg { width:18px; height:18px; }
.tabs button[aria-pressed=true] { background:var(--panel); box-shadow:0 2px 7px #51301221,0 0 1px #45290038; font-weight:650; }
.circle { width:42px; height:42px; border-radius:50%; }
.primary { background:var(--accent); color:var(--panel); padding:0 20px; min-height:44px; font-weight:550; box-shadow:0 3px 10px #49250b26; }
.primary:hover:not(:disabled) { background:color-mix(in srgb,var(--accent) 82%,white); }
.dock { bottom:clamp(16px,2.6cqh,34px); left:50%; transform:translateX(-50%); padding:7px 11px; gap:4px; }
.dock i { width:1px; height:20px; background:#58371c38; margin-inline:4px; }
.dock .primary { padding:0; width:44px; }
.dock button[aria-pressed=true] { color:#9c5517; }
.exit { right:20px; top:16px; opacity:.56; }
.exit:hover,.exit:focus-visible { opacity:1; }
.immersive header,.immersive .dock { display:none; }
.scroll { position:absolute; inset:0; overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; scrollbar-width:thin; scrollbar-color:#6942205c transparent; }
.wall { position:relative; overflow:hidden; user-select:none; min-height:100%; }
.strand { position:absolute; left:0; width:100%; height:1px; }
.rope { position:absolute; overflow:visible; pointer-events:none; filter:drop-shadow(2px 4px 2px #4a2b1661); }
.cord, .cord svg { display:block; width:100%; height:100%; }
.cord i {
  position:absolute; left:1%; top:20%; width:clamp(7px,1cqw,14px); aspect-ratio:1; transform:translate(-50%,-50%);
  border-radius:50%; background:radial-gradient(circle at 30% 24%,#ffefd0,#ce9f65 13%,#875426 40%,#432714 72%,#2a1711);
}
.cord i:last-child { left:99%; }
.hanging { position:absolute; transform-origin:top center; z-index:1; }
.pin {
  position:absolute; top:0; left:50%; z-index:4; width:7.5%; height:30%; min-width:6px;
  transform:translate(-50%,-49%) rotate(var(--pin)); border-radius:2px;
  background:linear-gradient(90deg,#ffe6a878,transparent 31%,#57260d77 88%,#fed5885c),
    linear-gradient(#bd7935 0%,#f3c278 30%,#5f321c 32%,#eac693 36%,#533222 41%,#d59c58 45%,#b77034 100%);
  box-shadow:inset -2px -1px 2px #67350e80,inset 1px 0 0 #fff4da90,2px 4px 4px #341c075c;
  clip-path:polygon(0 0,100% 0,96% 100%,7% 99%); pointer-events:none;
}
.swing,.face,.paper,.shadow { position:absolute; inset:0; transform-origin:top center; }
.swing { transform:rotate(var(--angle)); }
.shadow { background:#522e0a; opacity:.34; transform:translate(11%,13%) skew(8deg,-2deg) scale(.96,.94); filter:blur(6px); }
.face { transition:transform .28s ease; }
.paper {
  top:3%; width:100%; border-radius:1px; display:block; overflow:hidden; padding:4.6% 4.6% 11%;
  background:var(--paper); box-shadow:inset -4px -2px 13px #5c391521,4px 6px 8px #49261145;
  cursor:zoom-in; touch-action:pan-y;
}
.paper:hover:not(:disabled) { background:var(--paper); }
.paper img,.thumb img { width:100%; height:100%; object-fit:cover; pointer-events:none; }
.paper:after {
  content:""; position:absolute; inset:55% -1% 0; pointer-events:none;
  background:linear-gradient(175deg,transparent 25%,#75451917 70%,#fff8e2bf);
}
.heart { position:absolute; right:9%; bottom:16%; width:32px; height:32px; background:#fffcf2ef; color:#62412c; box-shadow:0 2px 6px #40231a39; opacity:0; }
.heart[aria-pressed=true], .preview [aria-pressed=true] { color:#cd4f47; }
.heart[aria-pressed=true] svg,.preview [aria-pressed=true] svg { fill:currentColor; }
.heart svg { width:18px; height:18px; }
.heart[aria-pressed=true],.hanging:hover .heart,.hanging:focus-within .heart,.tile:hover .heart,.tile:focus-within .heart { opacity:1; }
.hanging:hover,.hanging:focus-within { z-index:6; }
@media(hover:hover) and (pointer:fine) {
  .hanging:hover .face { transform:scale(1.055) rotate(-1.4deg); filter:brightness(1.04); }
}
.hanging.dragging { z-index:10; pointer-events:none; }
.dragging .pin,.dragging .heart { visibility:hidden; }
.dragging .face { transform:rotate(-4deg) scale(1.06); }
.target .paper { outline:3px dashed white; outline-offset:4px; }
.room:not(.still) .swing { animation:sway var(--period) var(--delay) ease-in-out infinite; }
.room:not(.still) .shadow { animation:shade var(--period) var(--delay) ease-in-out infinite; }
.room:not(.still) .paper { animation:curl var(--period) var(--delay) ease-in-out infinite; }
.room:not(.still) .paper:after { animation:sheen var(--period) var(--delay) ease-in-out infinite; }
.room.gust { --rise:20deg; --lean:3deg; }
.room .hanging:is(:hover,:focus-within,.dragging,.target) *, .room.paused .hanging *,
.room.paused .paper:after,.room .hanging:is(:hover,:focus-within,.dragging,.target) .paper:after { animation-play-state:paused; }
@keyframes sway {
  0%,100% { transform:perspective(1300px) rotateZ(var(--angle)) rotateX(0deg) }
  23% { transform:perspective(1300px) rotateZ(calc(var(--angle) - var(--lean,1.6deg))) rotateX(var(--rise,11deg)) rotateY(3deg) }
  61% { transform:perspective(1300px) rotateZ(calc(var(--angle) + var(--lean,1.6deg))) rotateX(4deg) rotateY(-1.5deg) }
  78% { transform:perspective(1300px) rotateZ(var(--angle)) rotateX(7deg) rotateY(1deg) }
}
@keyframes shade { 0%,100% {opacity:.32} 23% {transform:translate(19%,19%) skew(10deg,-3deg) scale(.97,.93);opacity:.22} }
@keyframes curl {
  0%,100% { clip-path:polygon(0 0,100% 0,100% 100%,92% 100%,80% 100%,55% 100%,27% 100%,9% 100%,0 100%); }
  27% { clip-path:polygon(0 0,100% 0,100% 94%,92% 97%,80% 98.5%,55% 99.8%,27% 100%,9% 99.8%,0 99.3%); }
  66% { clip-path:polygon(0 0,100% 0,100% 99%,92% 100%,80% 100%,55% 99.8%,27% 99%,9% 98%,0 96%); }
}
@keyframes sheen { 0%,100% {opacity:0} 23% {opacity:.65} 61% {opacity:.23} }
.gallery { width:min(1160px,90%); margin:auto; padding:calc(var(--head) + 15px) 0 130px; }
.gallery-title { display:flex; align-items:center; gap:12px; margin-bottom:20px; }
.gallery-title h2 { font-size:21px; }
.sort { margin-left:auto; padding:9px 14px; }
.tiles { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(186px,100%),1fr)); gap:22px; }
.tile { position:relative; padding:9px; box-shadow:0 4px 16px #542a1019,0 1px 4px #542a1010; border-radius:4px; background:var(--paper); }
.tile .heart { right:15px; top:15px; }
.thumb { width:100%; flex-direction:column; align-items:start; min-width:0; padding-bottom:4px; }
.thumb img { aspect-ratio:1.43; }
.thumb span,.row span { display:block; width:100%; text-align:left; text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
.empty { position:relative; isolation:isolate; min-height:100%; padding:var(--head) 6% 35px; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:15px; text-align:center; }
.empty:before { content:""; position:absolute; inset:10% 0; background:radial-gradient(ellipse at center,var(--panel),transparent 66%); z-index:-1; }
.empty p { max-width:32em; }
.sample { position:relative; width:min(840px,94%); }
.sample .rope { top:0; width:100%; height:48px; }
.empty .illus {
  position:relative; display:grid; place-items:center; width:110px; height:112px; margin:33px auto 8px;
  transform-origin:50% 0;
  border:6px solid var(--paper); border-bottom-width:18px; transform:rotate(-7deg); color:var(--paper);
  background:linear-gradient(155deg,#a5c1ad,#557866 70%); box-shadow:2px 7px 12px #5636154a;
}
.illus svg { width:51px; height:51px; }
.illus .pin { height:42%; width:10%; }
.overlay,.cover { position:absolute; inset:0; z-index:25; background:#29190d69; backdrop-filter:blur(9px); display:grid; place-items:center; }
.cover { z-index:40; background:#3c2a1ca6; color:white; pointer-events:none; }
.cover .flex { font-size:18px; border:2px dashed #fff9; border-radius:18px; padding:34px; }
.panel { padding:25px; background:var(--panel); border-radius:19px; width:min(440px,92%); max-height:90%; overflow:auto; box-shadow:0 18px 78px #231a0e50; }
.panel h2 { font-size:19px; margin-right:auto; }
.panel p { color:var(--muted); margin-top:14px; line-height:1.65; }
.panel .actions { margin-top:22px; display:flex; gap:20px; justify-content:flex-end; }
.panel input { padding:9px 12px; width:100%; border:1px solid #90765343; background:var(--paper); border-radius:8px; }
.panel .field { margin-top:14px; }
.row { width:100%; padding:7px; border-radius:6px; }
.row img { width:64px; height:45px; object-fit:cover; }
.drop { position:relative; margin-top:15px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:11px; padding:28px 12px; border:1px dashed #805f4582; border-radius:12px; cursor:pointer; }
.drop input { position:absolute; inset:0; height:100%; opacity:0; cursor:pointer; }
.drop svg { width:34px; height:34px; }
.relink { margin:16px auto 0; color:var(--accent); padding:8px 12px; }
.copies { margin-top:15px; overflow:auto; max-height:45cqh; }
.copy {
  display:flex; align-items:center; gap:12px; padding:9px 6px; cursor:pointer;
  border-top:1px solid color-mix(in srgb,var(--muted) 16%,transparent);
}
.copy img { width:80px; height:64px; object-fit:contain; }
.copy span { font-size:13px; overflow-wrap:anywhere; }
.copy input { width:17px; height:17px; accent-color:var(--accent); flex:none; }
.preview { position:absolute; inset:0; background:#150f0ced; color:#fffcf3; display:flex; flex-direction:column; }
.preview button { color:#fff9ed; }
.preview button:hover:not(:disabled) { background:#ffffff26; }
.preview .head { display:flex; gap:4px; align-items:center; padding:10px 16px; }
.preview .head>span { margin-right:auto; }
.viewer { flex:1; display:flex; min-height:0; }
figure { flex:1; min-width:0; display:flex; gap:12px; flex-direction:column; padding:4px 0; }
figure img { width:100%; min-height:0; flex:1; object-fit:contain; }
figcaption { margin:auto; max-width:100%; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.slideshow { margin:12px auto 18px; padding:9px 20px; background:#ffffff17; }
.toast { z-index:50; position:absolute; bottom:88px; left:50%; transform:translateX(-50%); color:white; background:#2e2118ed; border-radius:14px; padding:12px 18px; width:max-content; max-width:92%; box-shadow:0 7px 25px #0002; }
.toast button { color:#ffdb98; padding:3px 6px; flex:none; }
.toast button:hover { background:#ffffff20; }
@container (max-width:1080px) {
  .count { display:none; }
  .tabs button { padding-inline:13px; }
}
@container (max-width:850px) {
  .room { --head:132px; }
  header { padding:14px 18px; }
  .tabs { top:72px; }
  .brand { gap:7px; }
  .count { display:block; }
}
@container (max-width:540px) {
  .room { --head:120px; }
  .back span,.count,.tools span,.tabs svg { display:none; }
  .back,.tools .primary { width:42px; height:42px; padding:0; }
  .tabs { top:67px; }
  .tabs button { height:34px; font-size:14px; }
  .tiles { grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
  .heart { width:27px; height:27px; }
  .gallery-title { gap:6px; }
  .gallery-title h2 { font-size:17px; }
  .preview .head { padding:8px; }
  .preview button { width:34px; }
  .preview .slideshow { width:auto; }
  h1 { font-size:22px; }
}
@container (max-height:430px) {
  .empty .sample { display:none; }
  .empty { gap:5px; padding-bottom:5px; }
}
@container (max-width:340px) {
  .brand .stamp,.gallery-title small { display:none; }
  .tabs button { padding-inline:9px; }
  .dock { gap:0; padding:5px; }
}
@media(prefers-reduced-motion:reduce) { *,*:after { animation:none!important; transition:none!important; } }
`;
