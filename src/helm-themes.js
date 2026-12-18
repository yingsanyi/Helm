const DEFAULT_THEME = "warm";
const DEFAULT_MARKDOWN_STYLE = "both";

const HELM_MARKDOWN_STYLES = [
  {
    id: "both",
    name: "阅读视图 + 实时预览",
    shortName: "阅读与预览",
    desc: "同时美化阅读视图与实时预览，并随当前 Helm 主题自动切换"
  },
  {
    id: "reading",
    name: "仅阅读视图",
    shortName: "仅阅读视图",
    desc: "只美化阅读视图（Reading View），编辑态保持 Obsidian 原生样式"
  },
  {
    id: "off",
    name: "关闭",
    shortName: "已关闭",
    desc: "不干预 Markdown 笔记样式，完全使用 Obsidian 原生主题"
  }
];

const HELM_THEMES = [
  {
    id: "warm",
    name: "暖棉白",
    shortName: "暖棉白",
    desc: "晨光下的米白纸张与原木，搭配墨绿字迹",
    icon: "sun",
    swatches: ["#eee9dc", "#fffdf6", "#345c4b", "#945428"],
    dark: ["#1f211d", "#30332b", "#a6cbb1", "#e8b17e"]
  },
  {
    id: "gallery",
    name: "画廊白",
    shortName: "画廊白",
    desc: "纯白墙面与柔和灰影，适合阅读与写作",
    icon: "panels-top-left",
    swatches: ["#eeefed", "#ffffff", "#3f5452", "#705d45"],
    dark: ["#1c1e1e", "#313434", "#b7ceca", "#d5bea1"]
  },
  {
    id: "retro",
    name: "复古斑驳",
    shortName: "复古斑驳",
    desc: "泛黄书页与琥珀色光影，温润如旧藏",
    icon: "book-open",
    swatches: ["#e6d3b1", "#f7e8c7", "#804021", "#933e1a"],
    dark: ["#261d18", "#403027", "#efb67d", "#f0ae78"]
  },
  {
    id: "green",
    name: "清晰绿",
    shortName: "清晰绿",
    desc: "夏日绿荫与薄荷色墙面，清透安静",
    icon: "leaf",
    swatches: ["#e1f2e7", "#fcfffd", "#076749", "#95501f"],
    dark: ["#12241e", "#223d33", "#85d8b1", "#eeb07e"]
  }
];

// The hanging desk stores display names. Earlier plugin settings stored IDs.
const THEME_IDS = new Map([["fresh", "green"], ["tech", "gallery"], ["default", "warm"]]);
for (const { id, name } of HELM_THEMES) {
  THEME_IDS.set(name, id);
  THEME_IDS.set(id, id);
}
const MARKDOWN_STYLE_IDS = new Set(HELM_MARKDOWN_STYLES.map((item) => item.id));

function normalizeHelmTheme(value) {
  const key = String(value || "").trim().toLowerCase();
  return THEME_IDS.get(key) || DEFAULT_THEME;
}

function getHelmTheme(value) {
  const id = normalizeHelmTheme(value);
  return HELM_THEMES.find((item) => item.id === id) || HELM_THEMES[0];
}

function nextHelmTheme(value) {
  const current = normalizeHelmTheme(value);
  const idx = HELM_THEMES.findIndex((item) => item.id === current);
  return HELM_THEMES[(idx + 1) % HELM_THEMES.length].id;
}

function normalizeMarkdownStyle(value) {
  const key = String(value || "").trim().toLowerCase();
  return MARKDOWN_STYLE_IDS.has(key) ? key : DEFAULT_MARKDOWN_STYLE;
}

function getMarkdownStyle(value) {
  const id = normalizeMarkdownStyle(value);
  return HELM_MARKDOWN_STYLES.find((item) => item.id === id) || HELM_MARKDOWN_STYLES[0];
}

function nextMarkdownStyle(value) {
  const current = normalizeMarkdownStyle(value);
  const idx = HELM_MARKDOWN_STYLES.findIndex((item) => item.id === current);
  return HELM_MARKDOWN_STYLES[(idx + 1) % HELM_MARKDOWN_STYLES.length].id;
}

// CSS variables let an open chart or board preview change colour in place.
// Keep the palette as a fallback for SVGs rendered outside the Helm view.
function getThemeVisuals(themeId, isDark) {
  const theme = getHelmTheme(themeId);
  const [bg, sheet, tone, ochre] = isDark ? theme.dark : theme.swatches;
  const accent = "var(--helm-accent, " + tone + ")";
  const gold = "var(--helm-gold, " + ochre + ")";
  const paper = "var(--helm-paper, " + sheet + ")";
  const wall = "var(--helm-bg, " + bg + ")";
  const mix = (a, percent, b) => "color-mix(in srgb, " + a + " " + percent + "%, " + b + ")";
  const moduleColors = [accent, "var(--helm-slate, #557284)", gold, "var(--helm-violet, #83677e)",
    mix(accent, 56, gold), mix(gold, 62, "var(--helm-violet, #83677e)")];
  return {
    weekGradStart: mix(accent, 75, paper),
    weekGradEnd: accent,
    weekBarPassive: mix(accent, 30, "transparent"),
    weekTodayDot: accent,
    weekBaseLine: "var(--helm-line)",
    boardColor: moduleColors[1],
    noteFallbackColor: accent,
    moduleColors,
    boardArt: moduleColors.slice(0, 3).map((color) => ({
      bg0: mix(color, 7, paper),
      bg1: mix(color, 9, wall),
      glow: mix(color, 14, "transparent"),
      nodeFill: paper,
      nodeStroke: mix(color, 40, paper),
      subFill: mix(paper, 66, wall),
      subStroke: mix(color, 20, paper),
      edge: mix(color, 52, paper)
    }))
  };
}

module.exports = {
  DEFAULT_THEME,
  DEFAULT_MARKDOWN_STYLE,
  HELM_THEMES,
  HELM_MARKDOWN_STYLES,
  normalizeHelmTheme,
  getHelmTheme,
  nextHelmTheme,
  normalizeMarkdownStyle,
  getMarkdownStyle,
  nextMarkdownStyle,
  getThemeVisuals
};
