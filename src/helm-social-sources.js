const { stripEncryptedBlocks, stripFrontmatter, isAiExcludedSource, isAiExcludedPath } = require("./privacy-boundary.js");
const { safePath } = require("./helm-folder-bindings.js");

const fold = (path) => path.normalize("NFKC").toLowerCase();
const inside = (path, root) => !!root && (fold(path) === fold(root) || fold(path).startsWith(fold(root) + "/"));

function allowedPath(plugin, path, rootPath) {
  if (!safePath(path) || !rootPath || inside(path, rootPath)) return false;
  const excluded = plugin?.getPrivacyExcludedFolders?.();
  return Array.isArray(excluded) && !isAiExcludedPath(path, null, excluded);
}

function isAllowedSource(plugin, path, rootPath = "社媒运营") {
  if (!allowedPath(plugin, path, rootPath) || !/\.md$/i.test(path)) return false;
  const app = plugin.app;
  const file = app?.vault?.getAbstractFileByPath(path);
  if (!file || file.path !== path || file.extension?.toLowerCase() !== "md") return false;
  const index = app.metadataCache?.getFileCache(file);
  return !isAiExcludedSource(path, index?.frontmatter, [], !!index);
}

function isAllowedFolder(ctx, path) {
  return allowedPath(ctx.plugin, path, ctx.rootPath) &&
    Array.isArray(ctx.app.vault.getAbstractFileByPath(path)?.children);
}

// The local preview from context-pack contains filenames and paths. Never use
// that preview or expand note links when building a provider request.
function cleanSourceText(input) {
  if (typeof input !== "string") return "";
  const raw = input.trim();
  let text = stripFrontmatter(raw);
  if (/^---[ \t]*(?:\r?\n|$)/.test(raw)) {
    const metadata = raw.slice(0, raw.length - text.length);
    if (!metadata || /helm_private['"]?\s*:\s*['"]?true|helm_ai['"]?\s*:\s*['"]?false/i.test(metadata)) return "";
  }
  text = stripEncryptedBlocks(text).replaceAll("[加密内容已从 AI 上下文中排除]", "");
  if (/helm-encrypted/i.test(text)) return "";
  return text
    .replace(/%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/!?\[\[[\s\S]*?(?:\]\]|$)/g, "")
    .replace(/!?\[[^\]\n]*\]\([^\n]*?\)/g, "")
    .replace(/<[^>\n]+>/g, "")
    .split(/\r?\n/)
    .filter((line) => !/[\\/]|\.md\b|\.helm-|\[\[|\]\]|\b(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|cookie|password)\b\s*[:=]|验证码\s*[:：]|密码\s*[:：]/i.test(line))
    .join("\n").trim();
}

function folderRule(brand, path) {
  if (!Array.isArray(brand?.ai?.folders)) return null;
  return brand.ai.folders.filter((f) => safePath(f?.path) && inside(path, f.path))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

// Explicit shares grant the snapshot only, never the underlying file or its
// parent directory. A second brand cannot broaden access by selecting a parent.
function ownSource(ctx, brand, path) {
  const state = ctx.state;
  return isAllowedSource(ctx.plugin, path, ctx.rootPath) && !ctx.plugin.isCardPath?.(path) &&
    ![state.works, state.topics, state.shares, state.publications].some((items) =>
      items.some((row) => row.originPaths?.includes(path))) &&
    !state.brands.some((other) => other.id !== brand.id && folderRule(other, path)) &&
    ![state.works, state.topics, state.shares].some((items) => items.some((row) =>
      row.brandId !== brand.id && row.sourcePaths?.includes(path)));
}

function candidateNotes(ctx, brand, mode) {
  if (!brand?.ai?.folders?.length) return [];
  return ctx.app.vault.getMarkdownFiles()
    .filter((f) => folderRule(brand, f.path)?.mode === mode && ownSource(ctx, brand, f.path))
    .sort((a, b) => (b.stat?.mtime || 0) - (a.stat?.mtime || 0) || a.path.localeCompare(b.path));
}

// A manually reviewed derivative may be handed off even after a grant was
// revoked. This exception never applies to drafting, planning or AI requests.
function permittedAfterReview(ctx, row) {
  return checkRefs(ctx, row, new Set(), true);
}

function permittedRefs(ctx, row) {
  return checkRefs(ctx, row, new Set(), false);
}

function checkRefs(ctx, row, seen, reviewed) {
  if (!row || !row.brandId || seen.has(row)) return false;
  seen.add(row);
  // An origin can be the monthly file containing a single chosen card.
  // Check its access metadata only. Never add it to a prompt or read its body.
  for (const paths of [row.sourcePaths, row.originPaths]) {
    if (paths != null && (!Array.isArray(paths) ||
        !paths.every((path) => isAllowedSource(ctx.plugin, path, ctx.rootPath)))) return false;
  }
  if (row.reportId) {
    const report = ctx.state.reports.find((r) => r.id === row.reportId && r.brandId === row.brandId);
    if (!checkRefs(ctx, report, new Set(seen), reviewed)) return false;
  }
  if (row.topicId) {
    const topic = ctx.state.topics.find((item) => item.id === row.topicId && item.brandId === row.brandId);
    if (!topic || topic.status !== "accepted" || !checkRefs(ctx, topic, new Set(seen), reviewed)) return false;
  }
  for (const id of row.shareIds || []) {
    const share = ctx.state.shares.find((s) => s.id === id && s.targetBrandId === row.brandId);
    if (reviewed && share?.revoked === true) continue;
    if (share?.revoked !== false) return false;
    const owner = ctx.state.works.find((w) => w.id === share.workId && w.brandId === share.brandId);
    if (!owner || !checkRefs(ctx, share, new Set(seen), false) || !checkRefs(ctx, owner, new Set(seen), false)) return false;
  }
  return true;
}

// Capture file identity and revision. Recheck the whole selection after async
// reads and immediately before delivery, including an index going unavailable.
async function readNotes(ctx, brand, paths) {
  const notes = [];
  const refs = [];
  for (const path of [...new Set(paths)].slice(0, 10)) {
    if (!ownSource(ctx, brand, path)) throw new Error("所选笔记不属于本品牌或已被隐私设置排除。");
    const file = ctx.app.vault.getAbstractFileByPath(path);
    const mtime = file.stat?.mtime;
    let raw;
    try {
      raw = await ctx.app.vault.read(file);
    } catch {
      throw new Error("读取资料失败，请检查同步和访问权限。");
    }
    const text = cleanSourceText(raw);
    if (!text) continue;
    notes.push(text.slice(0, 1600));
    refs.push({ file, path, mtime });
  }
  return {
    notes,
    paths: refs.map((r) => r.path),
    valid: () => refs.every(({ file, path, mtime }) =>
      ctx.app.vault.getAbstractFileByPath(path) === file && file.stat?.mtime === mtime && ownSource(ctx, brand, path))
  };
}

module.exports = {
  isAllowedSource, isAllowedFolder, cleanSourceText, ownSource, folderRule, candidateNotes,
  permittedRefs, permittedAfterReview, readNotes
};
