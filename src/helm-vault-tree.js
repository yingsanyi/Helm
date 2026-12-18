const { excluded, visibleNote } = require("./helm-desk-model.js");
const { isAiExcludedPath } = require("./privacy-boundary.js");

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const sortByName = (a, b) => names.compare(a.name, b.name);
const isFolder = (node) => Array.isArray(node?.children);
const folderKey = (path) => "dir:" + path;
const folderName = (path) => path.split("/").pop();

function movedFolderKey(key, from, to) {
  if (typeof key !== "string" || !from || !to) return key;
  const prefix = folderKey(from);
  return key === prefix || key.startsWith(prefix + "/") ? folderKey(to) + key.slice(prefix.length) : key;
}

// Read the current vault, not a second copy of the folder tree in plugin settings.
// Settings supply the display name and module ID for a real folder.
function folderNode(view, path) {
  const vault = view.app.vault;
  if (path === "") return vault.getRoot?.() || null;
  if (typeof path !== "string" || !path || path.includes("\\") || excluded(view.plugin, path)) return null;
  let prefix = "";
  for (const part of path.split("/")) {
    if (!part || part.startsWith(".")) return null;
    prefix = prefix ? prefix + "/" + part : part;
    if (view.isModuleFolderIgnored?.(prefix)) return null;
  }
  const node = vault.getAbstractFileByPath(path);
  return isFolder(node) && node.path === path ? node : null;
}

function visibleFile(view, file) {
  if (!file?.path || isFolder(file) || excluded(view.plugin, file.path)) return false;
  if (file.extension === "md") return visibleNote(view.plugin, file);
  return file.extension !== "helm" && !isAiExcludedPath(file.path);
}

function treeFiles(view, path) {
  const folder = folderNode(view, path);
  return (folder?.children || []).filter((file) => visibleFile(view, file)).sort(sortByName);
}

function treeFile(view, path) {
  const file = view.app.vault.getAbstractFileByPath(path);
  if (!visibleFile(view, file)) return null;
  return folderNode(view, path.split("/").slice(0, -1).join("/")) ? file : null;
}

function treeFolders(view, path) {
  const folder = folderNode(view, path);
  return (folder?.children || [])
    .filter((child) => isFolder(child) && !excluded(view.plugin, child.path) && !view.isModuleFolderIgnored?.(child.path))
    .sort(sortByName);
}

function folderOptions(view) {
  const aliases = new Map();
  for (const mod of view.getModules()) {
    const path = view.moduleTargetFolder(mod);
    if (mod.name && mod.name !== folderName(path)) aliases.set(path, mod.name);
  }
  const options = [{ path: "", label: "收集箱 · 仓库根目录" }];
  function visit(folder) {
    for (const child of treeFolders(view, folder)) {
      const path = child.path;
      const alias = aliases.get(path);
      options.push({ path, alias, label: alias ? alias + " · " + path : path });
      visit(path);
    }
  }
  visit("");
  return options;
}

// Templates may suggest a domain. Never create an unrelated top-level folder
// or silently send an ambiguous suggestion to the root of the vault.
function suggestedFolder(options, domain) {
  if (domain === "收集箱") return "";
  if (!domain) return undefined;
  if (domain.startsWith("dir:")) {
    const path = domain.slice(4);
    return options.find((item) => item.path === path)?.path;
  }
  const aliases = { "工作": ["work"], "科研": ["research", "mypapers"], "日常": ["daily"] };
  for (const match of [
    (item) => item.alias === domain,
    (item) => item.path === domain,
    (item) => folderName(item.path) === domain,
    (item) => Object.hasOwn(aliases, domain) && aliases[domain].includes(folderName(item.path).toLowerCase())
  ]) {
    const hits = options.filter(match);
    if (hits.length) return hits.length === 1 ? hits[0].path : undefined;
  }
}

module.exports = { folderKey, movedFolderKey, folderNode, treeFolders, treeFiles, treeFile, folderOptions, suggestedFolder };
