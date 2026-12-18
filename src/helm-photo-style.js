// Scoped styles of the original 拾光 album. Container units follow the Obsidian pane.
module.exports = String.raw`
.room{
  --ink:#402b20;--muted:#755f50;--accent:#543522;--cream:#fffaf1;
  --paper:var(--print-atlas);
  font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
  color:var(--ink);background:#e9c9a5;-webkit-font-smoothing:antialiased;
}
*{box-sizing:border-box}
html,.room{margin:0;min-height:100%;scrollbar-width:thin;scrollbar-color:#6942205c transparent}
.room{isolation:isolate;overflow-x:hidden}
button,input{font:inherit;color:inherit}
button{display:inline-flex;align-items:center;justify-content:center;flex:none;border:0;padding:0;background:none;cursor:pointer;transition:background-color .18s,box-shadow .18s,opacity .2s,color .18s,transform .18s;touch-action:manipulation}
button:disabled{cursor:default;opacity:.4}
button:focus-visible,input:focus-visible,label:focus-within{outline:3px solid #b85e18;outline-offset:3px}
button svg,.field svg,.dropzone svg,#empty svg,#fileCover svg{width:21px;height:21px;pointer-events:none;flex:none}
button:active:not(:disabled){transform:scale(.955)}
[hidden]{display:none!important}
h1,h2,p,figure{margin:0}
h2{font-size:1.32rem;letter-spacing:.03em;line-height:1.5}
::selection{background:#eed2b2}
#scenery{inset:0;position:absolute;z-index:-2;background:#edcca2;pointer-events:none;overflow:hidden;isolation:isolate}
.studio-wall{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;object-position:inherit}
.room[data-theme="green"] .studio-wall,.room.galleryWhite .studio-wall{mix-blend-mode:luminosity}
.room[data-theme="retro"] .studio-wall{mix-blend-mode:multiply}
@container album (max-width:1000px){.studio-wall{object-fit:cover;object-position:9% center}}
@container album (max-width:719px){.studio-wall{object-position:12% center}}
#scenery::after{content:"";position:absolute;inset:0;background:linear-gradient(168deg,rgba(255,244,218,.06),transparent 35%,#40241316 83%,#41251220);pointer-events:none}
.light{position:absolute;inset:-10%;background:radial-gradient(ellipse at 36% 50%,#fff2c736,transparent 46%),linear-gradient(109deg,transparent 32%,#ffeec119 46%,transparent 56%);mix-blend-mode:soft-light;animation:light 13s ease-in-out infinite alternate}
@keyframes light{from{transform:translateX(-8%);opacity:.55}to{transform:translateX(9%);opacity:1}}
.glass{border:1px solid #fff6e9a6;background:rgba(255,248,235,.82);box-shadow:0 5px 17px #5333181c,0 1px 4px #53331815,inset 0 1px #ffffff54;backdrop-filter:blur(21px) saturate(1.2);-webkit-backdrop-filter:blur(21px) saturate(1.2)}
#header{z-index:20;position:absolute;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:clamp(16px,2.7cqh,32px) clamp(25px,3cqw,72px) 12px;pointer-events:none}
#header>*{pointer-events:auto}
#header:before{position:absolute;content:"";inset:0 0 -24px;background:linear-gradient(#ffedcf40,transparent);z-index:-1}
.signature{display:flex;align-items:center;gap:10px;white-space:nowrap;text-shadow:0 1px 8px #ffefcf,0 0 17px #fff6db;user-select:none}
.signature img{height:41px;width:41px;filter:drop-shadow(0 2px 4px #fff4df80)}
.signature h1{font-size:1.78rem;line-height:1.15;font-weight:750;letter-spacing:.07em;font-family:"Songti SC",STSong,"Noto Serif CJK SC","SimSun",serif}
.brand-line{width:1px;height:17px;background:#64462961;margin:0 4px}
#count{font-size:.9rem;font-weight:550;color:#513523}
.tabs,.dock,.tools,.text-icon{display:flex;align-items:center;justify-content:center}
.tabs,.dock{border-radius:100px}
.tabs{position:absolute;left:50%;transform:translateX(-50%);padding:5px;gap:3px}
.tabs button,.text-icon{gap:8px;font-size:.93rem;font-weight:550;white-space:nowrap}
.tabs button{border-radius:30px;height:38px;padding:0 20px}
.tabs button svg{width:18px;height:18px}
.tabs button:hover,.round:hover,.dock button:hover:not(#play),.ghost:hover,.text-icon:hover{background-color:#fff9efba}
.tabs button[aria-pressed=true]{background:#fffdf7;box-shadow:0 2px 7px #51301221,0 0 1px #45290038;color:#4a2b19;font-weight:650}
.tools{gap:13px}
.round,.ghost,.dock button{width:44px;height:44px;border-radius:50%}
.primary{display:inline-flex;align-items:center;justify-content:center;gap:7px;background:var(--accent);color:#fff9f1;font-size:.93rem;font-weight:550;border-radius:28px;min-height:44px;padding:0 20px;box-shadow:0 3px 10px #49250b26}
.primary:hover,#play:hover{background:#71462c}
.dock{z-index:18;position:absolute;bottom:max(clamp(16px,2.6cqh,35px),env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);padding:7px 11px;gap:5px}
.dock b{width:1px;height:20px;background:#58371c38;margin:0 5px}
.dock button{position:relative;width:40px;height:40px}
.dock button:before{content:attr(data-tip);position:absolute;bottom:calc(100% + 18px);background:#332116e8;color:#fff9ee;font-size:.82rem;padding:6px 12px;white-space:nowrap;border-radius:8px;transition:opacity .15s;pointer-events:none;opacity:0}
@media(hover:hover){.dock button:hover:before{opacity:1;transition-delay:.52s}}
#wind[aria-pressed=true]{color:#96511f}
#wind svg{width:23px;height:23px}
#play{background:var(--accent);color:#fff9f1;width:44px;height:44px;box-shadow:0 2px 6px #4c2c1426}
#play svg{width:20px;height:20px}
#focus svg{width:19px;height:19px}
.immersive #header,.immersive .dock{display:none}
#exitFocus{position:absolute;z-index:15;top:18px;right:22px;opacity:.38}
#exitFocus:hover,#exitFocus:focus-visible{opacity:1}
/* 图像只作为纹理使用。每张相纸以独立的 DOM 元素悬挂在对应支点。 */
#wall{position:relative;width:100%;overflow:hidden;min-height:100cqh;user-select:none;-webkit-user-select:none}
#ropes,#prints{position:absolute;inset:0;width:100%;height:100%}
#ropes{pointer-events:none;overflow:visible}
.hanging,.swing,.surface,.shadow,.silhouette,.peg,.paper,.texture,.print-face,.like-target{position:absolute;display:block;transform-origin:0 0}
.hanging{transform:scale(var(--scale));z-index:1}
.peg,.texture{background-image:var(--paper);background-repeat:no-repeat;pointer-events:none}
.peg{z-index:4;filter:contrast(1.05)}
.hanging::after{content:"";position:absolute;width:13px;height:47px;left:0;top:-20px;background:#431f0b7a;transform:skew(-6deg);filter:blur(3px);pointer-events:none}
.swing{transform:rotate(var(--angle,0deg))}
.still .light{animation-play-state:paused}
.shadow{pointer-events:none;transform:translate(var(--throw),var(--fall)) skew(9deg,-1deg) scale(.96,.94);filter:blur(5px);opacity:.36;transition:transform .35s,opacity .3s}
.silhouette{background:#63300e}
.surface{filter:drop-shadow(6px 8px 7px #4926114f);transition:filter .32s}
.print-face{transition:transform .35s cubic-bezier(.2,.72,.25,1)}
.paper{border-radius:0;touch-action:pan-y;cursor:zoom-in;outline-offset:3px;-webkit-tap-highlight-color:transparent}
.texture{inset:0}
.texture.custom{background:#fff6e8;padding:8px 8px 19px;box-shadow:inset -4px -2px 13px #5c391521}
.custom img{height:100%;width:100%;object-fit:cover;filter:sepia(.1)}
.like-target{pointer-events:none}
.heart{position:absolute;display:flex;align-items:center;justify-content:center;width:var(--hsize,34px);height:var(--hsize,34px);color:#62412c;border-radius:50%;background:#fffbf0ef;box-shadow:0 2px 6px #40231a39;opacity:0;pointer-events:auto;transform:translateY(4px)}
.heart svg{width:56%;height:56%}
.heart[aria-pressed=true] svg,#viewHeart[aria-pressed=true] svg{fill:currentColor}
.heart[aria-pressed=true],#viewHeart[aria-pressed=true]{color:#c95443}
.heart:is(:hover,:focus-visible),.hanging:focus-within .heart,.tile:focus-within .heart,.tile .heart[aria-pressed=true]{opacity:1;transform:none}
@media(hover:hover) and (pointer:fine){
  .hanging:hover,.hanging:focus-within{z-index:6}
  .hanging:hover .heart,.tile:hover .heart{opacity:1;transform:none}
  .hanging:hover .print-face{transform:scale(1.065) rotate(-1.4deg)}
  .hanging:hover .surface{filter:drop-shadow(10px 15px 13px #45240a55) brightness(1.04)}
  .hanging:hover .shadow{transform:translate(42px,34px) skew(12deg,-3deg);opacity:.27}
  .heart:hover{background:white;color:#ba4e3c}
}
.hanging.dragging{z-index:12;pointer-events:none}
.hanging.dragging .peg,.hanging.dragging:after,.hanging.dragging .heart{visibility:hidden}
.hanging.dragging .swing{transform:rotate(-4deg) scale(1.06);animation:none}
.hanging.droptarget .paper{outline:4px dashed #fffbec;outline-offset:7px}
.room.drag{cursor:grabbing}
#gallery{width:min(1160px,90cqw);margin:0 auto;padding:115px 0 135px;min-height:100cqh}
.room.browse #scenery{filter:blur(7px);transform:scale(1.04)}
.room.browse #scenery:after{background:#fff1db88}
.room.browse #header:before{background:linear-gradient(#efd9baee 5%,#f2dcbecc 48%,transparent)}
.gallery-head{display:flex;align-items:center;gap:16px;margin-bottom:24px}
.gallery-head h2{font-size:1.55rem}
#sort{margin-left:auto;padding:10px 16px;border-radius:30px;background-color:#fffaf0b8}
#results{font-size:.94rem}
#tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(196px,1fr));gap:23px}
.tile{position:relative;padding:9px;background:#fff9f0;box-shadow:0 4px 16px #542a1019,0 1px 4px #542a1010;border-radius:4px;transition:transform .2s}
.tile:hover{transform:translateY(-3px)}
.tile .heart{right:16px;top:16px}
.thumb{width:100%;flex-direction:column;gap:10px;align-items:start;padding-bottom:3px}
.thumb img,.thumb canvas{width:100%;aspect-ratio:1.43;object-fit:cover}
.thumb span,.result-name{display:block;width:100%;padding:1px 4px;font-size:.95rem;text-align:left;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
#empty{padding:14cqh 0;text-align:center}
#empty svg{height:42px;width:42px}
#empty p{margin:13px 0 27px}
dialog{border:0;color:var(--ink);overflow:auto}
.room:has(dialog[open]){overflow:hidden}
dialog::backdrop{background:rgba(45,28,16,.38);backdrop-filter:blur(9px);-webkit-backdrop-filter:blur(9px)}
.panel{padding:28px;width:min(430px,92cqw);background:#fff9f0;border-radius:22px;box-shadow:0 20px 80px #2a170932}
.panel[open],#toast{animation:rise .2s ease-out}
@keyframes rise{from{opacity:0;translate:0 6px}to{opacity:1;translate:0 0}}
.panel-head,.panel-foot,.field,.search-row{display:flex;align-items:center;gap:10px}
.panel-head{justify-content:space-between;margin-bottom:18px}
.ghost{width:36px;height:36px}
.panel-foot{margin-top:23px;justify-content:flex-end;gap:24px}
.panel p{line-height:1.75;color:var(--muted);margin-top:12px;font-size:.94rem}
#find{width:min(530px,92cqw);padding:0;max-height:min(590px,80cqh)}
.field{padding:14px 19px;border-bottom:1px solid #dfcbb8;position:sticky;top:0;background:#fff9f0;z-index:2}
.field input{min-width:0;width:100%;border:0;background:none;outline:none}
#searchRows{padding:8px}
.search-row{width:100%;padding:9px;border-radius:10px}
.search-row:hover{background:#f5e8d7}
.search-row img,.search-row canvas{width:64px;height:48px;object-fit:cover;border-radius:5px}
.search-row .result-name{flex:1}
#searchRows p{padding:12px 12px 20px;margin:0}
#name{width:100%;border:1px solid #d5bda6;background:#fffcf8;border-radius:10px;padding:13px}
.dropzone{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:13px;text-align:center;border:1.5px dashed #ba9776;border-radius:15px;min-height:210px;padding:15px;background:#f7ebdc;cursor:pointer}
.dropzone svg,#fileCover svg{width:44px;height:44px}
.dropzone small{color:var(--muted);line-height:1.6}
.dropzone:hover{background:#f0dfcb}
#files{position:absolute;width:100%;height:100%;inset:0;opacity:0;cursor:pointer}
#importStatus{font-size:.88rem;margin-top:19px}
#fileCover{position:absolute;inset:0;z-index:100;display:grid;place-items:center;background:#3c251aa3;backdrop-filter:blur(8px);color:#fff;pointer-events:none}
#fileCover div{display:grid;justify-items:center;font-size:1.2rem;gap:18px}
#toast{display:flex;align-items:center;gap:20px;position:absolute;z-index:50;left:50%;transform:translateX(-50%);bottom:110px;width:max-content;max-width:90cqw;color:var(--cream);background:#352318ed;padding:13px 21px;border-radius:14px;font-size:.93rem;box-shadow:0 6px 18px #5832102b}
#toast button{font-weight:bold;color:#ffddae}
#viewer{background:transparent;color:#fff8e9;width:100cqw;height:100cqh;max-width:none;max-height:none;padding:0;overflow:hidden}
#viewer::backdrop{background:#190f09d9;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
#viewer[open]{display:grid;grid-template-rows:86px minmax(0,1fr) 86px}
.viewer-head,.viewer-head>div,.view-body,.view-foot{display:flex;align-items:center;justify-content:space-between}
.viewer-head{padding:0 clamp(16px,3cqw,50px);font-variant-numeric:tabular-nums;letter-spacing:.12em}
.viewer-head>div{gap:6px}
.viewer-head>div span{width:1px;height:20px;background:#fff6df45;margin:0 8px}
.viewer-head button,.view-body button{width:44px;height:44px;border-radius:50%}
.viewer-head button:hover,.view-body button:hover,#slideshow:hover{background:#fff5e424}
.viewer-head svg{width:22px;height:22px}
.view-body{padding:0 4cqw;gap:24px;position:relative;touch-action:pan-y}
.view-body button{width:52px;height:52px;background:#fff8ea14}
.view-body svg{width:28px;height:28px}
.view-body figure{min-width:0;display:flex;flex-direction:column;align-items:center;gap:20px}
#enlarged{display:flex;align-items:center;justify-content:center;box-shadow:0 8px 48px #0c080455;background:#fef4df;padding:clamp(8px,1.2cqw,19px)}
#enlarged canvas,#enlarged img{display:block;width:auto;height:auto;max-width:68cqw;max-height:calc(100cqh - 272px);object-fit:contain;animation:rise .32s}
#enlarged canvas{width:var(--width)}
#caption{font-size:1.15rem;letter-spacing:.12em;max-width:68cqw;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.view-foot{justify-content:center}
#slideshow{gap:10px;background:#fff5e415;border:1px solid #fff5e434;border-radius:30px;padding:10px 19px}
#slideshow svg{width:17px;height:17px}
@container album (max-width:1000px){
  .signature{gap:7px}.brand-line,#count{display:none}
  #header{padding-inline:22px}.tabs button{padding:0 15px}.primary{padding-inline:16px}
  .tools{gap:8px}
  .signature h1{font-size:1.5rem}.signature img{width:36px;height:36px}
  #scenery{background-size:auto 100%;background-position:9% center}
}
@container album (max-width:719px){
  #header{padding:17px 18px 10px}
  #header:before{inset:0 0 -74px;background:linear-gradient(#f4dfbfeb 0%,#f7e4c8b3 70%,transparent)}
  .tabs{position:absolute;top:72px;gap:2px;padding:4px}
  .tabs button{padding:0 16px;height:35px;font-size:.9rem;gap:6px}
  .tools .round,.tools .primary{height:39px;min-height:39px}
  .tools .round{width:39px}
  .tools .primary{font-size:.85rem;padding-inline:15px;gap:4px}
  .tools svg{width:18px;height:18px}
  .dock{padding:5px 8px;bottom:max(17px,env(safe-area-inset-bottom))}
  .dock b{margin:0 2px}.dock button{width:38px;height:38px}#play{width:41px;height:41px}
  #gallery{padding-top:144px;width:auto;margin-inline:17px}
  #tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  .tile{padding:6px}.tile .heart{width:29px;height:29px;top:10px;right:10px;opacity:1;transform:none}
  .gallery-head{gap:8px}.gallery-head h2{font-size:1.2rem}
  #sort{font-size:.84rem;padding:9px 12px;gap:4px}
  .thumb span{font-size:.88rem}
  #scenery{background-position:12% center}
  #viewer[open]{grid-template-rows:72px minmax(0,1fr) 90px}
  .viewer-head{padding:0 12px 0 17px;font-size:.9rem}
  .viewer-head>div{gap:0}
  .view-body{justify-content:center}
  .view-body button{position:absolute;bottom:-68px;width:43px;height:43px}
  #back{left:7cqw}#forward{right:7cqw}
  #enlarged canvas,#enlarged img{max-width:86cqw;max-height:calc(100cqh - 255px)}
  .panel{padding:22px}
}
@container album (max-height:540px) and (min-width:720px){
  #header{padding-block:12px}.dock{bottom:12px}
  #viewer[open]{grid-template-rows:56px minmax(0,1fr) 55px}
  .view-body figure{gap:10px}
  #enlarged canvas,#enlarged img{max-height:calc(100cqh - 188px)}
}
@media(prefers-reduced-motion:reduce){
  *{transition-duration:0s!important}
  .light,#enlarged canvas,#enlarged img,.panel[open],#toast{animation:none!important}
}
@media(hover:hover) and (pointer:fine){
  .hanging:not(:hover):not(:focus-within) .heart{pointer-events:none}
}
@media(hover:none){
  .like-target .heart:not(:focus-visible){pointer-events:none}
}
.hanging.dragging *{pointer-events:none!important}
@container album (max-width:400px){
  .viewer-head button{width:37px;height:40px}
  .viewer-head svg{width:20px;height:20px}
  .viewer-head>div span{margin:0 4px}
}
#helmBack{height:38px;gap:5px;padding:0 13px;border-radius:28px;color:#392a1e;font-size:.88rem;line-height:1}
#helmBack svg{width:17px;height:17px}
@container album (max-width:1150px){.signature #count,.signature .brand-line{display:none}}
@container album (max-width:810px){#helmBack span{display:none}#helmBack{padding:0;width:37px}}
@container album (max-width:400px){.signature img{display:none}}
/* 仅为相册外框和操作栏着色，不影响照片内容。 */
.room[data-theme="green"]{
  --ink:#133e30;--accent:#076749;--muted:#47685a;--cream:#f7fff9;
  --hover:#045136;--pane:#fafffbeb;--line:#1c744233;--card:#fcfffd;--overlay:#e4f7ebb8;
}
.room[data-theme="retro"]{
  --ink:#452616;--accent:#804021;--muted:#715339;--cream:#f9e6c2;
  --hover:#512b12;--pane:#fbebcae3;--line:#90643257;--card:#f9ebcd;--overlay:#efdcbbb9;
}
.room[data-theme="green"] #scenery{background-color:#8bc799;background-blend-mode:luminosity}
.room[data-theme="green"] #scenery:after{background:linear-gradient(127deg,#ffffff1a,#064d301f)}
.room[data-theme="green"] .signature{color:var(--ink);text-shadow:0 0 12px #f3fff5}
.room[data-theme="green"] .signature img{filter:grayscale(1) sepia(1) hue-rotate(95deg) saturate(2)}
.room[data-theme="green"] #wind[aria-pressed=true]{color:var(--accent)}
.room[data-theme="green"] #header::before{background:linear-gradient(#dcf3e681,transparent)}
.room[data-theme="retro"] #scenery{background-color:#bd895b;background-blend-mode:multiply}
.room[data-theme="retro"] #scenery:after{
  background:radial-gradient(ellipse at 23% 16%,#fada935c,transparent 70%),url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='210' height='238'%3E%3Cfilter id='s'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.053 .041' numOctaves='5' seed='32' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .38 0 0 0 0 .2 0 0 0 0 .06 0 0 0 1.6 -.77'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23s)'/%3E%3C/svg%3E");
}
.room[data-theme] :is(#helmBack,#count,.tabs button[aria-pressed=true]){color:var(--ink)}
.room[data-theme] .glass{background-color:var(--pane);border-color:var(--line)}
.room[data-theme] :is(.tabs button[aria-pressed=true],.tile,.panel,.field,#name){background-color:var(--card)}
.room[data-theme] :is(.primary,#play):hover{background:var(--hover)}
.room[data-theme] :is(.dropzone,.search-row:hover){background:var(--overlay);border-color:var(--line)}
.room[data-theme].browse #scenery::after{background:var(--overlay)}
.room[data-theme].browse #header::before{background:linear-gradient(var(--card),transparent)}

.hanging .swing{will-change:transform}
.hanging.dragging .swing{transform:rotate(-4deg) scale(1.06)!important}
.air-band{position:absolute;inset:0;display:block;transform-origin:0 0;pointer-events:none}
#prints .air-band .texture::after{
  content:'';position:absolute;inset:0;background:linear-gradient(178deg,transparent 45%,#44230330 70%,#ffeca958 91%,#fff6df9d 98%);
  opacity:var(--print-light,0);pointer-events:none;
}
.still .air-band .texture::after{opacity:0}

:host{display:block;position:relative;width:100%;height:100%;container:album / size;color-scheme:light}
.room{position:absolute;inset:0;overflow:hidden;font-size:16px;line-height:normal;outline:none}
#main{width:100%;height:100%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#6942205c transparent}
#main:has(#wall:not([hidden])){overflow-x:hidden}
.room:has(dialog[open]) #main{overflow:hidden}
.room.galleryWhite #scenery{background-color:#f7f6ef;background-blend-mode:luminosity}
.room.soft-light #scenery{filter:saturate(.72) contrast(.86)}
.panel{max-height:88cqh}
.panel #photoExtras{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding-top:12px}
.secondary,.keep{font-size:.88rem;color:var(--muted)}
.keep,.copy{display:flex;align-items:center;gap:8px}
.copies{max-height:46cqh;width:100%;overflow:auto}
.copy{padding:6px 0;cursor:pointer}
.copy img{width:64px;height:48px;object-fit:cover}
.copy span{overflow-wrap:anywhere}
#photoExtras .panel-foot{margin:0;width:100%}
.room :is(#toast,#fileCover){pointer-events:none}
#toast button{pointer-events:auto}
`;
