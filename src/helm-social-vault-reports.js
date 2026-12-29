// Sources are explicit, Vault-relative TFile/TFolder paths. No file picker,
// directory creation or fallback to a different location during a scan.
const { safePath, allowed } = require("./helm-folder-bindings.js");
const { isAiExcludedPath } = require("./privacy-boundary.js");
const { MAX_IMPORT_BYTES } = require("./helm-social-import.js");
const { sourceDay } = require("./helm-social-inbox.js");

const MAX_FILES = 32;
const MAX_TOTAL = 100 * 1024 * 1024;
const MAX_ENTRIES = 256;
const INVALID = "账号或报表来源不可用，请核对文件位置、隐私设置和访问权限。";
const CHANGED = "报表不可读或正在变化，请等文件同步完成后重试。";
const LIMIT = "本轮最多检查 100 MB、处理 32 份新报表，请移出已处理的文件后重试。";
const fold = path => path.normalize("NFKC").toLowerCase();
const collator = new Intl.Collator("zh-CN", { numeric: true });

function eligible(ctx, path, kind) {
  if (ctx.closed || typeof path !== "string" || !["file", "folder"].includes(kind)) return null;
  if (kind === "file" && (!/\.(?:csv|tsv|xlsx|xls)$/i.test(path) || /(?:^|\/)~[^/]*$/u.test(path))) return null;
  if (!safePath(path)) return null;
  const { app, plugin } = ctx;
  const vault = app.vault;
  const node = vault.getAbstractFileByPath(path);
  if (!node || node.path !== path || Array.isArray(node.children) !== (kind === "folder")) return null;
  const parts = fold(path).split("/");
  if (parts.some(p => p === "运营记录" || /\.helm-(?:enc|file-enc|workspace)(?:\.|$)/.test(p))) return null;
  const excluded = plugin.getPrivacyExcludedFolders();
  if (!Array.isArray(excluded) || !allowed(plugin, "work", path) || plugin.isCardPath?.(path) ||
      plugin.isSecureJournalPath?.(path)) return null;
  const meta = kind === "file" ? app.metadataCache?.getFileCache?.(node)?.frontmatter : null;
  if (isAiExcludedPath(fold(path), meta, excluded.map(fold))) return null;
  return node;
}

function listSources(ctx, kind) {
  try {
    const vault = ctx.app.vault;
    const all = vault.getAllLoadedFiles?.() || (kind === "file" ? vault.getFiles() : []);
    return all.filter(node => Array.isArray(node.children) === (kind === "folder") && eligible(ctx, node.path, kind) === node)
      .map(node => node.path).sort(collator.compare);
  } catch {
    return [];
  }
}

function canReadSource(ctx, account, source) {
  try {
    const row = ctx.state.accounts.find(a => a.id === account.id && a.brandId === account.brandId);
    return !!row && !!row.id && !!row.brandId && !!row.platform && row.active === true && account.active === true &&
      row.platform === account.platform && row.name === account.name && (row.identity || "") === (account.identity || "") &&
      (!ctx.brandId || ctx.brandId === row.brandId) && (!ctx.accountId || ctx.accountId === row.id) &&
      (!ctx.platform || ctx.platform === row.platform) && typeof ctx.app.vault.readBinary === "function" &&
      !!eligible(ctx, source.path, source.kind);
  } catch {
    return false;
  }
}

// Desktop Vault.readBinary follows filesystem links. Validate every segment
// and compare the physical file before and after the Vault read. Other Vault
// adapters have no native path and never use Node filesystem APIs.
async function diskStamp(vault, source) {
  let Platform = null;
  try { Platform = require("obsidian").Platform; } catch { /* node test runtime */ }
  if (Platform && !Platform.isDesktopApp) return "";
  if (typeof vault.adapter?.getBasePath !== "function") return "";
  let fs, path;
  try {
    fs = require("fs").promises;
    path = require("path");
  } catch {
    return "";
  }
  const base = vault.adapter.getBasePath();
  if (!path.isAbsolute(base)) throw new Error(INVALID);
  const canonical = value => path.sep === "\\" ? value.normalize("NFC").toLowerCase() : value.normalize("NFC");
  let location = await fs.realpath(base);
  const parts = source.path.split("/");
  const stamps = [];
  for (let i = 0; i < parts.length; i++) {
    location = path.join(location, parts[i]);
    const info = await fs.lstat(location, { bigint: true });
    if (info.isSymbolicLink() || canonical(await fs.realpath(location)) !== canonical(location)) throw new Error(INVALID);
    stamps.push(info.dev, info.ino);
    if (i < parts.length - 1 || source.kind === "folder") {
      if (!info.isDirectory()) throw new Error(INVALID);
    } else {
      if (!info.isFile() || info.nlink !== 1n || info.size !== BigInt(source.size)) throw new Error(INVALID);
      stamps.push(info.size, info.mtimeNs, info.ctimeNs);
    }
  }
  return stamps.join("/");
}

async function validateSource(ctx, account, input) {
  const source = { kind: input?.kind, path: input?.path };
  if (!canReadSource(ctx, account, source)) throw new Error(INVALID);
  const vault = ctx.app.vault;
  const node = vault.getAbstractFileByPath(source.path);
  try {
    await diskStamp(vault, { ...source, size: node.stat?.size });
  } catch {
    throw new Error(INVALID);
  }
  if (!canReadSource(ctx, account, source) || vault.getAbstractFileByPath(source.path) !== node) throw new Error(INVALID);
  return source;
}

function candidates(ctx, source, node) {
  const items = source.kind === "file" ? [node] : node.children;
  const rows = [];
  for (const file of items) {
    const path = file.path;
    if (source.kind === "folder" && (!path.startsWith(source.path + "/") || path.lastIndexOf("/") !== source.path.length)) continue;
    if (eligible(ctx, path, "file") !== file) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    rows.push({ file, name, path, size: file.stat?.size, mtime: file.stat?.mtime });
    if (rows.length > MAX_ENTRIES) throw new Error("目录顶层超过 256 份报表，请选择更小的范围。");
  }
  return rows.sort((a, b) => b.mtime - a.mtime || collator.compare(a.name, b.name));
}

async function hash(input) {
  const subtle = globalThis.crypto?.subtle;
  const bytes = await subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

async function* readVault(ctx, account, input, seenSet = new Set(), guard = () => {}) {
  guard();
  const owner = { ...account };
  const source = await validateSource(ctx, owner, input);
  const vault = ctx.app.vault;
  const node = vault.getAbstractFileByPath(source.path);
  const assertBound = () => {
    guard();
    if (ctx.app.vault !== vault || !canReadSource(ctx, owner, source) ||
        vault.getAbstractFileByPath(source.path) !== node) throw new Error(INVALID);
  };
  assertBound();
  const seen = new Set();
  let total = 0;
  for (const item of candidates(ctx, source, node)) {
    assertBound();
    const { file, name, path, size, mtime } = item;
    const valid = () => {
      try {
        return ctx.app.vault === vault && canReadSource(ctx, owner, source) &&
          vault.getAbstractFileByPath(source.path) === node && eligible(ctx, path, "file") === file &&
          file.stat?.size === size && file.stat?.mtime === mtime;
      } catch {
        return false;
      }
    };
    if (!valid()) throw new Error(INVALID);
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_IMPORT_BYTES || !Number.isFinite(mtime)) {
      yield { name, error: "报表为空、超过 25 MB 或尚未完成同步。" };
      continue;
    }
    if (total + size > MAX_TOTAL) {
      yield { name, error: LIMIT };
      break;
    }
    total += size;
    let bytes, digest;
    try {
      const report = { kind: "file", path, size };
      const before = await diskStamp(vault, report);
      assertBound();
      if (!valid()) throw new Error(INVALID);
      const data = await vault.readBinary(file);
      if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data)) || data.byteLength !== size || !valid() ||
          before !== await diskStamp(vault, report)) throw new Error(CHANGED);
      bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, size) : new Uint8Array(data);
      const content = await hash(bytes);
      const day = sourceDay(name);
      digest = day ? await hash(new TextEncoder().encode(day + "/" + content)) : content;
    } catch {
      assertBound();
      if (eligible(ctx, path, "file") !== file) throw new Error(INVALID);
      yield { name, error: CHANGED };
      continue;
    }
    assertBound();
    if (!valid()) throw new Error(INVALID);
    if (seen.has(digest) || seenSet.has(digest)) continue;
    if (seen.size >= MAX_FILES) {
      yield { name, error: LIMIT };
      break;
    }
    seen.add(digest);
    yield { name, bytes, digest, valid };
  }
}

module.exports = { listSources, canReadSource, validateSource, readVault };
