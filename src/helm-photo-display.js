/*
 * 单张照片的坐标均以原始 1672 × 941 图像左上角为原点，按行排列。
 * outer 沿相纸边缘顺时针描点，pin 为木夹固定点，inner 是相片内容的四角。
 * inset 是预览时要额外避开的夹子阴影、卷边等，按上、右、下、左的比例表示。
 */
const { setHtml, setInlineStyles } = require("./dom-utils.js");

function frame(pin, outer, inner, inset) {
  return { pin, outer, inner, inset };
}

const frames = [
  // 第一排
  frame([374,55],
    [[293,42],[476,69],[467,101],[455,143],[446,170],[440,189],[427,186],[394,186],[357,190],[318,194],[285,194],[248,190],[266,140],[281,90]],
    [[300,56],[465,82],[439,168],[261,181]], [.12,.045,.09,.045]),
  frame([637,89],
    [[562,78],[723,99],[720,151],[714,244],[668,239],[624,233],[581,230],[544,229],[551,173]],
    [[568,89],[717,108],[707,227],[553,214]], [.14,.025,.03,.025]),
  frame([875,115],
    [[820,107],[948,120],[944,175],[940,246],[940,283],[897,281],[847,276],[807,270],[810,217]],
    [[827,117],[940,128],[932,263],[816,250]], [.14,.025,.025,.025]),
  frame([1094,124],
    [[1029,123],[1175,124],[1180,180],[1187,225],[1196,254],[1167,251],[1113,245],[1060,241],[1049,220],[1038,182]],
    [[1037,131],[1168,131],[1183,241],[1061,232]], [.15,.045,.035,.035]),
  frame([1301,111],
    [[1230,120],[1369,105],[1383,239],[1242,258],[1236,198]],
    [[1238,126],[1363,113],[1373,222],[1247,237]], [.13,.025,.03,.025]),
  frame([1497,81],
    [[1423,93],[1558,67],[1572,119],[1583,160],[1595,188],[1546,203],[1497,216],[1450,226],[1437,177],[1428,136]],
    [[1431,100],[1553,75],[1582,177],[1450,208]], [.14,.06,.035,.035]),

  // 第二排
  frame([339,263],
    [[269,251],[417,273],[403,353],[384,470],[233,447],[251,353]],
    [[277,261],[408,281],[378,443],[245,423]], [.105,.025,.025,.025]),
  frame([621,309],
    [[483,293],[702,318],[693,378],[687,411],[688,419],[657,424],[608,435],[568,441],[511,445],[456,446],[469,370]],
    [[490,302],[693,326],[680,400],[467,431]], [.14,.028,.045,.035]),
  frame([877,329],
    [[763,322],[939,330],[940,462],[756,455],[760,380]],
    [[770,330],[932,338],[932,444],[765,436]], [.15,.025,.035,.025]),
  frame([1085,332],
    [[999,330],[1166,333],[1173,472],[1004,473],[1001,406]],
    [[1006,338],[1158,341],[1164,454],[1009,454]], [.14,.025,.035,.025]),
  frame([1308,329],
    [[1222,333],[1360,327],[1364,374],[1369,417],[1378,452],[1389,471],[1335,472],[1253,468],[1243,462],[1233,446],[1226,424],[1221,389]],
    [[1229,340],[1353,335],[1373,456],[1248,458]], [.125,.085,.035,.035]),
  frame([1487,309],
    [[1420,321],[1568,299],[1597,433],[1439,461],[1429,398]],
    [[1428,328],[1562,307],[1585,419],[1442,443]], [.145,.035,.035,.035]),

  // 第三排
  frame([358,519],
    [[265,501],[452,529],[430,678],[231,647],[243,599]],
    [[272,512],[442,537],[422,665],[242,637]], [.13,.035,.03,.035]),
  frame([607,541],
    [[528,534],[688,544],[682,612],[676,643],[673,659],[675,668],[644,675],[607,684],[578,689],[548,691],[513,691],[518,631]],
    [[535,542],[680,552],[669,656],[522,667]], [.15,.035,.045,.035]),
  frame([839,552],
    [[751,551],[922,550],[915,694],[743,703],[744,652]],
    [[758,559],[914,558],[908,677],[751,685]], [.145,.025,.025,.025]),
  frame([1072,551],
    [[991,554],[1144,548],[1150,603],[1158,674],[999,687],[994,638]],
    [[998,562],[1137,557],[1148,659],[1003,671]], [.145,.035,.035,.03]),
  frame([1294,540],
    [[1199,546],[1365,535],[1374,666],[1205,678],[1200,620]],
    [[1206,552],[1358,543],[1365,649],[1210,661]], [.155,.03,.035,.03]),
  frame([1507,516],
    [[1434,529],[1582,504],[1609,641],[1458,666],[1446,612]],
    [[1442,536],[1576,512],[1598,626],[1460,646]], [.15,.035,.035,.04]),

  // 第四排
  frame([337,731],
    [[255,722],[442,744],[433,779],[425,803],[418,815],[383,832],[343,848],[307,858],[281,862],[259,871],[229,876],[191,878],[219,820],[240,769]],
    [[263,732],[430,754],[410,812],[214,850]], [.15,.04,.065,.04]),
  frame([598,751],
    [[517,750],[674,756],[663,923],[503,922],[510,835]],
    [[525,759],[666,764],[656,901],[513,898]], [.125,.025,.025,.025]),
  frame([837,755],
    [[754,755],[921,756],[919,897],[748,897],[750,840]],
    [[761,763],[914,764],[911,878],[756,878]], [.15,.025,.03,.025]),
  frame([1066,754],
    [[994,757],[1141,749],[1143,812],[1151,904],[1076,912],[998,916],[994,838]],
    [[1002,765],[1133,757],[1140,885],[1004,895]], [.125,.035,.035,.03]),
  frame([1303,739],
    [[1211,747],[1372,734],[1383,874],[1216,891],[1212,818]],
    [[1219,754],[1365,742],[1373,857],[1223,870]], [.145,.03,.035,.025]),
  frame([1510,715],
    [[1430,724],[1576,705],[1597,846],[1447,871],[1436,801]],
    [[1438,731],[1570,713],[1587,829],[1450,850]], [.145,.035,.035,.035])
];

const lerp = ([x,y], [x1,y1], t) => [x + (x1-x)*t, y + (y1-y)*t];
const distance = ([x,y], [x1,y1]) => Math.hypot(x1-x, y1-y);

function printArea(index) {
  // 三张卷曲明显的相片单独取景，保留海浪、奔跑的人和水面反光。
  if (index === 0) return [[298,73],[455,94],[438,164],[267,166]];
  if (index === 7) return [[491,316],[687,340],[677,397],[477,410]];
  if (index === 18) return [[263,753],[363,764],[335,808],[238,802]];

  const {inner:[a,b,c,d], inset:[top,right,bottom,left]} = frames[index];
  const point = (u,v) => lerp(lerp(a,b,u), lerp(d,c,u), v);
  return [point(left,top), point(1-right,top), point(1-right,1-bottom), point(left,1-bottom)];
}

/** 从已加载的原始图像中绘制照片，index 从 0 开始。 */
function cropPrint(image, index) {
  if (!Number.isInteger(index) || !frames[index]) throw new RangeError("相片编号超出范围");
  const [a,b,c,d] = printArea(index);
  const canvas = (image.ownerDocument || globalThis.document).createElement("canvas");
  const w = canvas.width = Math.round((distance(a,b) + distance(d,c)) / 2);
  const h = canvas.height = Math.round((distance(a,d) + distance(b,c)) / 2);
  const ctx = canvas.getContext("2d");

  // 沿左右两条边逐行取样。裁剪线落在整数像素边界，避免三角面拼接留下白缝。
  // 只调用 drawImage，不读像素，也可直接显示本地文件中的相片。
  const dx = (d[0]-a[0] + c[0]-b[0]) / (2*h);
  const dy = (d[1]-a[1] + c[1]-b[1]) / (2*h);
  for (let y=0; y<h; y++) {
    const t = (y+.5)/h;
    const [lx,ly] = lerp(a,d,t);
    const [rx,ry] = lerp(b,c,t);
    const ux = (rx-lx)/w;
    const uy = (ry-ly)/w;
    const det = ux*dy - uy*dx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0,y,w,1);
    ctx.clip();
    ctx.translate(0,y+.5);
    ctx.transform(dy/det, -uy/det, -dx/det, ux/det, 0, 0);
    ctx.translate(-lx,-ly);
    ctx.drawImage(image,0,0,1672,941);
    ctx.restore();
  }
  return canvas;
}

// 原版相纸挂位和纹理使用同一组图集坐标。挂墙的可视高度取自当前工作台窗格。
function createPhotoDisplay({ room, wall, ropes, prints, icon, wind = true, gust = false }) {
  const document = room.ownerDocument;
  const win = document.defaultView;
  const motion = createPhotoWind(prints);
  let disposed = false;
  // 每个木夹的上边、下边中心与木片宽度，保留原图的方向和明暗。
  const pegs = [
    [382,9,370,69,14],[642,54,635,106,13],[878,81,875,132,12],[1092,88,1094,138,13],[1299,79,1302,127,13],[1493,48,1499,94,12],
    [348,221,334,278,14],[628,270,618,323,12],[879,295,875,344,12],[1085,300,1084,348,12],[1307,297,1308,344,13],[1485,280,1489,327,13],
    [365,477,353,531,13],[611,506,605,556,12],[841,519,838,568,12],[1073,520,1072,568,13],[1294,508,1294,556,12],[1504,486,1508,532,12],
    [346,694,332,748,13],[601,719,595,770,12],[839,725,836,774,12],[1067,720,1066,769,13],[1303,707,1303,756,13],[1508,683,1511,730,12]
  ];
  const arc = [[11,37,95],[221,274,79],[475,481,70],[700,682,60]];
  const clamp = (min,v,max) => Math.max(min, Math.min(v,max));
  const lerp = (a,b,t) => a+(b-a)*t;
  function piece(tag,cls) {
    const el = document.createElement(tag);
    el.className = cls;
    return el;
  }
  function shape(points,origin) {
    const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
    const x=Math.min(...xs), y=Math.min(...ys);
    const w=Math.max(...xs)-x, h=Math.max(...ys)-y;
    const clip="polygon("+points.map(([u,v])=>(u-x)+"px "+(v-y)+"px").join(",")+")";
    return {w,h,clip,box:"width:"+w+"px;height:"+h+"px;left:"+(x-origin[0])+"px;top:"+(y-origin[1])+"px;",
      texture:"background-position:-"+x+"px -"+y+"px;background-size:1672px 941px;clip-path:"+clip+";"};
  }
  function photoShape(idx) {
    const [a,b,c,d,w]=pegs[idx];
    const center=[lerp(a,c,.55),lerp(b,d,.55)];
    const peg=shape([[a-w*.55,b-1],[a+w*.55,b+1],[c+w*.43,d],[c-w*.43,d-1]],center);
    const print=shape(frames[idx].outer,center);
    return {peg,print};
  }
  const geometry=frames.map((_,i)=>photoShape(i));
  function makePrint(photo,i) {
    const n=photo.frame ?? (i % frames.length);
    if (!Number.isInteger(n) || !geometry[n]) throw new RangeError("相片编号超出范围");
    const {peg,print}=geometry[n];
    const item=piece("div","hanging");
    item.dataset.id=photo.id;
    item.dataset.photo=photo.id;
    item.style.setProperty("--throw", (21+(n*7)%23)+"px");
    item.style.setProperty("--fall", (17+(n*11)%16)+"px");
    const swing=piece("div","swing"), shadow=piece("div","shadow"), silhouette=piece("div","silhouette");
    const paper=piece("button","paper"), picture=piece("span","texture");
    paper.type="button";
    paper.dataset.action="open";
    paper.setAttribute("aria-label",photo.name);
    paper.setAttribute("aria-haspopup","dialog");
    const clip=piece("span","peg");
    item.dataset.depth=photo.frame==null ? (photo.ratio<.96 ? 185 : 153) : Math.max(...frames[n].outer.map(p=>p[1]))-lerp(pegs[n][1],pegs[n][3],.55);
    clip.style.cssText=peg.box+peg.texture;
    const like=piece("button","heart");
    like.type="button";
    like.dataset.action="star";
    setHtml(like, icon("heart"));
    like.setAttribute("aria-label",photo.favorite?"取消收藏 "+photo.name:"收藏 "+photo.name);
    like.setAttribute("aria-pressed",String(!!photo.favorite));
    if(photo.frame != null){
      paper.style.cssText=print.box;
      picture.style.cssText=print.texture;
      silhouette.style.cssText=print.box+"clip-path:"+print.clip;
      setInlineStyles(like, { left: "calc(50% - 19px)", bottom: "15%" });
    } else {
      const vertical=photo.ratio<.96;
      const w=vertical?134:photo.ratio>1.4?190:164, h=vertical?178:146;
      const style="left:"+(-w/2)+"px;top:7px;width:"+w+"px;height:"+h+"px;";
      paper.style.cssText=style;
      silhouette.style.cssText=style;
      picture.classList.add("custom");
      const img=document.createElement("img");
      if (photo.url) img.src=photo.url;
      img.alt="";
      img.draggable=false;
      picture.append(img);
      item.style.setProperty("--angle", ((i*13)%11-5)+"deg");
    }
    paper.append(picture);
    shadow.append(silhouette);
    const surface=piece("div","surface");
    surface.append(paper);
    const wrap=piece("div","print-face");
    wrap.append(surface);
    // 心形控件与相纸是同级按钮，便于用键盘分别访问。
    const hit=piece("div","like-target");
    hit.style.cssText=paper.style.cssText;
    hit.append(like);
    wrap.append(hit);
    swing.append(shadow,wrap);
    item.append(swing,clip);
    return item;
  }

  function rope(x,width,base,slope,sag,scale,row) {
    const delta = (row%2===0 ? -1 : 1)*width*.038;
    const d="M"+x+" "+base+" C"+(x+width/3+delta)+" "+(base+slope/3+sag*1.333)+" "+
      (x+width*.666+delta)+" "+(base+slope*.666+sag*1.333)+" "+(x+width)+" "+(base+slope);
    const r=clamp(4,7.15*scale,10);
    const stud=(cx,cy)=>"<ellipse cx=\""+(cx+1)+"\" cy=\""+(cy+2)+"\" rx=\""+(r*1.24)+"\" ry=\""+(r*1.2)+"\" fill=\"#4a261974\" filter=\"url(#blur)\"/><circle cx=\""+cx+"\" cy=\""+cy+"\" r=\""+r+"\" fill=\"url(#brass)\"/>";
    const stroke=clamp(1.95,3.5*scale,4.7);
    return "<g fill=\"none\" stroke-width=\""+stroke+"\" stroke-linecap=\"round\">"+
      "<path d=\""+d+"\" stroke=\"#522908\" opacity=\".35\" transform=\"translate(1.8 4.3)\" filter=\"url(#blur)\"/>"+
      "<path d=\""+d+"\" stroke=\"url(#jute)\"/>"+
      "<path d=\""+d+"\" stroke=\"#301b0f\" stroke-dasharray=\".6 3.2\" opacity=\".32\"/>"+
      "<path d=\""+d+"\" stroke=\"#ffe4b4\" stroke-width=\""+stroke*.33+"\" transform=\"translate(0 -"+stroke*.32+")\" opacity=\".7\" stroke-dasharray=\"2 1.1\"/>"+
      "</g>"+stud(x,base)+stud(x+width,base+slope);
  }
  const materials="<defs>"+
    "<radialGradient id=\"brass\" cx=\"25%\" cy=\"21%\" r=\"76%\"><stop stop-color=\"#fff5d3\"/><stop offset=\".18\" stop-color=\"#ce9e66\"/><stop offset=\".58\" stop-color=\"#7b4d27\"/><stop offset=\".91\" stop-color=\"#492c17\"/><stop offset=\"1\" stop-color=\"#351e13\"/></radialGradient>"+
    "<linearGradient id=\"jute\"><stop stop-color=\"#88582f\"/><stop offset=\".21\" stop-color=\"#b78249\"/><stop offset=\".45\" stop-color=\"#87613d\"/><stop offset=\".64\" stop-color=\"#ae7c46\"/><stop offset=\"1\" stop-color=\"#624223\"/></linearGradient>"+
    "<filter id=\"blur\" x=\"-30%\" y=\"-100%\" width=\"160%\" height=\"400%\"><feGaussianBlur stdDeviation=\"1.7\"/></filter></defs>";
  function layout(){
    const W = wall.clientWidth || room.clientWidth, H = room.clientHeight;
    if (disposed || !W || !H) return;
    const full = room.classList.contains("immersive");
    const small=W<720, narrow=W<510;
    const columns=narrow?2:small?3:W<1000&&H>W*.94?4:6;
    prints.dataset.cols=columns;
    const top=full?Math.max(18,H*.032):narrow?142:small?147:clamp(79,H*.103,118);
    const bottom=full?20:narrow?105:clamp(94,H*.104,119);
    const rows=Math.ceil(prints.children.length/columns);
    const x= W*(narrow?.053:small?.087:.129);
    const span= W*(small?.953:.971)-x;
    const unit=span/columns, sx=unit/235;
    const desktop=columns===6;
    const sy=desktop?Math.max((H-top-bottom)/927,sx*.64):Math.max(unit*.93,(H-top-bottom)/Math.max(rows,4))/229;
    const height=desktop?top+sy*(927+Math.max(0,rows-4)*228):top+sy*(Math.max(1,rows)*229+18);
    const scale=desktop?Math.min(sx*1.04,sy*1.135):Math.min(sx*.97,sy*1.04);
    const total=Math.max(height+bottom,H);
    wall.style.height=total+"px";
    ropes.setAttribute("viewBox","0 0 "+W+" "+total);
    let lines=materials;
    const positions=[];
    for(let r=0;r<rows;r++){
      const [start,end,bow] = desktop && r<4 ? arc[r] : [0, (r%2?1:-1)*12, desktop?55:32];
      const Y=top+sy*(desktop ? (r<4?start:918+(r-4)*228) : 26+r*229);
      const slope=(end-start)*sy,sag=bow*sy;
      lines+=rope(x,span,Y,slope,sag,scale,r);
      for(let c=0;c<columns;c++){
        const i=r*columns+c;
        const el=prints.children[i];
        if(!el)break;
        const t = desktop&&r<4 ? (frames[i].pin[0]-210)/1412 : (c+.5)/columns;
        const left=x+span*t;
        // 对应三次贝塞尔绳索的横向控制点偏移。
        let u=t;
        for(let j=0;j<3;j++) u=t-(r%2===0?-1:1)*.114*u*(1-u);
        const y=Y+slope*u+4*sag*u*(1-u);
        let zoom=scale;
        if(!desktop)zoom*=.95;
        positions.push({y,zoom,el});
        const prior=positions[i-columns];
        if(prior) {
          // 长幅相纸过于接近下一排夹子时，只收小这一张。
          const maxScale=(y-prior.y-zoom*32-6)/Number(prior.el.dataset.depth);
          const fit=Math.max(prior.zoom*.74,Math.min(maxScale,prior.zoom));
          prior.el.style.setProperty("--scale",fit);
        }
        el.style.left=left+"px";
        el.style.top=y+"px";
        el.style.setProperty("--scale",zoom);
        el.style.setProperty("--hsize",clamp(32,32/zoom,60)+"px");
      }
    }
    setHtml(ropes, lines);
  }

  function draw(list) {
    if (disposed) return;
    prints.replaceChildren(...list.map(makePrint));
    layout();
    motion.attach();
  }

  function strength(value) {
    if (disposed) return;
    const amount = typeof value === "boolean" ? (value ? (gust ? 1.46 : 1.08) : 0) : Number(value);
    motion.strength(Number.isFinite(amount) ? clamp(0, amount, 1.6) : 0);
  }

  const observer = win.ResizeObserver && new win.ResizeObserver(layout);
  observer?.observe(room);
  strength(wind);

  return {
    draw, layout, strength,
    pause: motion.pause,
    resume() {
      if (disposed) return;
      layout();
      motion.resume();
    },
    seek: motion.seek,
    destroy() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      motion.destroy();
    }
  };
}

// 夹子固定在绳上，只让下面的相纸与影子运动。每个窗格各自管理时钟与观察器。
function createPhotoWind(prints) {
  const document = prints.ownerDocument;
  const win = document.defaultView;
  const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(x, hi));
  const { sin, cos } = Math;
  const rad = Math.PI / 180;
  let entries = [], raf = 0, before = 0, level = 0, clock = 2.1, front = -10;
  let enabled = false, disposed = false, seekFrame = -1, seekCols = 0;
  const visible = win.IntersectionObserver && new win.IntersectionObserver((changes) => {
    for (const change of changes) {
      const item = entries.find((p) => p.sheet === change.target);
      if (item) item.visible = change.isIntersecting;
    }
    start();
  }, { rootMargin: "90px" });

  function part(kind,parent){
    const el=document.createElement("span");
    el.className=kind;
    el.setAttribute("aria-hidden","true");
    parent.append(el);
    return el;
  }
  function setupPhoto(p){
    // 切片全部继承照片本来的轮廓。所有视觉层都留在同一个可点击按钮中。
    const texture=p.sheet.querySelector(".texture");
    p.face=p.anchor.querySelector(".swing");
    p.shade=p.anchor.querySelector(".shadow");
    p.h=parseFloat(p.sheet.style.height);p.w=parseFloat(p.sheet.style.width);
    const cuts=[0,.49,.64,.76,.86,.94,1];
    p.strips=[];
    for(let j=0;j<cuts.length-1;j++){
      const band=part("air-band",p.sheet);
      const surface=j===0?texture:texture.cloneNode(true);
      const top=cuts[j]*p.h,bottom=cuts[j+1]*p.h;
      band.style.clipPath="inset("+Math.max(0,top-.52)+"px 0 "+Math.max(0,p.h-bottom-.52)+"px 0)";
      band.append(surface);
      p.strips.push({band,top,len:bottom-top,amount:Math.max(0,(top+bottom-p.h)*.5/.51/p.h)});
    }
  }
  function spring(obj,goal,freq,damping,dt){
    // 拆分长帧，防止切换标签页或滚动引起数值发散。
    const n=Math.max(1,Math.ceil(dt*100)),step=dt/n;
    for(let k=0;k<n;k++){
      obj.v+=(freq*freq*(goal-obj.x)-2*damping*freq*obj.v)*step;
      obj.x+=obj.v*step;
    }
    return obj.x;
  }
  function signal(p,t,dt){
    const phase=p.phase;
    const time=t-p.x*.48-p.y*.27;
    // 开启微风时，先从左到右吹过一次。翻页、编辑或勾选不重复触发。
    const u=t-front-p.x*.31-p.y*.17;
    const arrival=u>0&&u<1.46?sin(u*Math.PI/1.46)**2:0;
    const wave=1.73*time+.19*sin(.7*time+phase);
    const gust=Math.pow(.5+.5*sin(1.18*time+.5*sin(time*.41)),3);
    const pressure=clamp(.35+.19*sin(wave)+.38*gust+.53*arrival+.13*sin(2.9*time+phase)+.08*sin(4.01*time+phase*.63),.035,1);
    const pull=level*p.strength;
    const tPitch=p.held?0:pull*pressure;
    const tRoll=p.held?0:pull*(.81*sin(wave+.33)-.56*arrival+.35*sin(3.2*time+phase)+.21*sin(.97*time-.7)+.24*gust);
    const a=p.pitch,b=p.roll,c=p.bend;
    if(p.init){a.x=tPitch;b.x=tRoll;c.x=tPitch*.58;p.init=false}
    p.lift=clamp(spring(a,tPitch,6.3,.62,dt),0,1.6);
    p.lean=spring(b,tRoll,5.1,.65,dt);
    const curl=p.held?0:pull*clamp(pressure*.39+pressure*pressure*.85+.12*sin(4.35*time+phase)+.085*sin(6.2*time+phase));
    p.curl=clamp(spring(c,curl,8.8,.48,dt),0,1.5);
    p.twist=(.62*sin(wave+phase+.6)+.38*sin(2.8*time+phase))*p.lift;
  }
  function drawPhoto(p){
    const {lift,lean,twist,curl}=p;
    const pitch=clamp(lift*17,0,23),yaw=twist*5;
    p.face.style.transform="perspective(1700px) rotateZ(calc(var(--angle,0deg) + "+(lean*2.72).toFixed(3)+"deg)) rotateX("+pitch.toFixed(2)+"deg) rotateY("+yaw.toFixed(2)+"deg)";
    p.shade.style.translate=(lift*12).toFixed(2)+"px "+(lift*7).toFixed(2)+"px";
    p.shade.style.opacity=(.36-lift*.085).toFixed(3);
    // 沿纸面累加每段的投影高度，令相邻边界连续，而非整张照片等比缩放。
    let dx=0,dy=0;
    const roll=clamp(curl*.80,0,.98);
    for(const strip of p.strips){
      const {band,top,len,amount}=strip;
      const angle=roll*amount**1.45;
      const slope=cos(pitch*rad+angle)/cos(pitch*rad);
      const skew=sin(angle)*(.062+twist*.062)*(p.i%3===1?-1:1);
      if(top)band.style.transform="matrix(1,0,"+skew.toFixed(5)+","+slope.toFixed(5)+","+(dx-skew*top).toFixed(3)+","+(dy-slope*top).toFixed(3)+")";
      dx+=skew*len;dy+=slope*len;
    }
    p.sheet.style.setProperty("--print-light",clamp(curl*.84+.12*lift).toFixed(3));
  }
  function reset(p) {
    p.face.style.removeProperty("transform");p.shade.style.removeProperty("translate");p.shade.style.removeProperty("opacity");
    p.sheet.style.removeProperty("--print-light");
    for(const part of p.strips)part.band.style.removeProperty("transform");
    for(const v of [p.roll,p.pitch,p.bend]){v.x=0;v.v=0}
    p.lean=p.lift=p.curl=p.twist=0;p.moving=false;
  }

  function start() {
    if (enabled && !raf && !document.hidden && entries.length) raf = win.requestAnimationFrame(loop);
  }

  function advance(time, dt, offline, paint) {
    const cols = Number(prints.dataset.cols) || 1;
    let active = false;
    for (const p of entries) {
      if (!offline && !p.visible) continue;
      p.x = p.i % cols;
      p.y = Math.floor(p.i / cols);
      if (!level || p.held) {
        if (!p.moving) continue;
        if (Math.abs(p.roll.x) + Math.abs(p.pitch.x) + Math.abs(p.bend.x) < .011) {
          reset(p);
          continue;
        }
      }
      p.moving = true;
      signal(p, time, dt);
      if (paint) drawPhoto(p);
      active = true;
    }
    return active;
  }

  function loop(now) {
    raf = 0;
    if (!enabled || document.hidden) return;
    const dt = before ? Math.min(.085, (now - before) / 1000) : .016;
    if (dt < .014) return start();
    before = now;
    clock += dt;
    if (advance(clock, dt, false, true)) start();
    else before = 0;
  }

  function pause() {
    enabled = false;
    before = 0;
    if (raf) win.cancelAnimationFrame(raf);
    raf = 0;
  }

  function resume() {
    if (disposed) return;
    if (seekFrame >= 0) {
      for (const p of entries) p.shade.style.removeProperty("transition");
      seekFrame = -1;
    }
    enabled = true;
    start();
  }

  // 离线导出以固定子步推进与实时动画相同的弹簧。只提交目标帧，倒放时从初态重算。
  function seek(seconds) {
    if (disposed || !Number.isFinite(seconds)) return;
    pause();
    const target = Math.max(0, Math.round(seconds * 120));
    const cols = Number(prints.dataset.cols) || 1;
    if (seekFrame < 0 || target < seekFrame || cols !== seekCols) {
      seekCols = cols;
      seekFrame = 0;
      clock = front = 2.1;
      for (const p of entries) {
        reset(p);
        p.init = true;
        setInlineStyles(p.shade, { transition: "none" });
      }
      advance(clock, 0, true, target === 0);
    }
    while (seekFrame < target) {
      clock = 2.1 + (++seekFrame) / 120;
      advance(clock, 1 / 120, true, seekFrame === target);
    }
  }

  function detach() {
    visible?.disconnect();
    for (const p of entries) p.unbind();
    entries = [];
  }

  function attach() {
    detach();
    seekFrame = -1;
    entries = Array.from(prints.children, (anchor, i) => {
      const sheet = anchor.querySelector(".paper");
      const p = {
        anchor, sheet, i, lift: 0, phase: i * 2.41 + .25, strength: .97 + .09 * cos(i * 4.2),
        visible: true, held: false, moving: false, init: true,
        roll: { x: 0, v: 0 }, pitch: { x: 0, v: 0 }, bend: { x: 0, v: 0 }
      };
      setupPhoto(p);
      let hover = false, focus = false;
      const hold = () => { p.held = hover || focus; start(); };
      const handlers = {
        pointerenter(e) { hover = e.pointerType !== "touch"; hold(); },
        pointerleave() { hover = false; hold(); },
        focusin(e) { focus = e.target.matches(":focus-visible"); hold(); },
        focusout() { focus = false; hold(); }
      };
      for (const [type, fn] of Object.entries(handlers)) anchor.addEventListener(type, fn);
      p.unbind = () => {
        for (const [type, fn] of Object.entries(handlers)) anchor.removeEventListener(type, fn);
      };
      visible?.observe(sheet);
      return p;
    });
    resume();
  }

  function strength(value) {
    if (value > level) front = clock;
    if (value !== level && seekFrame >= 0) {
      seekFrame = -1;
      for (const p of entries) p.shade.style.removeProperty("transition");
    }
    level = value;
    if (!level) for (const p of entries) if (!p.visible && p.moving) reset(p);
    start();
  }

  function visibility() {
    before = 0;
    start();
  }
  document.addEventListener("visibilitychange", visibility);
  return {
    attach, strength, pause, resume, seek,
    destroy() {
      disposed = true;
      pause();
      detach();
      document.removeEventListener("visibilitychange", visibility);
    }
  };
}

module.exports = { createPhotoDisplay, cropPrint };
