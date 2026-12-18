const DEFAULT_THEME = "fresh";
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
    id: "fresh",
    name: "小清新",
    shortName: "小清新",
    desc: "清透薄荷与柔雾纸白，轻盈舒展、柔和耐看",
    icon: "sprout",
    swatches: ["#f1f6f3", "#3b9d86", "#64b2c8", "#a89fcf"]
  },
  {
    id: "tech",
    name: "高级简约科技风",
    shortName: "简约科技",
    desc: "冷钛中性灰与冰蓝微光，精密克制、低噪聚焦",
    icon: "cpu",
    swatches: ["#11151f", "#5b9bff", "#38bdf8", "#8f9bb0"]
  },
  {
    id: "default",
    name: "经典默认",
    shortName: "经典默认",
    desc: "保留原版配色并跟随 Obsidian 当前主题",
    icon: "palette",
    swatches: ["#f6f5f2", "#5f8a4a", "#92bfb8", "#b394af"]
  }
];

const THEME_IDS = new Set(HELM_THEMES.map((item) => item.id));
const MARKDOWN_STYLE_IDS = new Set(HELM_MARKDOWN_STYLES.map((item) => item.id));

function normalizeHelmTheme(value) {
  const key = String(value || "").trim().toLowerCase();
  return THEME_IDS.has(key) ? key : DEFAULT_THEME;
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

function getThemeVisuals(themeId, isDark) {
  const id = normalizeHelmTheme(themeId);
  if (id === "fresh") {
    if (isDark) {
      return {
        weekGradStart: "#7fdcc2",
        weekGradEnd: "#4aa68e",
        weekBarPassive: "rgba(116, 214, 187, 0.34)",
        weekTodayDot: "#7fdcc2",
        weekBaseLine: "rgba(196, 232, 220, 0.10)",
        boardColor: "#78bdd4",
        noteFallbackColor: "#6bcbb0",
        moduleColors: ["#6bcbb0", "#76bdd6", "#b1aad9", "#e0ab86", "#91c48e", "#d49eb2"],
        boardArt: [
          {
            bg0: "#1c2d29",
            bg1: "#14201d",
            glow: "rgba(116,214,187,0.16)",
            nodeFill: "rgba(255,255,255,0.065)",
            nodeStroke: "rgba(127,220,194,0.34)",
            subFill: "rgba(255,255,255,0.04)",
            subStroke: "rgba(218,242,234,0.14)",
            edge: "rgba(127,220,194,0.36)"
          },
          {
            bg0: "#1c2a31",
            bg1: "#141d23",
            glow: "rgba(118,189,214,0.18)",
            nodeFill: "rgba(255,255,255,0.06)",
            nodeStroke: "rgba(118,189,214,0.38)",
            subFill: "rgba(255,255,255,0.04)",
            subStroke: "rgba(218,236,245,0.14)",
            edge: "rgba(118,189,214,0.36)"
          },
          {
            bg0: "#242230",
            bg1: "#171722",
            glow: "rgba(177,170,217,0.18)",
            nodeFill: "rgba(255,255,255,0.06)",
            nodeStroke: "rgba(177,170,217,0.38)",
            subFill: "rgba(255,255,255,0.04)",
            subStroke: "rgba(232,228,248,0.14)",
            edge: "rgba(177,170,217,0.34)"
          }
        ]
      };
    }
    return {
      weekGradStart: "#63c7ad",
      weekGradEnd: "#3b9d86",
      weekBarPassive: "rgba(69, 173, 148, 0.30)",
      weekTodayDot: "#328c77",
      weekBaseLine: "rgba(56, 112, 96, 0.11)",
      boardColor: "#5da9c4",
      noteFallbackColor: "#46a38c",
      moduleColors: ["#46a38c", "#5da9c4", "#9890c7", "#d99d73", "#77b079", "#c98ca3"],
      boardArt: [
        {
          bg0: "#eaf5f0",
          bg1: "#dfeee8",
          glow: "rgba(70,163,140,0.14)",
          nodeFill: "rgba(255,255,255,0.82)",
          nodeStroke: "rgba(59,157,134,0.28)",
          subFill: "rgba(255,255,255,0.62)",
          subStroke: "rgba(59,157,134,0.16)",
          edge: "rgba(59,157,134,0.32)"
        },
        {
          bg0: "#eaf3f8",
          bg1: "#dfecf4",
          glow: "rgba(93,169,196,0.16)",
          nodeFill: "rgba(255,255,255,0.84)",
          nodeStroke: "rgba(93,169,196,0.30)",
          subFill: "rgba(255,255,255,0.64)",
          subStroke: "rgba(93,169,196,0.16)",
          edge: "rgba(93,169,196,0.34)"
        },
        {
          bg0: "#f1eef8",
          bg1: "#e7e3f3",
          glow: "rgba(152,144,199,0.15)",
          nodeFill: "rgba(255,255,255,0.84)",
          nodeStroke: "rgba(152,144,199,0.28)",
          subFill: "rgba(255,255,255,0.64)",
          subStroke: "rgba(152,144,199,0.16)",
          edge: "rgba(152,144,199,0.32)"
        }
      ]
    };
  }

  if (id === "tech") {
    if (isDark) {
      return {
        weekGradStart: "#60a5fa",
        weekGradEnd: "#3b82f6",
        weekBarPassive: "rgba(96, 165, 250, 0.26)",
        weekTodayDot: "#60a5fa",
        weekBaseLine: "rgba(226, 232, 240, 0.09)",
        boardColor: "#5b9bff",
        noteFallbackColor: "#60a5fa",
        moduleColors: ["#60a5fa", "#38bdf8", "#818cf8", "#2dd4bf", "#94a3b8", "#a78bfa"],
        boardArt: [
          {
            bg0: "#141a26",
            bg1: "#0d111a",
            glow: "rgba(91,155,255,0.16)",
            nodeFill: "rgba(255,255,255,0.045)",
            nodeStroke: "rgba(96,165,250,0.36)",
            subFill: "rgba(255,255,255,0.03)",
            subStroke: "rgba(226,232,240,0.12)",
            edge: "rgba(96,165,250,0.36)"
          },
          {
            bg0: "#121b24",
            bg1: "#0c1118",
            glow: "rgba(56,189,248,0.15)",
            nodeFill: "rgba(255,255,255,0.045)",
            nodeStroke: "rgba(56,189,248,0.36)",
            subFill: "rgba(255,255,255,0.03)",
            subStroke: "rgba(226,232,240,0.12)",
            edge: "rgba(56,189,248,0.34)"
          },
          {
            bg0: "#171826",
            bg1: "#0e1019",
            glow: "rgba(129,140,248,0.16)",
            nodeFill: "rgba(255,255,255,0.045)",
            nodeStroke: "rgba(129,140,248,0.36)",
            subFill: "rgba(255,255,255,0.03)",
            subStroke: "rgba(226,232,240,0.12)",
            edge: "rgba(129,140,248,0.34)"
          }
        ]
      };
    }
    return {
      weekGradStart: "#4f8df9",
      weekGradEnd: "#2563eb",
      weekBarPassive: "rgba(37, 99, 235, 0.20)",
      weekTodayDot: "#2563eb",
      weekBaseLine: "rgba(15, 23, 42, 0.09)",
      boardColor: "#2563eb",
      noteFallbackColor: "#3b82f6",
      moduleColors: ["#2563eb", "#0284c7", "#4f46e5", "#0d9488", "#475569", "#7c3aed"],
      boardArt: [
        {
          bg0: "#eef3fa",
          bg1: "#e4ecf6",
          glow: "rgba(37,99,235,0.12)",
          nodeFill: "rgba(255,255,255,0.88)",
          nodeStroke: "rgba(37,99,235,0.28)",
          subFill: "rgba(255,255,255,0.70)",
          subStroke: "rgba(15,23,42,0.10)",
          edge: "rgba(37,99,235,0.28)"
        },
        {
          bg0: "#ebf4f9",
          bg1: "#e1edf5",
          glow: "rgba(2,132,199,0.12)",
          nodeFill: "rgba(255,255,255,0.88)",
          nodeStroke: "rgba(2,132,199,0.28)",
          subFill: "rgba(255,255,255,0.70)",
          subStroke: "rgba(15,23,42,0.10)",
          edge: "rgba(2,132,199,0.28)"
        },
        {
          bg0: "#eff1fa",
          bg1: "#e5e8f6",
          glow: "rgba(79,70,229,0.12)",
          nodeFill: "rgba(255,255,255,0.88)",
          nodeStroke: "rgba(79,70,229,0.26)",
          subFill: "rgba(255,255,255,0.70)",
          subStroke: "rgba(15,23,42,0.10)",
          edge: "rgba(79,70,229,0.26)"
        }
      ]
    };
  }

  return {
    weekGradStart: "#8fbf6f",
    weekGradEnd: "#6f9a5e",
    weekBarPassive: "rgba(169, 201, 138, 0.50)",
    weekTodayDot: "#6f9a5e",
    weekBaseLine: "var(--hm-line)",
    boardColor: "#8b83d6",
    noteFallbackColor: "#5d86a4",
    moduleColors: ["#7c6df2", "#3f9c6d", "#d9834a", "#3f7fd1", "#c2568a", "#8a6d3b"],
    boardArt: [
      {
        bg0: isDark ? "#1b2a24" : "#eef2ea",
        bg1: isDark ? "#0d1113" : "#e5ebe0",
        glow: isDark ? "rgba(125,227,195,0.14)" : "rgba(95,138,74,0.14)",
        nodeFill: isDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.82)",
        nodeStroke: isDark ? "rgba(159,232,112,0.42)" : "rgba(95,138,74,0.30)",
        subFill: isDark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.62)",
        subStroke: isDark ? "rgba(255,255,255,0.16)" : "rgba(63,75,70,0.15)",
        edge: isDark ? "rgba(125,227,195,0.38)" : "rgba(95,138,74,0.32)"
      },
      {
        bg0: isDark ? "#221a2e" : "#efeaf3",
        bg1: isDark ? "#0c0d12" : "#e6e0ee",
        glow: isDark ? "rgba(155,140,255,0.16)" : "rgba(155,135,188,0.16)",
        nodeFill: isDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.82)",
        nodeStroke: isDark ? "rgba(155,140,255,0.42)" : "rgba(140,118,176,0.32)",
        subFill: isDark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.62)",
        subStroke: isDark ? "rgba(255,255,255,0.15)" : "rgba(63,75,70,0.14)",
        edge: isDark ? "rgba(255,255,255,0.22)" : "rgba(140,118,176,0.30)"
      },
      {
        bg0: isDark ? "#13202c" : "#e9eff4",
        bg1: isDark ? "#0b0e11" : "#dfe8ef",
        glow: isDark ? "rgba(63,127,209,0.16)" : "rgba(93,134,164,0.15)",
        nodeFill: isDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.82)",
        nodeStroke: isDark ? "rgba(110,168,236,0.42)" : "rgba(93,134,164,0.32)",
        subFill: isDark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.62)",
        subStroke: isDark ? "rgba(255,255,255,0.15)" : "rgba(63,75,70,0.14)",
        edge: isDark ? "rgba(255,255,255,0.20)" : "rgba(93,134,164,0.30)"
      }
    ]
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
