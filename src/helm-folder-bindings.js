const { isTaskFileAllowed } = require("./helm-tasks.js");

const REPORTS = { github: "GitHub Trending", ai: "AI Trending", low: "低空前沿" };
const DOMAINS = { 科研: "research", 工作: "work", 日常: "daily" };
const MODULES = {
  todo: ["今日待办", "待办", "在此目录使用「待办.md」。已有同名笔记会按日期追加任务。", ["任务", "Tasks", "Todos"]],
  cards: ["灵感与卡片", "速记", "按月保存速记。请选择卡片专用目录，绑定后会从书架隐藏。", ["灵感", "卡片", "Cards"]],
  research: ["科研笔记", "科研", "用于 /r 速记、文献精读和实验记录。", ["Research", "论文", "MyPapers"]],
  work: ["工作笔记", "工作", "用于会议纪要和从画布新建的笔记。", ["Work", "项目"]],
  daily: ["日常笔记", "日常", "用于晨间启动等日常模板。", ["Daily", "每日笔记"]],
  canvas: ["画布", "画布", "新画布保存在此。请选择画布专用目录，绑定后会从书架隐藏。", ["白板", "Canvas", "Boards"]],
  photos: ["拾光相片墙", "拾光相册", "请选择相册专用目录。缺少索引时会新建，已有照片可在「添加照片」中手动挂上。", ["照片", "Photos", "Helm 照片墙"]],
  journal: ["拾光日记", "拾光日记", "选择后仍需设置或验证访问密码。日记以普通 Markdown 保存在本地。", ["日记", "Journal"]],
  github: ["GitHub 项目", "趋势日报/GitHub Trending", "每天一份项目导读，直接保存在所选目录。", ["GitHub"]],
  ai: ["AI 论文", "趋势日报/AI Trending", "每天一份论文导读，直接保存在所选目录。", ["AI 论文"]],
  low: ["低空前沿", "趋势日报/低空前沿", "政策与技术资讯合并成一份日报，直接保存在所选目录。", ["低空经济", "无人机"]]
};
const special = new Set(["cards", "canvas", "photos", "journal"]);
const legacyCards = "00-Inbox/速记";
const keys = ["todo", "cards", "research", "work", "daily", "canvas"];
const problem = (deskMessage) => Object.assign(new Error(deskMessage), { deskMessage });
const fold = (p) => p.normalize("NFKC").toLowerCase();
const inside = (p, base) => p === base || p.startsWith(base + "/");
const overlaps = (p, base) => inside(p, base) || inside(base, p);

function safePath(path) {
  if (!path || typeof path !== "string" || path.length > 850) return false;
  return path.split("/").every((part) => {
    const name = part.normalize("NFKC");
    return name && name.trim() === name && !name.startsWith(".") && !name.endsWith(".") &&
      !/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name) &&
      !/^(?:vault-scripts|node_modules|dist|build|__pycache__|venv|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i.test(name);
  });
}

function exists(vault, path) {
  const node = path && vault.getAbstractFileByPath(path);
  return node?.path === path && Array.isArray(node.children);
}

// An old installation can still have a configured directory or live monthly
// files. Never adopt a coincidentally named directory in a brand new vault.
function restoreBindings(saved, vault) {
  const result = {};
  if (saved.folderBindings && typeof saved.folderBindings === "object") {
    for (const key of keys) {
      const path = saved.folderBindings[key];
      if (safePath(path) || (key === "todo" && path === "")) result[key] = path;
    }
    return result;
  }
  const notes = saved["helm-notes"];
  const board = saved["helm-board"];
  const cards = notes?.folderPath || notes?.filePath?.split("/").slice(0, -1).join("/");
  const canvas = board?.helm?.boardFolder || board?.workbench?.boardFolder || board?.boardFolder;
  const legacy = saved.sunDesk?.version === 1 || Array.isArray(saved.modules) || notes || board;
  const hasFiles = (path, match) => vault.getAbstractFileByPath(path)?.children?.some((item) => match.test(item.name));
  if (safePath(cards) && (cards !== legacyCards || exists(vault, cards))) result.cards = cards;
  else if (legacy && hasFiles(legacyCards, /^\d{4}-\d\d\.md$/)) result.cards = legacyCards;
  if (safePath(canvas) && (canvas !== "画布" || exists(vault, canvas))) result.canvas = canvas;
  else if (legacy && hasFiles("画布", /\.helm$/i)) result.canvas = "画布";
  const explicit = safePath(saved.todoFile) && /\.md$/i.test(saved.todoFile) ? saved.todoFile : "";
  const todo = explicit || (legacy && ["00-Inbox/待办.md", "待办.md"].find((path) => vault.getAbstractFileByPath(path)?.extension === "md"));
  if (todo) result.todo = todo.split("/").slice(0, -1).join("/");
  return result;
}

function configured(plugin, key) {
  if (Object.hasOwn(REPORTS, key)) return plugin.trends?.directory?.(key) || null;
  if (key === "photos") return plugin.settings.sunPhotoFolder || null;
  if (key === "journal") return plugin.settings.secureJournalFolder || null;
  return plugin.settings.folderBindings?.[key] ?? null;
}

function allowed(plugin, key, path) {
  if (!Object.hasOwn(MODULES, key) || !safePath(path)) return false;
  const vault = plugin.app.vault;
  const s = plugin.settings;
  const p = fold(path);
  const guards = [vault.configDir || ".obsidian", ...(s.hiddenModuleFolders || [])];
  if (key === "photos") {
    if (!require("./helm-photo-library.js").canBindPhotoFolder(plugin, path)) return false;
  } else {
    guards.push(...(s.privacy?.excludedFolders || []));
  }
  for (const root of guards) {
    if (root && (special.has(key) ? overlaps(p, fold(root)) : inside(p, fold(root)))) return false;
  }
  for (const other of Object.keys(MODULES)) {
    if (other === key) continue;
    const base = configured(plugin, other);
    if (!base) continue;
    const q = fold(base);
    if (special.has(other) && inside(p, q)) return false;
    if (special.has(key) && (inside(q, p) || (special.has(other) && inside(p, q)))) return false;
    if (Object.hasOwn(REPORTS, other) && Object.hasOwn(REPORTS, key) && p === q) return false;
  }
  if (Object.hasOwn(REPORTS, key) && !require("./helm-trend-archive.js").validTrendFolder(plugin, path)) return false;
  if (key === "todo") {
    const previous = s.todoFile;
    const dest = s.folderBindings?.todo === path && typeof previous === "string" &&
      previous.slice(0, previous.lastIndexOf("/")) === path ? previous : path + "/待办.md";
    const file = vault.getAbstractFileByPath(dest);
    if (file && !isTaskFileAllowed(plugin, file)) return false;
  }
  return true;
}

function boundPath(plugin, key) {
  const path = configured(plugin, key);
  if (key === "todo" && path === "") return "";
  if (!path || !exists(plugin.app.vault, path) || !allowed(plugin, key, path)) return null;
  if (key === "photos" && !plugin.app.vault.getAbstractFileByPath(path + "/helm-photos.json")) return null;
  return path;
}

function choices(plugin, key) {
  const [, suggested, , aliases] = MODULES[key];
  const names = [suggested.split("/").pop(), ...aliases].map(fold);
  const options = [];
  function visit(node) {
    for (const child of node?.children || []) {
      if (!Array.isArray(child.children) || !safePath(child.path)) continue;
      if (allowed(plugin, key, child.path)) {
        const match = names.includes(fold(child.path.split("/").pop()));
        options.push({ path: child.path, match });
      }
      visit(child);
    }
  }
  visit(plugin.app.vault.getRoot());
  return options.sort((a, b) => Number(b.match) - Number(a.match) || a.path.localeCompare(b.path, "zh-CN"));
}

async function checkChoice(plugin, key, { folder, create }) {
  const vault = plugin.app.vault;
  if (typeof create !== "boolean") throw problem("请选择已有目录或新建文件夹。");
  if (Object.hasOwn(REPORTS, key) && (plugin.trends?.configError || plugin.trends?.busy || plugin.trends?.low?.busy)) {
    throw problem(plugin.trends.configError || "正在更新资讯，请稍后再试。");
  }
  if (!allowed(plugin, key, folder)) throw problem("目录不可用。请避开系统、隐藏、私密和其他模块的专用目录。");
  if (create) {
    if (vault.getAbstractFileByPath(folder) || await vault.adapter?.exists?.(folder)) {
      throw problem("同名文件或文件夹已存在，请改用「绑定已有」或换一个名称。");
    }
  } else if (!exists(vault, folder)) throw problem("目录不存在或已移动，请重新选择。");
  if (key === "cards") {
    const child = plugin.childPlugins?.["helm-notes"];
    const result = await child?.validateFolderTarget?.(folder);
    if (!result?.ok) throw problem(result?.reason || "卡片组件尚未就绪。");
  }
}

async function ensurePath(plugin, key, choice) {
  await checkChoice(plugin, key, choice);
  const vault = plugin.app.vault;
  const { folder, create } = choice;
  if (create) {
    let prefix = "";
    for (const part of folder.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      if (!allowed(plugin, key, folder)) throw problem("目录权限已变化，请重新选择。");
      if (!vault.getAbstractFileByPath(prefix)) await vault.createFolder(prefix);
      else if (prefix === folder) throw problem("该目录刚刚创建，请重新确认。");
      if (!exists(vault, prefix)) throw problem("路径中存在同名文件，请换一个目录。");
    }
  }
  if (!exists(vault, folder) || !allowed(plugin, key, folder)) throw problem("目录已变化，请重新选择。");
  return folder;
}

function syncChildren(plugin) {
  const { cards, canvas } = plugin.settings.folderBindings;
  const notes = plugin.childPlugins?.["helm-notes"];
  const board = plugin.childPlugins?.["helm-board"];
  if (notes?.settings) notes.settings.folderPath = cards || "";
  if (board?.settings) {
    board.settings.helm ||= {};
    board.settings.helm.boardFolder = canvas || "";
  }
}

async function saveBinding(plugin, key, choice) {
  if (key === "photos") {
    return require("./helm-photo-library.js").bindPhotoFolder(plugin, choice);
  }
  const path = await ensurePath(plugin, key, choice);
  if (key === "journal") return path; // The journal applies its own password check.
  if (Object.hasOwn(REPORTS, key)) {
    await plugin.trends.bindDirectory(key, path, choice);
    return path;
  }
  const s = plugin.settings;
  const previous = s.folderBindings;
  const todo = s.todoFile;
  s.folderBindings = { ...previous, [key]: path };
  if (key === "todo" && (previous.todo !== path || !todo)) s.todoFile = path + "/待办.md";
  try {
    await plugin.persistSettings();
  } catch (error) {
    s.folderBindings = previous;
    s.todoFile = todo;
    if (plugin.hostData) {
      plugin.hostData.folderBindings = { ...previous };
      if (todo) plugin.hostData.todoFile = todo;
      else delete plugin.hostData.todoFile;
    }
    syncChildren(plugin);
    throw error;
  }
  syncChildren(plugin);
  return path;
}

function moveBindings(plugin, from, to) {
  if (!from || !to || !safePath(to)) return false;
  const settings = plugin.settings;
  const next = { ...settings.folderBindings };
  let changed = false;
  for (const key of keys) {
    if (!next[key] || !inside(next[key], from)) continue;
    next[key] = to + next[key].slice(from.length);
    changed = true;
  }
  if (settings.todoFile && inside(settings.todoFile, from)) {
    settings.todoFile = to + settings.todoFile.slice(from.length);
    changed = true;
  }
  if (changed) {
    settings.folderBindings = next;
    syncChildren(plugin);
  }
  return changed;
}

module.exports = { MODULES, REPORTS, DOMAINS, safePath, restoreBindings, configured, allowed,
  boundPath, choices, checkChoice, ensurePath, saveBinding, moveBindings, syncChildren };
