// Exported creator reports remain local to this computer. A Vault record can
// identify an account but cannot supply a filesystem path for us to read.
const { parseDay } = require("./helm-social-import.js");
const MAX_FILE = 25 * 1024 * 1024;
const MAX_TOTAL = 100 * 1024 * 1024;
const MAX_FILES = 32;
const MAX_ENTRIES = 256;
const TOO_MANY = "报表超过本轮上限（32 个文件或 100 MB）。请移出已处理的文件后再同步。";
const DIRECTORY_ERROR = "无法安全访问本机报表目录，请检查目录权限并重新启用。";
const FILE_ERROR = "文件不可读、并非独立的普通文件或正在变化，请完成导出后重试。";

function desktop() {
  try {
    const { Platform } = require("obsidian");
    if (!Platform || !Platform.isDesktopApp) return null;
    const os = require("os");
    const fs = require("fs");
    const crypto = require("crypto");
    return {
      platform: os.platform(), home: os.homedir(), path: require("path"),
      fs: fs.promises, constants: fs.constants,
      hash: input => crypto.createHash("sha256").update(input).digest("hex"),
      openPath: path => require("electron").shell.openPath(path)
    };
  } catch {
    return null;
  }
}

function checkOwner(ctx, account) {
  const row = ctx.state?.accounts?.find(a => a.id === account?.id);
  if (ctx.closed || !row || row.active !== true || account.active !== true || !row.brandId || !row.id ||
      !row.platform || (ctx.brandId && ctx.brandId !== row.brandId) || (ctx.accountId && ctx.accountId !== row.id) ||
      (ctx.platform && ctx.platform !== row.platform) || row.brandId !== account.brandId ||
      row.platform !== account.platform || (row.identity || "") !== (account.identity || "")) {
    throw new Error("账号已停用、归属不符或身份发生变化，请重新选择账号。");
  }
}

function canonical(runtime, path) {
  const absolute = runtime.path.resolve(path).normalize("NFC");
  return runtime.platform === "win32" ? absolute.toLowerCase() : absolute;
}

async function checkDirectory(runtime, location) {
  const info = await runtime.fs.lstat(location, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink() ||
      canonical(runtime, await runtime.fs.realpath(location)) !== canonical(runtime, location)) {
    throw new Error(DIRECTORY_ERROR);
  }
  return info;
}

async function inbox(ctx, account, create, runtime) {
  checkOwner(ctx, account);
  if (!runtime || !["darwin", "win32"].includes(runtime.platform)) {
    throw new Error("本机报表目录仅支持 Mac 和 Windows 桌面版。");
  }
  let folder, info;
  try {
    const { path, fs, home } = runtime;
    const vault = ctx.app.vault.adapter.getBasePath();
    if (!path.isAbsolute(home) || !path.isAbsolute(vault) || /^\\\\/.test(home)) throw new Error();
    folder = await fs.realpath(home);
    const base = canonical(runtime, await fs.realpath(vault));
    const key = runtime.hash(JSON.stringify([base, account.brandId, account.id, account.platform, account.identity || ""]));
    const parts = runtime.platform === "darwin" ? ["Library", "Application Support"] : ["AppData", "Local"];
    parts.push("Helm Social", "Reports");
    const root = canonical(runtime, path.join(folder, ...parts)).toLowerCase() + path.sep;
    const vaultRoot = base.toLowerCase().replace(/[\\/]$/, "") + path.sep;
    if (root.startsWith(vaultRoot) || vaultRoot.startsWith(root)) throw new Error();
    for (const segment of [...parts, key]) {
      folder = path.join(folder, segment);
      if (create) {
        try {
          await fs.mkdir(folder, { mode: 0o700 });
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
      }
      info = await checkDirectory(runtime, folder);
    }
  } catch {
    throw new Error(DIRECTORY_ERROR);
  }
  checkOwner(ctx, account);
  return { folder, info };
}

async function ensureInbox(ctx, account, runtime = desktop()) {
  return (await inbox(ctx, account, true, runtime)).folder;
}

async function openInbox(ctx, account, runtime = desktop()) {
  const folder = await ensureInbox(ctx, account, runtime);
  try {
    if (await runtime.openPath(folder)) throw new Error();
  } catch {
    throw new Error("系统无法打开本机报表目录，请检查访问权限。");
  }
}

function sameFile(first, second) {
  return first.dev === second.dev && first.ino === second.ino;
}

function unchanged(first, second) {
  return sameFile(first, second) && second.isFile() && !second.isSymbolicLink() && second.nlink === 1n &&
    first.size === second.size && first.mtimeNs === second.mtimeNs && first.ctimeNs === second.ctimeNs;
}

async function checkReport(runtime, parent, file) {
  const dir = await checkDirectory(runtime, parent.folder);
  if (!sameFile(dir, parent.info)) throw new Error();
  const info = await runtime.fs.lstat(file, { bigint: true });
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n ||
      canonical(runtime, await runtime.fs.realpath(file)) !== canonical(runtime, file)) throw new Error();
  return info;
}

async function reports(runtime, parent) {
  const items = [];
  let count = 0;
  try {
    if (!sameFile(parent.info, await checkDirectory(runtime, parent.folder))) throw new Error();
    const entries = await runtime.fs.opendir(parent.folder);
    for await (const entry of entries) {
      if (++count > MAX_ENTRIES) throw new Error();
      const name = entry.name;
      if (/^[.~]|[\\/:\p{Cc}\p{Cf}]/u.test(name) || !/\.(?:csv|tsv|xls|xlsx)$/i.test(name)) continue;
      const file = runtime.path.join(parent.folder, name);
      try {
        const info = await checkReport(runtime, parent, file);
        items.push({ name, file, info });
      } catch {
        items.push({ name, error: FILE_ERROR });
      }
    }
    if (!sameFile(parent.info, await checkDirectory(runtime, parent.folder))) throw new Error();
  } catch {
    throw new Error(count > MAX_ENTRIES ? "目录内项目过多，请保留最近的报表后再同步。" : DIRECTORY_ERROR);
  }
  return items.sort((a, b) => Number(b.info?.mtimeMs || 0) - Number(a.info?.mtimeMs || 0) ||
    a.name.localeCompare(b.name));
}

// Read from the inspected file descriptor only. Avoid readFile's unbounded
// allocation if an exporter keeps writing to the file during a sync.
async function readReport(runtime, parent, { file, info }) {
  if (!unchanged(info, await checkReport(runtime, parent, file))) throw new Error();
  const flags = runtime.constants;
  const handle = await runtime.fs.open(file, flags.O_RDONLY | (flags.O_NOFOLLOW || 0) | (flags.O_NONBLOCK || 0));
  try {
    if (!unchanged(info, await handle.stat({ bigint: true }))) throw new Error();
    const bytes = new Uint8Array(Number(info.size));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error();
      offset += bytesRead;
    }
    if (!unchanged(info, await handle.stat({ bigint: true })) ||
        !unchanged(info, await checkReport(runtime, parent, file))) throw new Error();
    return bytes;
  } finally {
    await handle.close();
  }
}

function sourceDay(filename) {
  const text = String(filename);
  const re = /(?:^|\D)(20\d\d[-_.]?\d\d[-_.]?\d\d)(?!\d)/g;
  const found = [];
  for (let m; (m = re.exec(text)) !== null;) found.push(m[1]);
  if (found.length !== 1) return "";
  const date = found[0].replace(/[-_.]/g, "");
  try { return parseDay(date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6)); } catch { return ""; }
}

async function* readInbox(ctx, account, seenSet = new Set(), runtime = desktop()) {
  const parent = await inbox(ctx, account, false, runtime);
  const seen = new Set();
  let count = 0, total = 0;
  for (const item of await reports(runtime, parent)) {
    checkOwner(ctx, account);
    const { name, info, error } = item;
    if (error) {
      yield { name, error };
      continue;
    }
    const size = Number(info.size);
    if (size <= 0 || size > MAX_FILE) {
      yield { name, error: "报表为空或超过 25 MB，请拆分或重新导出。" };
      continue;
    }
    if (total + size > MAX_TOTAL) {
      yield { name, error: TOO_MANY };
      break;
    }
    total += size;
    let bytes;
    try {
      bytes = await readReport(runtime, parent, item);
    } catch {
      yield { name, error: FILE_ERROR };
      continue;
    }
    checkOwner(ctx, account);
    // Undated exports with unchanged numbers can still describe different days.
    const day = sourceDay(name);
    const contentHash = runtime.hash(bytes);
    const digest = day ? runtime.hash(day + "/" + contentHash) : contentHash;
    if (seen.has(digest) || seenSet.has(digest)) continue;
    if (++count > MAX_FILES) {
      yield { name, error: TOO_MANY };
      break;
    }
    seen.add(digest);
    yield { name, bytes, digest };
  }
}

module.exports = { ensureInbox, openInbox, readInbox, sourceDay };
