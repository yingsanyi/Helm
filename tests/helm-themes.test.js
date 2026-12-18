const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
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
} = require("../src/helm-themes.js");

const root = path.join(__dirname, "..");

test("plugin, package and bundled modules credit 土豆王", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const distManifest = JSON.parse(fs.readFileSync(path.join(root, "dist/manifest.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const mainSrc = fs.readFileSync(path.join(root, "src/main.js"), "utf8");

  assert.equal(pkg.author, "土豆王");
  assert.equal(manifest.author, pkg.author);
  assert.equal(distManifest.author, pkg.author);
  const bundledAuthors = [...mainSrc.matchAll(/^\s*author:\s*"([^"]+)"/gm)].map((match) => match[1]);
  assert.deepEqual(bundledAuthors, [pkg.author, pkg.author]);
});

test("all theme entry points use desk names, IDs and the same cycling order", () => {
  const { THEMES, DeskStore } = require("../src/helm-desk-model.js");
  assert.deepEqual(THEMES, ["暖棉白", "画廊白", "复古斑驳", "清晰绿"]);
  assert.deepEqual(HELM_THEMES.map((item) => item.id), ["warm", "gallery", "retro", "green"]);
  assert.equal(DEFAULT_THEME, "warm");
  for (const [i, theme] of HELM_THEMES.entries()) {
    assert.equal(getHelmTheme(THEMES[i]), theme);
    assert.equal(normalizeHelmTheme(theme.id.toUpperCase()), theme.id);
    assert.equal(nextHelmTheme(theme.name), HELM_THEMES[(i + 1) % THEMES.length].id);
  }
  for (const [old, name] of [["fresh", "清晰绿"], ["tech", "画廊白"], ["default", "暖棉白"]]) {
    assert.equal(new DeskStore({ hostData: { theme: old } }).state.theme, name);
  }
  assert.equal(normalizeHelmTheme("unknown-theme"), DEFAULT_THEME);
  assert.equal(normalizeHelmTheme(""), DEFAULT_THEME);
});

test("desk theme wins at startup and is published only after both settings have been saved", async () => {
  const { DeskStore } = require("../src/helm-desk-model.js");
  const plugin = {
    hostData: { theme: "fresh", sunDesk: { version: 1, theme: "复古斑驳" } },
    async readHostData() { return this.hostData; },
    async writeHostData() { this.disk = structuredClone(this.hostData); }
  };
  const store = new DeskStore(plugin);
  assert.equal(store.state.theme, "复古斑驳");
  const seen = [];
  store.subscribe(() => seen.push([store.state.theme, plugin.disk.theme, plugin.disk.sunDesk.theme]));
  await store.change((s) => { s.theme = "gallery"; });
  await store.change((s) => { s.theme = "清晰绿"; });
  const stable = structuredClone(plugin.hostData);
  plugin.writeHostData = async () => { throw Error("no write"); };
  await assert.rejects(store.change((s) => { s.theme = "warm"; }), /no write/);
  assert.deepEqual(seen, [["画廊白", "gallery", "画廊白"], ["清晰绿", "green", "清晰绿"]]);
  assert.deepEqual(plugin.hostData, stable);
  assert.equal(store.state.theme, "清晰绿");
  assert.equal(new DeskStore(plugin).state.theme, "清晰绿");
});

test("theme visuals supply live light and dark colors for SVG charts and boards", () => {
  for (const { id } of HELM_THEMES) {
    for (const isDark of [false, true]) {
      const visuals = getThemeVisuals(id, isDark);
      assert.ok(visuals.weekGradStart);
      assert.match(visuals.weekGradEnd, /var\(--helm-accent/);
      assert.ok(visuals.weekTodayDot);
      assert.equal(visuals.moduleColors.length, 6);
      assert.equal(visuals.boardArt.length, 3);
      assert.match(visuals.boardArt[0].bg0, /var\(--helm-paper/);
    }
  }
  assert.notEqual(getThemeVisuals("green", false).weekGradEnd, getThemeVisuals("green", true).weekGradEnd);
});

test("built styles scope four paper palettes to Helm and remove highlighted bars", () => {
  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  for (const theme of HELM_THEMES) {
    for (const dark of [false, true]) {
      const selector = 'body' + (dark ? '.theme-dark' : '') + '[data-helm-theme="' + theme.id + '"] {';
      const offset = styles.indexOf(selector);
      assert.notEqual(offset, -1, selector);
      const palette = styles.slice(offset, styles.indexOf("}", offset));
      const colors = dark ? theme.dark : theme.swatches;
      ["bg", "paper", "accent", "gold"].forEach((key, index) => {
        assert.ok(palette.includes("--helm-" + key + ": " + colors[index]), selector + " " + key);
      });
    }
  }
  assert.doesNotMatch(styles, /\[data-helm-theme="(?:fresh|tech|default)"\]/);
  assert.match(styles, /\.helm-view \.cl-hm-file::before\s*\{\s*display:\s*none;\s*\}/);
  assert.match(styles, /\.helm-view \.cl-hm-modbar\s*\{\s*display:\s*none;\s*\}/);
  assert.match(styles, /\.helm-view \.cl-hm-todoitem::before\s*\{\s*display:\s*none;\s*\}/);
  assert.match(styles, /\.helm-view \.cl-mdv-hair\s*\{\s*display:\s*none;\s*\}/);
  assert.doesNotMatch(styles, /box-shadow:\s*inset 2px 0 0 var\(--interactive-accent\)/);
  assert.doesNotMatch(styles, /border-left:\s*2px solid var\(--interactive-accent\)/);
});

test("markdown style registry supports both, reading, and off modes and compiles into styles.css", () => {
  assert.equal(DEFAULT_MARKDOWN_STYLE, "both");
  assert.deepEqual(HELM_MARKDOWN_STYLES.map((m) => m.id), ["both", "reading", "off"]);
  assert.equal(normalizeMarkdownStyle("both"), "both");
  assert.equal(normalizeMarkdownStyle("READING"), "reading");
  assert.equal(normalizeMarkdownStyle("off"), "off");
  assert.equal(normalizeMarkdownStyle("invalid"), "both");
  assert.equal(getMarkdownStyle("reading").name, "仅阅读视图");
  assert.equal(nextMarkdownStyle("both"), "reading");
  assert.equal(nextMarkdownStyle("reading"), "off");
  assert.equal(nextMarkdownStyle("off"), "both");

  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.match(styles, /\[data-helm-md-style="both"\]/);
  assert.match(styles, /\[data-helm-md-style="reading"\]/);
  assert.match(styles, /--h2-color:\s*var\(--hmd-h2\)/);
  assert.match(styles, /--blockquote-border-thickness:\s*0px/);
  assert.match(styles, /--table-column-first-border-width:\s*0px/);
  assert.match(styles, /border-top:\s*1\.5px solid var\(--hmd-rule-strong\)/);
  assert.match(styles, /\.helm-md-toolbar/);
  assert.match(styles, /\.helm-md-toc/);
  assert.match(styles, /\.helm-md-toc-list\s*\{[\s\S]*display:\s*block;[\s\S]*overflow-y:\s*auto;/);
  assert.match(styles, /\.markdown-preview-sizer,/);
  assert.match(styles, /\.markdown-source-view\.mod-cm6 \.cm-sizer,/);
  assert.match(styles, /\.markdown-preview-view blockquote/);
  assert.match(styles, /\.markdown-source-view\.mod-cm6 \.HyperMD-quote/);
  assert.match(styles, /\.markdown-source-view\.mod-cm6 \.cm-blockquote-border/);
  assert.match(styles, /\.markdown-source-view\.mod-cm6 \.cm-header-2/);
  assert.match(styles, /\.markdown-source-view\.mod-cm6 \.HyperMD-codeblock/);
});
