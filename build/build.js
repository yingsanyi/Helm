const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// 1) 把宿主 + 内置的 Helm（速记卡片 + 画布集）打成单文件 main.js
fs.mkdirSync(dist, { recursive: true });
try {
  esbuild.buildSync({
    entryPoints: ["src/main.js"],
    banner: {
      js: "/*! Helm is based on Noval by R529 (https://github.com/R529/Noval).\n\n" + read("LICENSE").trim() + "\n*/"
    },
    bundle: true,
    alias: {
      immediate: path.join(root, "src/shims/immediate.js"),
      setimmediate: path.join(root, "src/shims/setimmediate.js"),
      jszip: path.join(root, "src/shims/jszip.js"),
      fflate: path.join(root, "node_modules/fflate/lib/browser.cjs")
    },
    loader: { ".css": "text", ".png": "dataurl", ".webp": "dataurl" },
    platform: "browser",
    format: "cjs",
    target: "es2020",
    external: [
      "obsidian",
      "electron",
      "@codemirror/view",
      "@codemirror/state",
      "@codemirror/commands",
      "fs",
      "path",
      "os",
      "crypto",
      "child_process",
      "https",
      "buffer"
    ],
    outfile: "dist/main.js",
    logLevel: "warning",
    absWorkingDir: root
  });
} catch (error) {
  console.error("esbuild 失败", error.message || error);
  process.exit(1);
}

// 2) 三段样式拼接：宿主 → 速记卡片 → 画布集
const parts = ["build/helm-host.css", "build/helm-notes.css", "build/helm-ai-tag.css", "build/helm-board.css", "build/helm-secure-workspace.css", "build/helm-secure-folder.css", "build/helm-embedded-markdown.css", "build/helm-timeline.css", "build/helm-themes.css", "build/helm-home.css", "build/helm-markdown.css", "build/helm-document-preview.css", "build/helm-mascot.css", "build/helm-investment.css", "build/helm-shelf.css", "build/helm-paper-tools.css", "build/helm-social.css", "build/helm-social-metrics.css", "build/helm-social-trends.css"].map(
  (p) => "/* ==================== " + path.basename(p) + " ==================== */\n" + read(p)
);
fs.writeFileSync(path.join(dist, "styles.css"), parts.join("\n\n"), "utf8");

// 3) 插件清单
const manifest = {
  id: "helm",
  name: "Helm",
  version: "0.1.9",
  minAppVersion: "1.13.0",
  description: "Organize local notes, daily focus, research pipelines, semantic canvases, social workflows, and AES-256-GCM encrypted workspaces in a sunlit desk.",
  author: "土豆王",
  isDesktopOnly: false
};
fs.writeFileSync(path.join(dist, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

// Helm starts its own version history independently from the source plugin.
let versions = {};
try {
  versions = JSON.parse(read("versions.json"));
} catch (error) {
  versions = {};
}
if (!versions || typeof versions !== "object" || Array.isArray(versions)) versions = {};
versions[manifest.version] = manifest.minAppVersion;
const sortKey = (v) => String(v).split(".").map((n) => parseInt(n, 10) || 0);
const ordered = {};
Object.keys(versions)
  .sort((a, b) => {
    const x = sortKey(a);
    const y = sortKey(b);
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  })
  .forEach((k) => {
    ordered[k] = versions[k];
  });
fs.writeFileSync(path.join(dist, "versions.json"), JSON.stringify(ordered, null, 2) + "\n", "utf8");

// 4) 构建指纹：记录这批产物是由哪份源码、哪个 esbuild 构建出来的。
//    只写进 dist/build-info.json，不进入发布资产，也不影响 main.js 的字节。
const crypto = require("crypto");
const hashFiles = (list) => {
  const h = crypto.createHash("sha256");
  for (const rel of list) h.update(rel + "\0").update(fs.readFileSync(path.join(root, rel))).update("\0");
  return h.digest("hex");
};
const sources = [
  "LICENSE",
  "src/main.js",
  "src/dom-utils.js",
  "src/shims/immediate.js",
  "src/shims/setimmediate.js",
  "src/shims/jszip.js",
  "src/helm-desk-art.js",
  "src/helm-desk-activity.js",
  "src/helm-activity-card.js",
  "build/helm-activity-card.css",
  "src/helm-calendar-card.js",
  "build/helm-calendar-card.css",
  "src/helm-module-counts.js",
  "src/helm-module-landscape.js",
  "build/helm-module-counts.css",
  "src/helm-social-accounts.js",
  "src/helm-social-ai.js",
  "src/helm-social-browser.js",
  "src/helm-social-icons.js",
  "src/helm-social-import.js",
  "src/helm-social-inbox.js",
  "src/helm-social-vault-reports.js",
  "src/helm-social-report-settings.js",
  "src/helm-social-official.js",
  "src/helm-social-official-ui.js",
  "src/helm-social-sync-data.js",
  "src/helm-social-sync.js",
  "src/helm-social-sync-ui.js",
  "src/helm-social-trends.js",
  "src/helm-social-login.js",
  "src/helm-social-metrics.js",
  "src/helm-social-model.js",
  "src/helm-social-publish.js",
  "src/helm-social-sources.js",
  "src/helm-social-studio.js",
  "src/helm-social-view.js",
  "src/helm-social-webview.js",
  "src/helm-social-delete.js",
  "src/helm-social-visible.js",
  "src/helm-social-page-data.js",
  "src/helm-social-page.js",
  "src/helm-social-workflow.js",
  "src/helm-social.js",
  "build/helm-social-metrics.css",
  "build/helm-social-trends.css",
  "build/helm-social.css",
  "src/helm-trends.js",
  "src/helm-low-altitude.js",
  "src/helm-low-policy.js",
  "src/helm-low-tech.js",
  "src/helm-low-brief.js",
  "src/helm-low-ui.js",
  "build/album/low-altitude.webp",
  "src/helm-trend-brief.js",
  "src/helm-trend-digest.js",
  "src/helm-trend-sources.js",
  "src/helm-trend-archive.js",
  "src/helm-trend-ui.js",
  "src/helm-desk-dialogs.js",
  "src/helm-layout-editor.js",
  "src/helm-desk-model.js",
  "src/helm-desk-projects.js",
  "src/helm-desk-schedule.js",
  "src/helm-desk-ui.js",
  "src/helm-folder-bindings.js",
  "src/helm-folder-picker.js",
  "src/helm-trend-flow.js",
  "src/helm-vault-tree.js",
  "src/helm-desk-wind.js",
  "src/helm-desk.js",
  "src/helm-investment-data.js",
  "src/helm-investment-journal.js",
  "build/album/sunroom.webp",
  "build/album/prints.webp",
  "src/helm-photo-art.js",
  "src/helm-photo-display.js",
  "src/helm-photo-library.js",
  "src/helm-photo-style.js",
  "src/helm-photo-wall.js",
  "src/helm-tasks.js",
  "build/helm-desk.css",
  "build/helm-investment.css",
  "src/helm-themes.js",
  "src/helm-mascot-svg.js",
  "src/helm-mascot.js",
  "src/helm-markdown-tools.js",
  "src/helm-markdown-syntax.js",
  "src/helm-journal-data.js",
  "src/helm-journal-editor.js",
  "src/helm-embedded-markdown.js",
  "src/helm-timeline.js",
  "src/helm-notes.js",
  "src/helm-gallery.js",
  "src/helm-ai-tag.js",
  "src/llm-models.js",
  "src/local-crypto.js",
  "src/privacy-boundary.js",
  "src/secure-blocks.js",
  "src/context-pack.js",
  "src/secure-file-guards.js",
  "src/secure-folder.js",
  "src/secure-workspace.js",
  "src/secure-workspace-view.js",
  "src/id-utils.js",
  "src/markdown-preview.js",
  "src/document-preview.js",
  "src/secure-folder-view.js",
  "src/secure-folder-module-view.js",
  "vendor/helm-notes-core.js",
  "vendor/helm-board-core.js",
  "build/helm-host.css",
  "build/helm-notes.css",
  "build/helm-ai-tag.css",
  "build/helm-board.css",
  "build/helm-secure-workspace.css",
  "build/helm-secure-folder.css",
  "build/helm-embedded-markdown.css",
  "build/helm-timeline.css",
  "build/helm-themes.css",
  "build/helm-home.css",
  "build/helm-markdown.css",
  "build/helm-document-preview.css",
  "build/helm-mascot.css",
  "build/helm-shelf.css",
  "build/helm-paper-tools.css"
];
const esbuildVersion = esbuild.version || "unknown";
const products = {};
for (const name of ["main.js", "styles.css", "manifest.json"]) {
  products[name] = crypto.createHash("sha256").update(fs.readFileSync(path.join(dist, name))).digest("hex");
}
fs.writeFileSync(
  path.join(dist, "build-info.json"),
  JSON.stringify({ version: manifest.version, sources: hashFiles(sources), esbuild: esbuildVersion, products }, null, 2) + "\n",
  "utf8"
);

// 5) 根目录三资产跟 dist 对齐：以前靠手工 cp，漏过一次导致仓库根是旧产物。
const assets = ["main.js", "styles.css", "manifest.json", "versions.json"];
for (const name of assets) {
  const from = path.join(dist, name);
  const to = path.join(root, name);
  const buf = fs.readFileSync(from);
  let same = false;
  try {
    same = fs.readFileSync(to).equals(buf);
  } catch (error) {
    same = false;
  }
  if (!same) fs.writeFileSync(to, buf);
  console.log(name, buf.length, same ? "(root already in sync)" : "(copied to root)");
}
console.log("build-info.json written; esbuild", esbuildVersion);
