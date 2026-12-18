/* =====================================================================
   Helm 舵轮 · AI 伙伴 / 桌宠「舵豆 (Helmie)」矢量渲染引擎（纯函数，零 DOM 依赖）
   支持：
   - 6 种插件交互状态：idle / thinking / writing / spark / guard / sleep
   - 3 套 Helm 主题自适应配色：fresh（小清新）/ tech（简约科技）/ default（经典默认）
   - 完整桌宠立绘 SVG 与紧凑 32px 头像 SVG
   ===================================================================== */

const { normalizeHelmTheme } = require("./helm-themes.js");

const DEFAULT_MASCOT_NAME = "舵豆";
const DEFAULT_MASCOT_SIZE = "md";

const MASCOT_SIZES = [
  { id: "sm", label: "小巧（58px）", px: 58 },
  { id: "md", label: "标准（74px）", px: 74 },
  { id: "lg", label: "醒目（92px）", px: 92 }
];

const MASCOT_STATES = [
  {
    id: "idle",
    label: "待机陪伴",
    shortLabel: "待机",
    desc: "手握迷你舵轮与速记纸片，静静陪你整理思路"
  },
  {
    id: "thinking",
    label: "AI 思考中",
    shortLabel: "思考",
    desc: "嫩芽泛起冰蓝微光，头顶浮现旋转的全息舵轮罗盘"
  },
  {
    id: "writing",
    label: "速记卡片",
    shortLabel: "速记",
    desc: "握着薄荷小铅笔，认真把灵感写进卡片库"
  },
  {
    id: "spark",
    label: "灵感发芽",
    shortLabel: "灵感",
    desc: "双眸闪着星光，嫩芽间绽放出金色的灵感星芽"
  },
  {
    id: "guard",
    label: "拾光守护",
    shortLabel: "守护",
    desc: "抱紧黄铜小锁并提着暖光提灯，守护私密与加密内容"
  },
  {
    id: "sleep",
    label: "休眠摸鱼",
    shortLabel: "摸鱼",
    desc: "窝在软乎乎的薄荷云朵软垫上打盹，不打扰专注写作"
  }
];

const MASCOT_STATE_IDS = new Set(MASCOT_STATES.map((s) => s.id));
const MASCOT_SIZE_IDS = new Set(MASCOT_SIZES.map((s) => s.id));

let svgUidCounter = 0;

function normalizeMascotState(value) {
  const key = String(value || "").trim().toLowerCase();
  return MASCOT_STATE_IDS.has(key) ? key : "idle";
}

function normalizeMascotSize(value) {
  const key = String(value || "").trim().toLowerCase();
  return MASCOT_SIZE_IDS.has(key) ? key : DEFAULT_MASCOT_SIZE;
}

function getMascotStateMeta(stateId) {
  const id = normalizeMascotState(stateId);
  return MASCOT_STATES.find((s) => s.id === id) || MASCOT_STATES[0];
}

function getMascotSizeMeta(sizeId) {
  const id = normalizeMascotSize(sizeId);
  return MASCOT_SIZES.find((s) => s.id === id) || MASCOT_SIZES[1];
}

function getMascotPalette(themeId) {
  const id = normalizeHelmTheme(themeId);
  if (id === "tech") {
    return {
      themeId: "tech",
      outline: "#3F322A",
      potatoLight: "#F7DCAB",
      potatoMid: "#E6BC82",
      potatoShade: "#CA975C",
      speckle: "#BF8A4F",
      cheek: "#F49988",
      eye: "#35241B",
      mouthFill: "#E06E5D",
      sproutLight: "#7DE8F8",
      sproutMid: "#38BDF8",
      sproutDeep: "#2563EB",
      scarfMain: "#3B82F6",
      scarfAccent: "#7DD3FC",
      scarfShade: "#2563EB",
      brassLight: "#F6DA8B",
      brassMid: "#D8A44B",
      brassDeep: "#9F6E26",
      woodMid: "#9B6237",
      woodDark: "#744522",
      holo: "#60A5FA",
      holoBright: "#BAE6FD",
      spark: "#FDE047",
      sparkWarm: "#F59E0B",
      cushionLight: "#E0F2FE",
      cushionShade: "#B9D8F0",
      cardPaper: "#F8FAFC",
      cardLine: "#94A3B8",
      pencilBody: "#38BDF8",
      lanternGlow: "#FDE68A"
    };
  }
  if (id === "default") {
    return {
      themeId: "default",
      outline: "#4A3A30",
      potatoLight: "#F6D9A3",
      potatoMid: "#E3B87E",
      potatoShade: "#C79357",
      speckle: "#BC864A",
      cheek: "#F29884",
      eye: "#3A261B",
      mouthFill: "#DE6C5B",
      sproutLight: "#98C57E",
      sproutMid: "#5F8A4A",
      sproutDeep: "#466A36",
      scarfMain: "#638E51",
      scarfAccent: "#92BFB8",
      scarfShade: "#4B6F3C",
      brassLight: "#F3D380",
      brassMid: "#D69E45",
      brassDeep: "#9B6A24",
      woodMid: "#9F6438",
      woodDark: "#784723",
      holo: "#5B9BFF",
      holoBright: "#BEE3FF",
      spark: "#FDE047",
      sparkWarm: "#F59E0B",
      cushionLight: "#E8EFE6",
      cushionShade: "#C7D8C4",
      cardPaper: "#FFFDF7",
      cardLine: "#C7B9A5",
      pencilBody: "#6E9A59",
      lanternGlow: "#FCD34D"
    };
  }
  // fresh（默认：小清新薄荷）
  return {
    themeId: "fresh",
    outline: "#4A3A30",
    potatoLight: "#F8DCA6",
    potatoMid: "#E4BA80",
    potatoShade: "#C9965A",
    speckle: "#BE884C",
    cheek: "#F49A86",
    eye: "#3A261B",
    mouthFill: "#E06D5C",
    sproutLight: "#76D6BC",
    sproutMid: "#3B9D86",
    sproutDeep: "#2B7D69",
    scarfMain: "#3B9D86",
    scarfAccent: "#64B2C8",
    scarfShade: "#2A7A67",
    brassLight: "#F5D684",
    brassMid: "#D9A148",
    brassDeep: "#9E6B24",
    woodMid: "#A26537",
    woodDark: "#7A4823",
    holo: "#5B9BFF",
    holoBright: "#BCE6FF",
    spark: "#FDE047",
    sparkWarm: "#F59E0B",
    cushionLight: "#E5F4EF",
    cushionShade: "#C0DDD4",
    cardPaper: "#FFFDF7",
    cardLine: "#C9BBA6",
    pencilBody: "#54B89E",
    lanternGlow: "#FCD34D"
  };
}

function renderBrassHelmPin(cx, cy, r, p) {
  const spokes = [];
  for (let i = 0; i < 8; i += 1) {
    const rad = (i * Math.PI) / 4;
    const x1 = (cx + Math.cos(rad) * (r * 0.35)).toFixed(2);
    const y1 = (cy + Math.sin(rad) * (r * 0.35)).toFixed(2);
    const x2 = (cx + Math.cos(rad) * (r * 1.28)).toFixed(2);
    const y2 = (cy + Math.sin(rad) * (r * 1.28)).toFixed(2);
    spokes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.outline}" stroke-width="2.1" stroke-linecap="round"/>`);
    spokes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.brassLight}" stroke-width="1.05" stroke-linecap="round"/>`);
  }
  return `
    <g class="hm-helm-pin" aria-hidden="true">
      ${spokes.join("")}
      <circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${p.outline}" stroke-width="3.2"/>
      <circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${p.brassMid}" stroke-width="1.8"/>
      <circle cx="${cx}" cy="${cy}" r="${(r * 0.38).toFixed(2)}" fill="${p.brassLight}" stroke="${p.outline}" stroke-width="1.5"/>
    </g>
  `;
}

function renderMiniWoodenHelm(cx, cy, r, p) {
  const spokes = [];
  for (let i = 0; i < 8; i += 1) {
    const rad = (i * Math.PI) / 4;
    const x1 = (cx + Math.cos(rad) * (r * 0.25)).toFixed(2);
    const y1 = (cy + Math.sin(rad) * (r * 0.25)).toFixed(2);
    const x2 = (cx + Math.cos(rad) * (r * 1.32)).toFixed(2);
    const y2 = (cy + Math.sin(rad) * (r * 1.32)).toFixed(2);
    spokes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.outline}" stroke-width="4.2" stroke-linecap="round"/>`);
    spokes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.woodMid}" stroke-width="2.1" stroke-linecap="round"/>`);
  }
  return `
    <g class="hm-prop-helm" transform-origin="${cx}px ${cy}px">
      ${spokes.join("")}
      <circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${p.outline}" stroke-width="6.2"/>
      <circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${p.woodMid}" stroke-width="3.4"/>
      <circle cx="${cx}" cy="${cy}" r="${(r * 0.35).toFixed(2)}" fill="${p.brassLight}" stroke="${p.outline}" stroke-width="2.2"/>
      <circle cx="${cx}" cy="${cy}" r="${(r * 0.14).toFixed(2)}" fill="${p.brassDeep}"/>
    </g>
  `;
}

function renderHoloHelmCompass(cx, cy, r, p) {
  const spokes = [];
  for (let i = 0; i < 8; i += 1) {
    const rad = (i * Math.PI) / 4;
    const x1 = (cx + Math.cos(rad) * (r * 0.28)).toFixed(2);
    const y1 = (cy + Math.sin(rad) * (r * 0.28)).toFixed(2);
    const x2 = (cx + Math.cos(rad) * (r * 1.32)).toFixed(2);
    const y2 = (cy + Math.sin(rad) * (r * 1.32)).toFixed(2);
    spokes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${p.holo}" stroke-width="1.8" stroke-linecap="round"/>`);
  }
  return `
    <g class="hm-holo-group" aria-hidden="true">
      <ellipse cx="${cx}" cy="${(cy + 8).toFixed(1)}" rx="26" ry="7.5" fill="none" stroke="${p.holoBright}" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.85"/>
      <g class="hm-holo-wheel" style="transform-origin:${cx}px ${cy}px">
        <circle cx="${cx}" cy="${cy}" r="${(r * 1.4).toFixed(1)}" fill="${p.holo}" opacity="0.14"/>
        ${spokes.join("")}
        <circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="none" stroke="${p.holo}" stroke-width="2.2"/>
        <circle cx="${cx}" cy="${cy}" r="${(r * 0.42).toFixed(1)}" fill="${p.holoBright}" stroke="${p.holo}" stroke-width="1.5"/>
      </g>
      <circle cx="${cx - 24}" cy="${cy - 4}" r="2.1" fill="${p.holo}" class="hm-twinkle"/>
      <circle cx="${cx + 24}" cy="${cy - 6}" r="1.7" fill="${p.holoBright}" class="hm-twinkle hm-delay-1"/>
    </g>
  `;
}

function renderSprout(p, uid, options) {
  const opts = options || {};
  const isThinking = !!opts.thinking;
  const isSpark = !!opts.spark;
  const isSleep = !!opts.sleep;
  const leafFill = isThinking ? `url(#${uid}-leaf-think)` : `url(#${uid}-leaf)`;
  const stemStroke = isThinking ? p.holo : p.sproutDeep;
  const inner = `
    <g class="hm-sprout">
      <path d="M80 45 C80 39 79.5 34 80 30" fill="none" stroke="${p.outline}" stroke-width="5.2" stroke-linecap="round"/>
      <path d="M80 45 C80 39 79.5 34 80 30" fill="none" stroke="${stemStroke}" stroke-width="2.4" stroke-linecap="round"/>
      <!-- 左嫩叶 -->
      <path d="M79 34 C74 22 57 18 53 25 C50 31 61 40 78 36 Z" fill="${leafFill}" stroke="${p.outline}" stroke-width="3" stroke-linejoin="round"/>
      <path d="M75 34 C69 30 62 27 57 26.5" fill="none" stroke="${p.outline}" stroke-width="1.4" stroke-linecap="round" opacity="0.45"/>
      <!-- 右嫩叶 -->
      <path d="M80 34 C84 20 100 14 105 21 C109 27 98 39 81 36 Z" fill="${leafFill}" stroke="${p.outline}" stroke-width="3" stroke-linejoin="round"/>
      <path d="M84 33.5 C90 29 96 25 101 23.5" fill="none" stroke="${p.outline}" stroke-width="1.4" stroke-linecap="round" opacity="0.45"/>
      ${isSpark ? `
        <g class="hm-spark-bud">
          <circle cx="80" cy="23" r="14" fill="${p.spark}" opacity="0.28"/>
          <path d="M80 7 L83.4 17.6 L94 21 L83.4 24.4 L80 35 L76.6 24.4 L66 21 L76.6 17.6 Z" fill="${p.spark}" stroke="${p.sparkWarm}" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="80" cy="21" r="3.4" fill="#FFFFFF" opacity="0.9"/>
        </g>
      ` : ""}
    </g>
  `;
  if (isSleep) {
    return `<g transform="translate(53 71) rotate(-32) scale(0.92) translate(-80 -44)">${inner}</g>`;
  }
  return inner;
}

function renderStandingBody(p, uid) {
  return `
    <!-- 柔和落地阴影 -->
    <ellipse cx="80" cy="144" rx="40" ry="7.5" fill="${p.outline}" opacity="0.11"/>
    <!-- 小短脚 -->
    <ellipse cx="62" cy="136.5" rx="11.5" ry="6.2" fill="${p.potatoShade}" stroke="${p.outline}" stroke-width="3.2"/>
    <ellipse cx="98" cy="136.5" rx="11.5" ry="6.2" fill="${p.potatoShade}" stroke="${p.outline}" stroke-width="3.2"/>
    <!-- 饱满圆润土豆本体（上微收、下微圆的有机块茎轮廓） -->
    <path class="hm-tuber" d="M80 42 C104 42 123 61 124.5 92 C126 118 111 136 80 136 C49 136 34 118 35.5 92 C37 61 56 42 80 42 Z" fill="url(#${uid}-body)" stroke="${p.outline}" stroke-width="3.4" stroke-linejoin="round"/>
    <!-- 顶部奶油高光 -->
    <path d="M55 56 C62 49 72 47 82 47.5" fill="none" stroke="#FFF8EA" stroke-width="4.2" stroke-linecap="round" opacity="0.65"/>
    <!-- 自然土豆芽眼与暖褐斑点 -->
    <ellipse cx="52" cy="68" rx="3.4" ry="2.2" transform="rotate(-18 52 68)" fill="${p.speckle}" opacity="0.34"/>
    <circle cx="109" cy="67" r="2.6" fill="${p.speckle}" opacity="0.30"/>
    <ellipse cx="47" cy="112" rx="4.2" ry="2.7" transform="rotate(14 47 112)" fill="${p.speckle}" opacity="0.32"/>
    <circle cx="111" cy="116" r="3.2" fill="${p.speckle}" opacity="0.28"/>
    <circle cx="96" cy="54" r="1.9" fill="${p.speckle}" opacity="0.28"/>
  `;
}

function renderScarf(p, options) {
  const opts = options || {};
  const hideKnot = !!opts.hideKnot;
  const hidePin = !!opts.hidePin;
  return `
    <g class="hm-scarf">
      <!-- 领巾主体 -->
      <path d="M36.5 94 C54 104 106 104 123.5 94 L123 102.5 C105 113 55 113 37 102.5 Z" fill="${p.scarfMain}" stroke="${p.outline}" stroke-width="2.8" stroke-linejoin="round"/>
      <!-- 海风蓝细边点缀 -->
      <path d="M40 99.5 C57 108.5 103 108.5 120 99.5" fill="none" stroke="${p.scarfAccent}" stroke-width="2.2" stroke-linecap="round" opacity="0.88"/>
      ${hideKnot ? "" : `
        <!-- 领巾飘带 -->
        <path d="M77 107 C71 113 67 120 71 124 C75 126 79 120 80 112 Z" fill="${p.scarfAccent}" stroke="${p.outline}" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M83 107 C89 113 93 120 89 124 C85 126 81 120 80 112 Z" fill="${p.scarfMain}" stroke="${p.outline}" stroke-width="2.5" stroke-linejoin="round"/>
        <!-- 领巾蝴蝶结芯 -->
        <ellipse cx="80" cy="107.5" rx="5.2" ry="4.4" fill="${p.scarfMain}" stroke="${p.outline}" stroke-width="2.6"/>
      `}
      ${hidePin ? "" : renderBrassHelmPin(97, 102.5, 6.2, p)}
    </g>
  `;
}

function renderIdleOverlay(p) {
  return `
    <!-- 脸部：大眼睛 + 腮红 + 开心笑 -->
    <g class="hm-face">
      <ellipse cx="53" cy="86.5" rx="7.2" ry="4.2" fill="${p.cheek}" opacity="0.62"/>
      <ellipse cx="107" cy="86.5" rx="7.2" ry="4.2" fill="${p.cheek}" opacity="0.62"/>
      <g class="hm-eyes">
        <ellipse cx="64.5" cy="76" rx="5.8" ry="6.8" fill="${p.eye}"/>
        <circle cx="62.6" cy="73.5" r="2.2" fill="#FFFFFF"/>
        <circle cx="66.5" cy="78.8" r="1.0" fill="#FFFFFF" opacity="0.85"/>
        <ellipse cx="95.5" cy="76" rx="5.8" ry="6.8" fill="${p.eye}"/>
        <circle cx="93.6" cy="73.5" r="2.2" fill="#FFFFFF"/>
        <circle cx="97.5" cy="78.8" r="1.0" fill="#FFFFFF" opacity="0.85"/>
      </g>
      <path d="M73.5 82.5 Q80 93.5 86.5 82.5 Z" fill="${p.mouthFill}" stroke="${p.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    </g>
    ${renderScarf(p)}
    <!-- 左手握迷你木质舵轮 -->
    <g class="hm-arm-left">
      ${renderMiniWoodenHelm(34, 102, 13.5, p)}
      <path d="M40 94 C31 94 27 101 32 106 C36 109 42 106 44 101" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <!-- 右手举迷你速记卡片 -->
    <g class="hm-arm-right">
      <g transform="rotate(10 129 98)">
        <rect x="117" y="84" width="22" height="27" rx="4" fill="${p.cardPaper}" stroke="${p.outline}" stroke-width="2.6"/>
        <line x1="122" y1="92" x2="134" y2="92" stroke="${p.cardLine}" stroke-width="2" stroke-linecap="round"/>
        <line x1="122" y1="98" x2="133" y2="98" stroke="${p.cardLine}" stroke-width="2" stroke-linecap="round"/>
        <line x1="122" y1="104" x2="129" y2="104" stroke="${p.cardLine}" stroke-width="2" stroke-linecap="round"/>
      </g>
      <path d="M121 97 C128 96 131 103 126 108 C122 111 117 107 116 102" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  `;
}

function renderThinkingOverlay(p) {
  return `
    ${renderHoloHelmCompass(80, 10.5, 7.6, p)}
    <g class="hm-face">
      <ellipse cx="53" cy="88" rx="6.8" ry="4" fill="${p.cheek}" opacity="0.58"/>
      <ellipse cx="107" cy="88" rx="6.8" ry="4" fill="${p.cheek}" opacity="0.58"/>
      <g class="hm-eyes">
        <ellipse cx="64.5" cy="75" rx="5.8" ry="6.6" fill="${p.eye}"/>
        <circle cx="63.5" cy="71.6" r="2.3" fill="#FFFFFF"/>
        <ellipse cx="95.5" cy="75" rx="5.8" ry="6.6" fill="${p.eye}"/>
        <circle cx="94.5" cy="71.6" r="2.3" fill="#FFFFFF"/>
      </g>
      <!-- 好奇小 o 嘴 -->
      <ellipse cx="80" cy="85.5" rx="3.4" ry="4.2" fill="${p.mouthFill}" stroke="${p.outline}" stroke-width="2.3"/>
    </g>
    ${renderScarf(p)}
    <!-- 左手托下巴 -->
    <path d="M40 100 C43 92 56 90 66 93 C71 95 72 101 66 105 C56 109 44 109 39 104 Z" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linejoin="round"/>
    <!-- 右手自然垂放 -->
    <path d="M122 98 C129 102 129 111 122 114 C118 115 114 111 115 106" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round"/>
  `;
}

function renderWritingOverlay(p) {
  return `
    <g class="hm-face">
      <ellipse cx="53" cy="88.5" rx="6.8" ry="4" fill="${p.cheek}" opacity="0.62"/>
      <ellipse cx="107" cy="88.5" rx="6.8" ry="4" fill="${p.cheek}" opacity="0.62"/>
      <!-- 认真小眉毛 -->
      <path d="M58 68 L69 72" stroke="${p.outline}" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M102 68 L91 72" stroke="${p.outline}" stroke-width="2.8" stroke-linecap="round"/>
      <g class="hm-eyes">
        <ellipse cx="64.5" cy="79" rx="5.3" ry="6.0" fill="${p.eye}"/>
        <circle cx="63" cy="77" r="2.0" fill="#FFFFFF"/>
        <ellipse cx="95.5" cy="79" rx="5.3" ry="6.0" fill="${p.eye}"/>
        <circle cx="94" cy="77" r="2.0" fill="#FFFFFF"/>
      </g>
      <path d="M75 86 Q77.5 89.5 80 86.5 Q82.5 89.5 85 86" fill="none" stroke="${p.outline}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    ${renderScarf(p, { hideKnot: true })}
    <!-- 速记卡片纸张 -->
    <g class="hm-note-pad">
      <path d="M49 118 L111 118 L117 139 L43 139 Z" fill="${p.cardPaper}" stroke="${p.outline}" stroke-width="2.8" stroke-linejoin="round"/>
      <line x1="57" y1="125" x2="96" y2="125" stroke="${p.cardLine}" stroke-width="2.1" stroke-linecap="round"/>
      <line x1="55" y1="131.5" x2="103" y2="131.5" stroke="${p.cardLine}" stroke-width="2.1" stroke-linecap="round"/>
    </g>
    <!-- 左小手压纸 -->
    <path d="M40 104 C42 114 48 122 57 121 C62 120 63 114 58 110" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <!-- 右小手紧握薄荷小铅笔 -->
    <g class="hm-pencil">
      <g transform="rotate(28 96 116)">
        <rect x="92" y="90" width="8.5" height="25" rx="2.5" fill="${p.pencilBody}" stroke="${p.outline}" stroke-width="2.4"/>
        <polygon points="92,115 100.5,115 96.2,124.5" fill="#F5D7A6" stroke="${p.outline}" stroke-width="2.2" stroke-linejoin="round"/>
        <polygon points="94.6,120.8 97.8,120.8 96.2,124.5" fill="${p.outline}"/>
      </g>
      <path d="M119 103 C114 114 103 118 93 114 C88 112 89 105 95 104 C103 103 111 103 116 99" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <!-- 专注动效小短线 -->
    <g class="hm-motion-rays" stroke="${p.sparkWarm}" stroke-width="2.8" stroke-linecap="round" opacity="0.8">
      <line x1="131" y1="74" x2="139" y2="70"/>
      <line x1="133" y1="84" x2="142" y2="84"/>
      <line x1="131" y1="94" x2="138" y2="98"/>
    </g>
  `;
}

function renderSparkOverlay(p) {
  return `
    <!-- 周围星光闪耀 -->
    <g class="hm-spark-stars">
      <path d="M27 72 L29 77 L34 79 L29 81 L27 86 L25 81 L20 79 L25 77 Z" fill="${p.spark}" stroke="${p.sparkWarm}" stroke-width="1.2" class="hm-twinkle"/>
      <path d="M133 70 L135 75 L140 77 L135 79 L133 84 L131 79 L126 77 L131 75 Z" fill="${p.spark}" stroke="${p.sparkWarm}" stroke-width="1.2" class="hm-twinkle hm-delay-1"/>
      <line x1="46" y1="30" x2="52" y2="36" stroke="${p.sparkWarm}" stroke-width="2.6" stroke-linecap="round" opacity="0.8"/>
      <line x1="114" y1="30" x2="108" y2="36" stroke="${p.sparkWarm}" stroke-width="2.6" stroke-linecap="round" opacity="0.8"/>
    </g>
    <g class="hm-face">
      <ellipse cx="52.5" cy="87.5" rx="7.6" ry="4.4" fill="${p.cheek}" opacity="0.68"/>
      <ellipse cx="107.5" cy="87.5" rx="7.6" ry="4.4" fill="${p.cheek}" opacity="0.68"/>
      <!-- 星星眼 -->
      <g class="hm-eyes">
        <ellipse cx="64.5" cy="76" rx="6.4" ry="7.2" fill="${p.eye}"/>
        <path d="M64.5 70.6 L66 74.5 L69.8 76 L66 77.5 L64.5 81.4 L63 77.5 L59.2 76 L63 74.5 Z" fill="${p.spark}"/>
        <ellipse cx="95.5" cy="76" rx="6.4" ry="7.2" fill="${p.eye}"/>
        <path d="M95.5 70.6 L97 74.5 L100.8 76 L97 77.5 L95.5 81.4 L94 77.5 L90.2 76 L94 74.5 Z" fill="${p.spark}"/>
      </g>
      <path d="M72.5 83 Q80 95.5 87.5 83 Z" fill="${p.mouthFill}" stroke="${p.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    </g>
    ${renderScarf(p)}
    <!-- 双手开心高举 -->
    <path d="M38 96 C26 89 23 78 30 75 C35 73 41 79 44 88" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M122 96 C134 89 137 78 130 75 C125 73 119 79 116 88" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
  `;
}

function renderGuardOverlay(p) {
  return `
    <g class="hm-face">
      <ellipse cx="53" cy="86.5" rx="6.8" ry="4" fill="${p.cheek}" opacity="0.58"/>
      <ellipse cx="107" cy="86.5" rx="6.8" ry="4" fill="${p.cheek}" opacity="0.58"/>
      <!-- 坚定小护卫眉 -->
      <path d="M58 67.5 L69 70.5" stroke="${p.outline}" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M102 67.5 L91 70.5" stroke="${p.outline}" stroke-width="2.8" stroke-linecap="round"/>
      <g class="hm-eyes">
        <ellipse cx="64.5" cy="77.5" rx="5.5" ry="6.2" fill="${p.eye}"/>
        <circle cx="62.8" cy="75.3" r="2.1" fill="#FFFFFF"/>
        <ellipse cx="95.5" cy="77.5" rx="5.5" ry="6.2" fill="${p.eye}"/>
        <circle cx="93.8" cy="75.3" r="2.1" fill="#FFFFFF"/>
      </g>
      <path d="M74.5 85.5 Q77.3 88.5 80 86 Q82.7 88.5 85.5 85.5" fill="none" stroke="${p.outline}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    ${renderScarf(p, { hideKnot: true, hidePin: true })}
    <!-- 怀抱黄铜安全锁 -->
    <g class="hm-padlock">
      <path d="M71 103 V96.5 C71 91 89 91 89 96.5 V103" fill="none" stroke="${p.outline}" stroke-width="6" stroke-linecap="round"/>
      <path d="M71 103 V96.5 C71 91 89 91 89 96.5 V103" fill="none" stroke="${p.brassLight}" stroke-width="2.8" stroke-linecap="round"/>
      <rect x="65" y="102" width="30" height="25" rx="6" fill="${p.brassMid}" stroke="${p.outline}" stroke-width="2.8"/>
      <rect x="68.5" y="105" width="8" height="4" rx="2" fill="${p.brassLight}" opacity="0.75"/>
      <circle cx="80" cy="112" r="3" fill="${p.outline}"/>
      <path d="M78.5 113.5 L81.5 113.5 L82.2 120.5 L77.8 120.5 Z" fill="${p.outline}"/>
    </g>
    <!-- 左小手抱紧小锁 -->
    <path d="M40 104 C48 112 58 115 67 114 C71 113 71 107 66 105" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <!-- 右小手提拾光暖灯 -->
    <g class="hm-lantern">
      <circle cx="131" cy="121" r="18" fill="${p.lanternGlow}" opacity="0.28" class="hm-lantern-glow"/>
      <path d="M126 107 C126 102 136 102 136 107" fill="none" stroke="${p.outline}" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="122" y="107" width="18" height="4.5" rx="2" fill="${p.woodDark}" stroke="${p.outline}" stroke-width="2.2"/>
      <path d="M124 111.5 L138 111.5 L140 130 L122 130 Z" fill="${p.lanternGlow}" stroke="${p.outline}" stroke-width="2.4" stroke-linejoin="round"/>
      <ellipse cx="131" cy="121" rx="4.2" ry="6" fill="#FFFFFF" opacity="0.82"/>
      <rect x="121" y="129.5" width="20" height="4.5" rx="2" fill="${p.woodDark}" stroke="${p.outline}" stroke-width="2.2"/>
      <path d="M118 96 C126 95 133 98 133 103 C133 107 127 108 122 106" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  `;
}

function renderSleepScene(p, uid) {
  return `
    <!-- 软垫落地阴影 -->
    <ellipse cx="80" cy="141" rx="56" ry="8" fill="${p.outline}" opacity="0.11"/>
    <!-- 薄荷云朵软垫 -->
    <path d="M22 122 C22 107 46 102 80 102 C114 102 138 107 138 122 C138 134 115 138 80 138 C45 138 22 134 22 122 Z" fill="url(#${uid}-cushion)" stroke="${p.outline}" stroke-width="3.2" stroke-linejoin="round"/>
    <path d="M36 112 C52 107 108 107 124 112" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" opacity="0.65"/>
    <!-- 侧躺打盹的单个圆润土豆本体 -->
    <g class="hm-sleep-body">
      ${renderSprout(p, uid, { sleep: true })}
      <path d="M36 96 C36 72 58 61 85 63 C112 65 127 80 126 101 C125 118 107 126 81 126 C53 126 36 117 36 96 Z" fill="url(#${uid}-body)" stroke="${p.outline}" stroke-width="3.4" stroke-linejoin="round"/>
      <!-- 土豆斑点与高光 -->
      <path d="M56 71 C67 66 80 65 92 67" fill="none" stroke="#FFF8EA" stroke-width="3.8" stroke-linecap="round" opacity="0.6"/>
      <ellipse cx="109" cy="84" rx="3.8" ry="2.4" transform="rotate(18 109 84)" fill="${p.speckle}" opacity="0.32"/>
      <circle cx="115" cy="98" r="2.8" fill="${p.speckle}" opacity="0.28"/>
      <circle cx="52" cy="79" r="2.3" fill="${p.speckle}" opacity="0.30"/>
      <!-- 领巾裹在身侧 + 舵轮胸针 -->
      <path d="M97 65 C106 82 105 107 95 124 L103 122 C113 106 114 82 105 68 Z" fill="${p.scarfMain}" stroke="${p.outline}" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M101 70 C108 85 108 105 100 120" fill="none" stroke="${p.scarfAccent}" stroke-width="2" stroke-linecap="round" opacity="0.85"/>
      ${renderBrassHelmPin(101, 113, 5.4, p)}
      <!-- 乖巧睡颜 -->
      <ellipse cx="48" cy="105" rx="6.5" ry="3.8" fill="${p.cheek}" opacity="0.62"/>
      <ellipse cx="86" cy="101" rx="6.5" ry="3.8" fill="${p.cheek}" opacity="0.62"/>
      <path d="M51 98 Q56 91 61 97" fill="none" stroke="${p.outline}" stroke-width="3" stroke-linecap="round"/>
      <path d="M74 95 Q79 88 84 94" fill="none" stroke="${p.outline}" stroke-width="3" stroke-linecap="round"/>
      <path d="M64 102 Q66.5 105.5 69 102.5 Q71.5 105 74 101.5" fill="none" stroke="${p.outline}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <!-- 两只小短手垫在下巴前 -->
      <ellipse cx="52" cy="121.5" rx="9" ry="5.5" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3"/>
      <ellipse cx="83" cy="121" rx="9" ry="5.5" fill="${p.potatoMid}" stroke="${p.outline}" stroke-width="3"/>
    </g>
    <!-- 飘浮的 zZz -->
    <g class="hm-zzz" fill="${p.scarfAccent}" stroke="${p.outline}" stroke-width="1.1" stroke-linejoin="round" font-family="ui-rounded, system-ui, sans-serif" font-weight="800">
      <text x="108" y="59" font-size="14" class="hm-z1">z</text>
      <text x="120" y="48" font-size="18" class="hm-z2">Z</text>
      <text x="134" y="36" font-size="22" class="hm-z3">Z</text>
    </g>
  `;
}

function renderMascotSvg(stateId, options) {
  const opts = options || {};
  const state = normalizeMascotState(stateId);
  const p = getMascotPalette(opts.theme);
  const uid = opts.uid || ("hm" + (++svgUidCounter));
  const label = opts.ariaLabel || ("Helm AI 伙伴 " + DEFAULT_MASCOT_NAME + " · " + getMascotStateMeta(state).label);

  const defs = `
    <defs>
      <radialGradient id="${uid}-body" cx="38%" cy="30%" r="72%">
        <stop offset="0%" stop-color="${p.potatoLight}"/>
        <stop offset="58%" stop-color="${p.potatoMid}"/>
        <stop offset="100%" stop-color="${p.potatoShade}"/>
      </radialGradient>
      <linearGradient id="${uid}-leaf" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${p.sproutLight}"/>
        <stop offset="100%" stop-color="${p.sproutMid}"/>
      </linearGradient>
      <linearGradient id="${uid}-leaf-think" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${p.holoBright}"/>
        <stop offset="100%" stop-color="${p.holo}"/>
      </linearGradient>
      <linearGradient id="${uid}-cushion" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${p.cushionLight}"/>
        <stop offset="100%" stop-color="${p.cushionShade}"/>
      </linearGradient>
    </defs>
  `;

  let bodyMarkup = "";
  if (state === "sleep") {
    bodyMarkup = renderSleepScene(p, uid);
  } else {
    let overlay = "";
    if (state === "thinking") overlay = renderThinkingOverlay(p);
    else if (state === "writing") overlay = renderWritingOverlay(p);
    else if (state === "spark") overlay = renderSparkOverlay(p);
    else if (state === "guard") overlay = renderGuardOverlay(p);
    else overlay = renderIdleOverlay(p);

    const rigMarkup = `
      <g class="hm-rig">
        ${renderSprout(p, uid, { thinking: state === "thinking", spark: state === "spark" })}
        ${renderStandingBody(p, uid)}
        ${overlay}
      </g>
    `;
    bodyMarkup = state === "thinking" ? `<g transform="translate(0 6)">${rigMarkup}</g>` : rigMarkup;
  }

  return `<svg class="helm-mascot-svg is-state-${state}" data-mascot-state="${state}" data-mascot-theme="${p.themeId}" viewBox="0 0 160 160" role="img" aria-label="${label.replace(/"/g, "&quot;")}" xmlns="http://www.w3.org/2000/svg">${defs}${bodyMarkup}</svg>`;
}

/**
 * 32px 紧凑头像版：用于对话窗口抬头、气泡徽章与收纳迷你芽球。
 */
function renderMascotAvatarSvg(options) {
  const opts = options || {};
  const p = getMascotPalette(opts.theme);
  const uid = opts.uid || ("hma" + (++svgUidCounter));
  const state = normalizeMascotState(opts.state || "idle");
  const isSleep = state === "sleep";
  const isSpark = state === "spark";
  const isThinking = state === "thinking";
  const leafFill = isThinking ? p.holo : p.sproutMid;
  const leafHi = isThinking ? p.holoBright : p.sproutLight;

  const eyes = isSleep
    ? `<path d="M23 36 Q26 32 29 36" fill="none" stroke="${p.outline}" stroke-width="2.4" stroke-linecap="round"/><path d="M35 36 Q38 32 41 36" fill="none" stroke="${p.outline}" stroke-width="2.4" stroke-linecap="round"/>`
    : isSpark
      ? `<circle cx="25.5" cy="34.5" r="3.4" fill="${p.eye}"/><path d="M25.5 31.8 L26.3 33.8 L28.2 34.5 L26.3 35.2 L25.5 37.2 L24.7 35.2 L22.8 34.5 L24.7 33.8 Z" fill="${p.spark}"/><circle cx="38.5" cy="34.5" r="3.4" fill="${p.eye}"/><path d="M38.5 31.8 L39.3 33.8 L41.2 34.5 L39.3 35.2 L38.5 37.2 L37.7 35.2 L35.8 34.5 L37.7 33.8 Z" fill="${p.spark}"/>`
      : `<circle cx="25.5" cy="34.5" r="3.1" fill="${p.eye}"/><circle cx="24.5" cy="33.3" r="1.1" fill="#FFFFFF"/><circle cx="38.5" cy="34.5" r="3.1" fill="${p.eye}"/><circle cx="37.5" cy="33.3" r="1.1" fill="#FFFFFF"/>`;

  return `<svg class="helm-mascot-avatar-svg" data-mascot-state="${state}" data-mascot-theme="${p.themeId}" viewBox="0 0 64 64" role="img" aria-label="舵豆头像" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="${uid}-ab" cx="38%" cy="30%" r="70%">
        <stop offset="0%" stop-color="${p.potatoLight}"/>
        <stop offset="65%" stop-color="${p.potatoMid}"/>
        <stop offset="100%" stop-color="${p.potatoShade}"/>
      </radialGradient>
    </defs>
    <!-- 嫩芽 -->
    <path d="M32 21 V15" stroke="${p.outline}" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M31.5 16.5 C28 10 19 9 18 13 C17 16.5 23 20 31 18 Z" fill="${leafHi}" stroke="${p.outline}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M32.5 16.5 C36 9.5 45 8.5 46 12.5 C47 16 41 20 33 18 Z" fill="${leafFill}" stroke="${p.outline}" stroke-width="2.1" stroke-linejoin="round"/>
    <!-- 圆润土豆脸 -->
    <path d="M32 19 C44 19 52 28 52 40 C52 51 44 58 32 58 C20 58 12 51 12 40 C12 28 20 19 32 19 Z" fill="url(#${uid}-ab)" stroke="${p.outline}" stroke-width="2.6"/>
    <circle cx="20" cy="29" r="1.5" fill="${p.speckle}" opacity="0.35"/>
    <circle cx="44" cy="29" r="1.3" fill="${p.speckle}" opacity="0.3"/>
    <ellipse cx="20" cy="40.5" rx="3.4" ry="2.1" fill="${p.cheek}" opacity="0.65"/>
    <ellipse cx="44" cy="40.5" rx="3.4" ry="2.1" fill="${p.cheek}" opacity="0.65"/>
    ${eyes}
    <path d="M29 39.5 Q32 43.5 35 39.5" fill="none" stroke="${p.outline}" stroke-width="2" stroke-linecap="round"/>
    <!-- 领巾 + 迷你舵轮点缀 -->
    <path d="M14.5 46 C23 51.5 41 51.5 49.5 46 L48 51.5 C40 56.5 24 56.5 16 51.5 Z" fill="${p.scarfMain}" stroke="${p.outline}" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="39.5" cy="50.5" r="3.4" fill="${p.brassLight}" stroke="${p.outline}" stroke-width="1.6"/>
  </svg>`;
}

module.exports = {
  DEFAULT_MASCOT_NAME,
  DEFAULT_MASCOT_SIZE,
  MASCOT_SIZES,
  MASCOT_STATES,
  normalizeMascotState,
  normalizeMascotSize,
  getMascotStateMeta,
  getMascotSizeMeta,
  getMascotPalette,
  renderMascotSvg,
  renderMascotAvatarSvg
};
