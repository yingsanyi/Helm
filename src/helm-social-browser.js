// Neither an account record nor a synced URL can choose a program, its flags,
// or the destination of a login. Only these creator home pages are launched.
const CREATOR_URLS = new Map([
  ["小红书", "https://creator.xiaohongshu.com/"],
  ["抖音", "https://creator.douyin.com/"],
  ["B站", "https://member.bilibili.com/platform/home"]
]);

function creatorUrl(platform) {
  return CREATOR_URLS.get(platform) || "";
}

function desktop() {
  try {
    const { Platform } = require("obsidian");
    if (!Platform || !Platform.isDesktopApp) return null;
    const os = require("os");
    const crypto = require("crypto");
    return {
      platform: os.platform(), home: os.homedir(), env: globalThis.process?.env || {},
      path: require("path"), fs: require("fs").promises,
      hash: value => crypto.createHash("sha256").update(value).digest("hex"),
      spawn: require("child_process").spawn,
      openExternal: url => require("electron").shell.openExternal(url)
    };
  } catch {
    return null;
  }
}

const unsupported = "独立窗口需在 Mac 或 Windows 桌面版使用。";
const unsafe = "无法确认专用浏览器目录安全，请检查本机存储位置。";
const failed = "未能启动独立窗口，请检查本机的 Google Chrome。";
const missing = "没有找到标准位置的 Google Chrome。";

function target(account) {
  const url = creatorUrl(account?.platform);
  if (!url || account.active !== true || !account.id || !account.brandId) {
    throw new Error("账号已停用、资料缺失或平台不支持直接打开。");
  }
  return url;
}

function locations(runtime) {
  const { home, platform, path } = runtime;
  if (platform === "darwin") {
    const bin = ["Google Chrome.app", "Contents", "MacOS", "Google Chrome"];
    return {
      bins: [path.join("/Applications", ...bin), path.join(home, "Applications", ...bin)],
      data: ["Library", "Application Support"]
    };
  }
  const drive = /^[A-Za-z]:$/.test(runtime.env.SystemDrive) ? runtime.env.SystemDrive : "C:";
  const bin = ["Google", "Chrome", "Application", "chrome.exe"];
  return {
    bins: [
      path.join(drive + "\\", "Program Files", ...bin),
      path.join(drive + "\\", "Program Files (x86)", ...bin),
      path.join(home, "AppData", "Local", ...bin)
    ],
    data: ["AppData", "Local"]
  };
}

// The browser is a separate app, so don't pass the host's secrets, debugger
// flags, loader options or plugin environment along to the new process.
function browserEnv(env) {
  const allowed = /^(?:HOME|USER|LOGNAME|LANG|LC_ALL|TMPDIR|TMP|TEMP|SystemRoot|windir|SystemDrive|ProgramFiles(?:\(x86\))?|ProgramData|USERPROFILE|USERNAME|LOCALAPPDATA|APPDATA|HOMEDRIVE|HOMEPATH)$/i;
  return Object.fromEntries(Object.entries(env).filter(([name]) => allowed.test(name)));
}

function profileScope(account, base) {
  // The sign-in slot already exists when the user first picks a brand.
  const scope = /^login-[a-z0-9-]{8,90}$/i.test(account.id) ? "personal" : account.brandId;
  return JSON.stringify([base, scope, account.id, account.platform, account.identity || ""]);
}

async function profileDir(runtime, parts, vault, account) {
  const { fs, home, path } = runtime;
  if (!path.isAbsolute(home) || !path.isAbsolute(vault) || /^\\\\/.test(home)) throw new Error();
  let folder = await fs.realpath(home);
  const base = await fs.realpath(vault);
  // A profile is local to one vault on one device. Untrusted names, handles
  // and paths never appear as path components, URLs or command line options.
  const id = runtime.hash(profileScope(account, base));
  const segments = [...parts, "Helm Social", "Chrome", id];
  const normalized = value => path.resolve(value).normalize("NFC").toLowerCase();
  const root = normalized(path.join(folder, ...parts, "Helm Social")) + path.sep;
  const vaultRoot = normalized(base).replace(/[\\/]$/, "") + path.sep;
  if (root.startsWith(vaultRoot) || vaultRoot.startsWith(root)) throw new Error();
  for (const part of segments) {
    folder = path.join(folder, part);
    try {
      await fs.mkdir(folder, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const info = await fs.lstat(folder);
    if (!info.isDirectory() || info.isSymbolicLink() || normalized(await fs.realpath(folder)) !== normalized(folder)) {
      throw new Error();
    }
  }
  return folder;
}

async function launchIsolated(account, vaultPath, runtime = desktop()) {
  const url = target(account);
  if (!runtime || !["darwin", "win32"].includes(runtime.platform)) throw new Error(unsupported);
  const { bins, data } = locations(runtime);
  let executable;
  for (const file of bins) {
    try {
      if ((await runtime.fs.lstat(file)).isFile()) {
        executable = file;
        break;
      }
    } catch {
      // Probe only known install locations. Never use PATH as a fallback.
    }
  }
  if (!executable) throw new Error(missing);
  let dir;
  try {
    dir = await profileDir(runtime, data, vaultPath, account);
  } catch {
    throw new Error(unsafe);
  }
  if (target(account) !== url) throw new Error("账号已变化，请重新打开。");
  const args = ["--user-data-dir=" + dir, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--new-window", url];
  try {
    await new Promise((resolve, reject) => {
      const child = runtime.spawn(executable, args, {
        cwd: runtime.path.dirname(executable), env: browserEnv(runtime.env),
        shell: false, detached: true, stdio: "ignore"
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  } catch {
    throw new Error(failed);
  }
}

async function openDefault(account, runtime = desktop()) {
  const url = target(account);
  try {
    if (runtime) await runtime.openExternal(url);
    else if (typeof window !== "undefined" && typeof window.open === "function") window.open(url, "_blank", "noopener,noreferrer");
    else throw new Error();
  } catch {
    throw new Error("无法打开默认浏览器，请自行访问 " + url);
  }
}

module.exports = { creatorUrl, profileScope, launchIsolated, openDefault };
