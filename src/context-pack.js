const { isAiExcludedPath, stripEncryptedBlocks, stripFrontmatter } = require("./privacy-boundary.js");

const MAX_FILES = 100;
const MAX_NOTE_CHARS = 20000;
const MAX_TOTAL_CHARS = 100000;

function isSafeMarkdownFile(app, file, excludedFolders = []) {
  if (!file || String(file.extension || "").toLowerCase() !== "md") return false;
  const cache = app && app.metadataCache && app.metadataCache.getFileCache(file);
  if (!cache) return false;
  return !isAiExcludedPath(file.path, cache.frontmatter || null, excludedFolders);
}

function linkedMarkdownFiles(app, file) {
  if (!file || !app || !app.metadataCache) return [];
  const paths = new Set([file.path]);
  const resolved = app.metadataCache.resolvedLinks || {};
  for (const [sourcePath, destinations] of Object.entries(resolved)) {
    if (sourcePath === file.path) {
      for (const targetPath of Object.keys(destinations || {})) {
        const target = app.vault.getAbstractFileByPath(targetPath);
        if (target && String(target.extension || "").toLowerCase() === "md") paths.add(target.path);
      }
    }
    if (destinations && Object.prototype.hasOwnProperty.call(destinations, file.path)) {
      const source = app.vault.getAbstractFileByPath(sourcePath);
      if (source && String(source.extension || "").toLowerCase() === "md") paths.add(source.path);
    }
  }
  const current = app.vault.getAbstractFileByPath(file.path);
  const related = Array.from(paths).filter((path) => path !== file.path)
    .map((path) => app.vault.getAbstractFileByPath(path))
    .filter(Boolean)
    .sort((a, b) => a.path.localeCompare(b.path));
  return [current, ...related].filter(Boolean);
}

function markdownFilesInFolder(app, folderPath) {
  const root = String(folderPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!app || !app.vault || typeof app.vault.getMarkdownFiles !== "function") return [];
  const prefix = root ? root + "/" : "";
  return app.vault.getMarkdownFiles()
    .filter((file) => !prefix || file.path.startsWith(prefix))
    .sort((a, b) => a.path.localeCompare(b.path));
}

async function buildContextPack(app, files, excludedFolders = []) {
  const candidates = Array.from(new Map((files || []).filter(Boolean).map((file) => [file.path, file])).values());
  const limited = candidates.slice(0, MAX_FILES);
  const sections = [];
  let skipped = candidates.length - limited.length;
  let totalChars = 0;
  for (const file of limited) {
    if (!isSafeMarkdownFile(app, file, excludedFolders)) {
      skipped += 1;
      continue;
    }
    let body;
    try {
      body = await app.vault.cachedRead(file);
    } catch (error) {
      skipped += 1;
      continue;
    }
    const text = stripEncryptedBlocks(stripFrontmatter(body)).trim().slice(0, MAX_NOTE_CHARS);
    if (!text) continue;
    const remaining = MAX_TOTAL_CHARS - totalChars;
    if (remaining <= 0) {
      skipped += 1;
      continue;
    }
    const clipped = text.slice(0, remaining);
    totalChars += clipped.length;
    sections.push({ path: file.path, text: clipped, truncated: clipped.length < text.length });
  }
  const markdown = sections.map((section) => `## ${section.path}\n\n${section.text}`).join("\n\n---\n\n");
  return { markdown, sections, skipped, totalChars };
}

module.exports = { MAX_FILES, MAX_NOTE_CHARS, MAX_TOTAL_CHARS, buildContextPack, isSafeMarkdownFile, linkedMarkdownFiles, markdownFilesInFolder };
