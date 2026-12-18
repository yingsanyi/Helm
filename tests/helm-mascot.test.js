const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const {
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
} = require("../src/helm-mascot-svg.js");

const root = path.join(__dirname, "..");

// 加载 helm-mascot.js 时为 vendor/helm-board-core.js 提供最小 obsidian 桩，与 ai-tag-privacy.test.js 保持一致
function loadMascotModule() {
  const originalLoad = Module._load;
  const stub = new Proxy(
    {},
    {
      get(target, prop) {
        if (prop === "default") return stub;
        if (!target[prop]) target[prop] = class Stub {};
        return target[prop];
      }
    }
  );
  Module._load = function (request) {
    if (request === "obsidian") return stub;
    return originalLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve("../src/helm-mascot.js")];
    return require("../src/helm-mascot.js");
  } finally {
    Module._load = originalLoad;
  }
}

const mascotMod = loadMascotModule();

test("mascot SVG registry defines 6 states, 3 sizes, and theme-adaptive palettes", () => {
  assert.equal(DEFAULT_MASCOT_NAME, "舵豆");
  assert.equal(DEFAULT_MASCOT_SIZE, "md");
  assert.deepEqual(
    MASCOT_STATES.map((s) => s.id),
    ["idle", "thinking", "writing", "spark", "guard", "sleep"]
  );
  assert.deepEqual(
    MASCOT_SIZES.map((s) => s.id),
    ["sm", "md", "lg"]
  );

  assert.equal(normalizeMascotState("SPARK"), "spark");
  assert.equal(normalizeMascotState("unknown"), "idle");
  assert.equal(normalizeMascotSize("LG"), "lg");
  assert.equal(normalizeMascotSize("invalid"), "md");
  assert.equal(getMascotStateMeta("guard").label, "拾光守护");
  assert.equal(getMascotSizeMeta("sm").px, 58);

  const themes = ["warm", "gallery", "retro", "green"];
  const palettes = themes.map(getMascotPalette);
  assert.deepEqual(palettes.map((p) => p.themeId), themes);
  assert.equal(new Set(palettes.map((p) => p.scarfMain)).size, themes.length);
});

test("renderMascotSvg renders all 6 states with distinct signature elements and unique gradient IDs", () => {
  const seenIds = new Set();
  for (const state of MASCOT_STATES) {
    const svg = renderMascotSvg(state.id, { theme: "warm" });
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 160 160"/);
    assert.match(svg, new RegExp(`data-mascot-state="${state.id}"`));
    assert.match(svg, /<\/svg>$/);

    const idMatch = svg.match(/id="(hm\d+)-body"/);
    assert.ok(idMatch, "expected unique gradient id for " + state.id);
    assert.equal(seenIds.has(idMatch[1]), false);
    seenIds.add(idMatch[1]);
  }

  assert.match(renderMascotSvg("idle", { theme: "warm" }), /hm-prop-helm/);
  assert.match(renderMascotSvg("thinking", { theme: "gallery" }), /hm-holo-wheel/);
  assert.match(renderMascotSvg("writing", { theme: "warm" }), /hm-pencil/);
  assert.match(renderMascotSvg("spark", { theme: "warm" }), /hm-spark-bud/);
  assert.match(renderMascotSvg("guard", { theme: "warm" }), /hm-padlock/);
  assert.match(renderMascotSvg("guard", { theme: "warm" }), /hm-lantern/);
  assert.match(renderMascotSvg("sleep", { theme: "warm" }), /hm-zzz/);

  const avatar = renderMascotAvatarSvg({ theme: "gallery", state: "spark" });
  assert.match(avatar, /^<svg\b[^>]*viewBox="0 0 64 64"/);
  assert.match(avatar, /data-mascot-theme="gallery"/);
});

test("normalizeMascotSettings and clampDockPosition sanitize user inputs safely", () => {
  const defaults = mascotMod.normalizeMascotSettings(null);
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.name, "舵豆");
  assert.equal(defaults.size, "md");
  assert.equal(defaults.autoMood, true);
  assert.equal(defaults.minimized, false);
  assert.equal(defaults.position, null);

  const custom = mascotMod.normalizeMascotSettings({
    enabled: false,
    name: "   我的超长土豆领航员助手名称超出二十个字会被截断   ",
    size: "lg",
    autoMood: false,
    minimized: true,
    position: { right: 120.6, bottom: 88.2 }
  });
  assert.equal(custom.enabled, false);
  assert.equal(custom.name.length, 20);
  assert.equal(custom.size, "lg");
  assert.equal(custom.autoMood, false);
  assert.equal(custom.minimized, true);
  assert.deepEqual(custom.position, { right: 121, bottom: 88 });

  const clamped = mascotMod.clampDockPosition({ right: 5000, bottom: -20 }, 1000, 600, 74);
  assert.equal(clamped.right, 1000 - 74 - 14);
  assert.equal(clamped.bottom, 34);
});

test("collectSafeActiveNoteContext fails closed for encrypted, private, excluded, and unindexed notes", async () => {
  const makeApp = (activeFile, cacheMap, contentMap) => ({
    workspace: { getActiveFile: () => activeFile },
    metadataCache: { getFileCache: (f) => (f ? cacheMap[f.path] : null) },
    vault: { cachedRead: async (f) => contentMap[f.path] || "" }
  });

  // 1) 无活动文件
  const none = await mascotMod.collectSafeActiveNoteContext(makeApp(null, {}, {}), []);
  assert.equal(none.status, "none");

  // 2) Helm 加密容器 / 加密笔记
  const encFile = { path: "秘密.helm-enc", basename: "秘密", extension: "helm-enc" };
  const encRes = await mascotMod.collectSafeActiveNoteContext(makeApp(encFile, {}, {}), []);
  assert.equal(encRes.status, "blocked");

  const wsFile = { path: "helm-abc.helm-workspace", basename: "helm-abc", extension: "helm-workspace" };
  const wsRes = await mascotMod.collectSafeActiveNoteContext(makeApp(wsFile, {}, {}), []);
  assert.equal(wsRes.status, "blocked");

  // 3) 元数据尚未就绪（fail closed）
  const unindexed = { path: "Notes/draft.md", basename: "draft", extension: "md" };
  const unindexedRes = await mascotMod.collectSafeActiveNoteContext(makeApp(unindexed, {}, { "Notes/draft.md": "secret" }), []);
  assert.equal(unindexedRes.status, "blocked");

  // 4) helm_private: true / helm_ai: false / 排除目录（含拾光目录）
  const privFile = { path: "Notes/p.md", basename: "p", extension: "md" };
  const privRes = await mascotMod.collectSafeActiveNoteContext(
    makeApp(privFile, { "Notes/p.md": { frontmatter: { helm_private: true } } }, { "Notes/p.md": "top secret" }),
    []
  );
  assert.equal(privRes.status, "blocked");

  const noAiFile = { path: "Notes/noai.md", basename: "noai", extension: "md" };
  const noAiRes = await mascotMod.collectSafeActiveNoteContext(
    makeApp(noAiFile, { "Notes/noai.md": { frontmatter: { helm_ai: false } } }, { "Notes/noai.md": "private" }),
    []
  );
  assert.equal(noAiRes.status, "blocked");

  const journalFile = { path: "拾光/2026-12-17.md", basename: "2026-12-17", extension: "md" };
  const journalRes = await mascotMod.collectSafeActiveNoteContext(
    makeApp(journalFile, { "拾光/2026-12-17.md": { frontmatter: {} } }, { "拾光/2026-12-17.md": "my diary" }),
    ["拾光"]
  );
  assert.equal(journalRes.status, "blocked");

  // 5) 正常笔记：剔除 frontmatter 与 helm-encrypted 局部加密块
  const normalFile = { path: "Notes/study.md", basename: "study", extension: "md" };
  const normalBody = [
    "---",
    "tags: [reading]",
    "---",
    "公开内容第一段。",
    "```helm-encrypted",
    "HELM-ENCRYPTED/1 {\"ct\":\"secret\"}",
    "```",
    "公开内容第二段。"
  ].join("\n");
  const okRes = await mascotMod.collectSafeActiveNoteContext(
    makeApp(normalFile, { "Notes/study.md": { frontmatter: { tags: ["reading"] } } }, { "Notes/study.md": normalBody }),
    ["拾光"]
  );
  assert.equal(okRes.status, "ready");
  assert.equal(okRes.hadEncryptedBlocks, true);
  assert.doesNotMatch(okRes.text, /tags:\s*\[reading\]/);
  assert.doesNotMatch(okRes.text, /HELM-ENCRYPTED/);
  assert.match(okRes.text, /公开内容第一段/);
  assert.match(okRes.text, /公开内容第二段/);
});

test("extractTodoItemsFromReply and buildMascotSystemPrompt format AI helper outputs cleanly", () => {
  const todos = mascotMod.extractTodoItemsFromReply([
    "以下是提炼出的待办：",
    "- [ ] 整理 Helm 主题配色",
    "* [ ] 补写舵豆单元测试",
    "- [ ] 整理 Helm 主题配色",
    "- [x] 已完成任务不重复加入"
  ].join("\n"));
  assert.deepEqual(todos, ["整理 Helm 主题配色", "补写舵豆单元测试"]);

  const prompt = mascotMod.buildMascotSystemPrompt("舵豆", {
    status: "ready",
    path: "Notes/plan.md",
    text: "今天要完善插件桌宠。",
    truncated: false
  });
  assert.match(prompt, /舵豆/);
  assert.match(prompt, /Notes\/plan\.md/);
  assert.match(prompt, /今天要完善插件桌宠/);
});

test("a refused todo write never redirects the content to quick cards", async () => {
  let fallback = false;
  const notices = [];
  await mascotMod.HelmMascotController.prototype.appendTodos.call({
    plugin: { appendMascotTodos: async () => 0 },
    appendToQuickCards: () => { fallback = true; },
    Notice: class { constructor(message) { notices.push(message); } }
  }, ["pending"]);
  assert.equal(fallback, false);
  assert.match(notices[0], /未能保存/);
});

test("clampPanelSize and local conversation history store manage multi-turn local persistence", () => {
  const def = mascotMod.clampPanelSize(null, 1280, 720);
  assert.equal(def.width, mascotMod.DEFAULT_PANEL_SIZE.width);
  assert.equal(def.height, mascotMod.DEFAULT_PANEL_SIZE.height);

  const tiny = mascotMod.clampPanelSize({ width: 120, height: 100 }, 1280, 720);
  assert.equal(tiny.width, mascotMod.MIN_PANEL_WIDTH);
  assert.equal(tiny.height, mascotMod.MIN_PANEL_HEIGHT);

  const huge = mascotMod.clampPanelSize({ width: 3000, height: 2000 }, 900, 620);
  assert.equal(huge.width, 820);
  assert.equal(huge.height, 620 - 56);

  const settings = mascotMod.normalizeMascotSettings({ panelSize: { width: 480.4, height: 610.8 } });
  assert.deepEqual(settings.panelSize, { width: 480, height: 611 });

  const title = mascotMod.deriveConversationTitle([
    { role: "user", content: "## 帮我分析一下 **OJ 隔离沙箱** 的防泄露机制" }
  ]);
  assert.equal(title, "帮我分析一下 OJ 隔离沙箱 的防泄露机制");

  let store = mascotMod.normalizeHistoryStore(null);
  assert.equal(store.conversations.length, 0);

  store = mascotMod.upsertConversation(store, {
    id: "c1",
    createdAt: 1000,
    updatedAt: 2000,
    notePath: "专利/交底书.md",
    messages: [
      { role: "user", content: "总结这份交底书的三个核心风险", at: 1000 },
      { role: "assistant", content: "# 三个风险\n- 延迟代价", at: 2000 }
    ]
  });
  store = mascotMod.upsertConversation(store, {
    id: "c2",
    createdAt: 3000,
    updatedAt: 4000,
    messages: [{ role: "user", content: "提炼今日待办", at: 3000 }]
  });
  assert.equal(store.conversations.length, 2);
  assert.equal(store.activeId, "c2");
  assert.equal(store.conversations[0].id, "c2");
  assert.equal(store.conversations[1].title, "总结这份交底书的三个核心风险");

  store = mascotMod.deleteConversation(store, "c2");
  assert.equal(store.conversations.length, 1);
  assert.equal(store.activeId, "c1");
  assert.equal(mascotMod.formatHistoryTime(10000, 20000), "刚刚");
});

test("renderMarkdownFallback parses headings, lists, math, code blocks, quotes, and tables cleanly", () => {
  // 最小纯内存 DOM 桩，验证 Markdown 节点结构
  const makeNode = (tag) => {
    const node = {
      tagName: String(tag || "").toUpperCase(),
      className: "",
      children: [],
      textContent: "",
      appendChild(child) { this.children.push(child); return child; }
    };
    return node;
  };
  const doc = {
    createElement: (tag) => makeNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) })
  };
  const rootEl = makeNode("div");
  rootEl.ownerDocument = doc;

  mascotMod.renderMarkdownFallback(rootEl, [
    "# 三个可延伸的追问",
    "",
    "## 1. 零泄露屏障的延迟代价",
    "",
    "- 累加进内存缓冲区 $B$，结束后再输出",
    "- [ ] 检查 **尾窗滞留** 策略",
    "",
    "> 这是引用说明",
    "",
    "```js",
    "const x = 1;",
    "```",
    "",
    "| 方案 | 延迟 |",
    "| --- | --- |",
    "| 全缓冲 | 高 |"
  ].join("\n"));

  const tags = rootEl.children.map((n) => n.tagName);
  assert.deepEqual(tags, ["H1", "H2", "UL", "BLOCKQUOTE", "PRE", "DIV"]);
  assert.equal(rootEl.children[0].children[0].textContent, "三个可延伸的追问");
  assert.equal(rootEl.children[1].children[0].textContent, "1. 零泄露屏障的延迟代价");
  const firstLi = rootEl.children[2].children[0];
  assert.ok(firstLi.children.some((c) => c.className === "helm-mascot-math" && c.textContent === "B"));
  assert.equal(rootEl.children[5].className, "helm-mascot-table-wrap");
});

test("the shared workspace shell cannot hide an enabled mascot or its chat avatar", () => {
  const home = fs.readFileSync(path.join(root, "build/helm-home.css"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.doesNotMatch(home, /\.helm-mascot-(?:dock|panel-avatar)\b/);
  assert.doesNotMatch(css, /\.helm-desk-host[^{}]*\.helm-mascot-(?:dock|panel-avatar)\b/);
  assert.match(css, /\.helm-mascot-root\.is-panel-only \.helm-mascot-dock,[^{]*\.helm-mascot-panel-avatar\s*\{\s*display:\s*none/);
});

test("opening desk chat honors mascot settings and restoring the pet keeps an open chat intact", () => {
  const mascot = { enabled: true, minimized: false, size: "md", position: { right: 14, bottom: 34 } };
  const controller = new mascotMod.HelmMascotController({ settings: { mascot } });
  const modes = [];
  controller.mount = (panelOnly) => modes.push(panelOnly);
  controller.setPanelOpen = (open) => { controller.panelOpen = open; };
  controller.openDeskChat();
  mascot.enabled = false;
  controller.openDeskChat();
  assert.deepEqual(modes, [false, true]);
  const classes = new Set(["is-panel-only"]);
  const panel = { dataset: {}, classList: { remove: (name) => classes.delete(name) } };
  controller.rootEl = panel;
  controller.inputEl = { value: "保留这段未发送的文字" };
  controller.applyPosition = controller.renderCharacter = controller.positionPanel = () => {};
  mascot.enabled = true;
  controller.syncSettings();
  assert.equal(controller.rootEl, panel);
  assert.equal(controller.panelOpen, true);
  assert.equal(controller.inputEl.value, "保留这段未发送的文字");
  assert.equal(classes.has("is-panel-only"), false);
  assert.deepEqual(controller.getConfig().position, { right: 14, bottom: 34 });
  assert.equal(controller.rootEl.dataset.mascotSize, "md");
});

test("built styles.css and dist/main.js include mascot styles and commands", () => {
  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const mainBundle = fs.readFileSync(path.join(root, "dist/main.js"), "utf8");

  assert.match(styles, /\.helm-mascot-dock\b/);
  assert.match(styles, /\.helm-mascot-panel\b/);
  assert.match(styles, /\.helm-mascot-bubble\s*\{[^}]*width:\s*max-content/);
  assert.match(styles, /\.helm-mascot-hovertools::after\b/);
  assert.match(styles, /\.helm-mascot-dock\.is-tools-open\b/);
  assert.match(styles, /\.helm-mascot-moodbar\s*\{[^}]*grid-template-columns:\s*repeat\(6/);
  assert.match(styles, /\.helm-mascot-resize\.is-nw\b/);
  assert.match(styles, /\.helm-mascot-md\b/);
  assert.match(styles, /\.helm-mascot-history\b/);
  assert.match(styles, /@keyframes helmMascotFloat/);
  assert.match(mainBundle, /toggle-helm-mascot/);
  assert.match(mainBundle, /open-helm-mascot-chat/);
  assert.match(mainBundle, /pet-helm-mascot/);
  assert.match(mainBundle, /mascot-history\.json/);
});
