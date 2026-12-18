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

test("plugin manifest and package metadata attribute author to yingsanyi", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const distManifest = JSON.parse(fs.readFileSync(path.join(root, "dist/manifest.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const mainSrc = fs.readFileSync(path.join(root, "src/main.js"), "utf8");

  assert.equal(manifest.author, "yingsanyi");
  assert.equal(distManifest.author, "yingsanyi");
  assert.equal(pkg.author, "yingsanyi");
  assert.doesNotMatch(mainSrc, /author:\s*"Lak"/);
});

test("theme registry defines fresh and minimalist tech themes with normalization", () => {
  const ids = HELM_THEMES.map((item) => item.id);
  assert.deepEqual(ids, ["fresh", "tech", "default"]);
  assert.equal(DEFAULT_THEME, "fresh");
  assert.equal(normalizeHelmTheme("fresh"), "fresh");
  assert.equal(normalizeHelmTheme("TECH"), "tech");
  assert.equal(normalizeHelmTheme("default"), "default");
  assert.equal(normalizeHelmTheme("unknown-theme"), DEFAULT_THEME);
  assert.equal(normalizeHelmTheme(""), DEFAULT_THEME);

  assert.equal(getHelmTheme("fresh").name, "小清新");
  assert.equal(getHelmTheme("tech").name, "高级简约科技风");
  assert.equal(nextHelmTheme("fresh"), "tech");
  assert.equal(nextHelmTheme("tech"), "default");
  assert.equal(nextHelmTheme("default"), "fresh");
});

test("theme visuals supply distinct light and dark palettes for SVG charts and boards", () => {
  for (const id of ["fresh", "tech", "default"]) {
    for (const isDark of [false, true]) {
      const visuals = getThemeVisuals(id, isDark);
      assert.ok(visuals.weekGradStart);
      assert.ok(visuals.weekGradEnd);
      assert.ok(visuals.weekTodayDot);
      assert.equal(visuals.moduleColors.length, 6);
      assert.equal(visuals.boardArt.length, 3);
    }
  }
  const freshLight = getThemeVisuals("fresh", false);
  const techDark = getThemeVisuals("tech", true);
  assert.notEqual(freshLight.weekGradEnd, techDark.weekGradEnd);
  assert.notEqual(freshLight.boardArt[0].bg0, techDark.boardArt[0].bg0);
});

test("built styles include fresh/tech themes and remove highlighted horizontal and vertical bars", () => {
  const styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");

  assert.match(styles, /\[data-helm-theme="fresh"\]/);
  assert.match(styles, /\[data-helm-theme="tech"\]/);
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
