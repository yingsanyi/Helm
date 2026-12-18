const { createId } = require("./id-utils.js");

const PHOTO_FOLDER = "Helm 照片墙";
const PHOTO_INDEX = "helm-photos.json";
const KIND = "helm-photo-wall";
const FORMATS = ["jpeg", "png", "gif", "webp", "avif"];
const NEWER = "照片墙已在别处更新。请重新打开照片墙，再试一次。";
const INVALID = "照片墙索引不可用。已停用写入，请检查专用目录及索引文件。";
const CREATE_FAILED = "未能创建照片墙专用目录。未导入照片，请检查写入权限。";
const BAD_COPY = "照片墙副本未通过回读核验，未加入索引。请检查专用目录。";
const BAD_INDEX = "照片墙索引更新未能核验。请重新打开照片墙，检查挂位后再试。";
const BAD_LINK = "照片墙只可关联专用目录中尚未挂上的有效图片。";
const queues = new WeakMap();

// Serialize reads and edits with first import, including across split panes.
// Do not let an older pane overwrite edits made after it loaded.
function queued(plugin, fn) {
  return (...args) => {
    const result = (queues.get(plugin) || Promise.resolve()).then(() => fn(...args));
    const end = result.catch(() => {});
    queues.set(plugin, end);
    end.then(() => {
      if (queues.get(plugin) === end) queues.delete(plugin);
    });
    return result;
  };
}

function photoName(value) {
  const name = String(value || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return Array.from(name).slice(0, 80).join("").trim() || "未命名照片";
}

function imageType(bytes) {
  const b = new Uint8Array(bytes);
  const ascii = (start, length) => String.fromCharCode(...b.subarray(start, start + length));
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return "jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "webp";
  if (ascii(4, 4) === "ftyp") {
    // Some AVIF writers use mif1 as the major brand and avif as a compatible brand.
    const end = Math.min(b.length, 96, new DataView(b.buffer).getUint32(0));
    for (let start = 8; start + 4 <= end; start += 4) {
      if (start !== 12 && ["avif", "avis"].includes(ascii(start, 4))) return "avif";
    }
  }
  return "";
}

// Index entries are always a single filename under the dedicated directory.
// A user can explicitly rehang a file even after renaming the copy in Obsidian.
function validPath(path) {
  return typeof path === "string" && path.trim() === path && !path.startsWith(".") &&
    /^[^\\/%:?#\u0000-\u001f\u007f]+\.(?:jpe?g|png|gif|webp|avif)$/i.test(path);
}

function sampleLibrary(samples) {
  const catalog = new Map();
  for (const sample of samples) {
    const frame = sample?.frame;
    if (!Number.isInteger(frame) || frame < 0 || frame >= 24 || catalog.has(frame) ||
        sample.path !== "sample-" + String(frame + 1).padStart(2, "0") + ".webp" ||
        photoName(sample.name) !== sample.name || typeof sample.tags !== "string" ||
        typeof sample.favorite !== "boolean" || !Number.isFinite(sample.ratio) || sample.ratio <= 0) {
      throw new Error(INVALID);
    }
    const { path, name, tags, favorite, ratio } = sample;
    catalog.set(frame, { frame, path, name, tags, favorite, ratio });
  }
  return catalog;
}

// Only display titles, order, membership and favorites are user data. A saved
// sample can never supply its own image, path, geometry, tags or resource URL.
function sampleRows(catalog, metadata) {
  if (metadata === undefined) return [...catalog.values()].map(item => ({ ...item }));
  if (metadata?.version !== 1 || !Array.isArray(metadata.photos) || metadata.photos.length > catalog.size) {
    throw new Error(INVALID);
  }
  const seen = new Set();
  return metadata.photos.map(item => {
    const original = catalog.get(item?.frame);
    if (!original || seen.has(item.frame) || photoName(item.name) !== item.name ||
        typeof item.favorite !== "boolean") throw new Error(INVALID);
    seen.add(item.frame);
    return { ...original, name: item.name, favorite: item.favorite };
  });
}

function parsePhotoIndex(text, catalog = new Map()) {
  if (Array.isArray(catalog)) catalog = sampleLibrary(catalog);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(INVALID);
  }
  if (!data || data.kind !== KIND || ![1, 2].includes(data.version) || !Array.isArray(data.photos)) throw new Error(INVALID);
  const paths = new Set();
  return data.photos.map((item) => {
    if (!item || !validPath(item.path) || paths.has(item.path.toLowerCase()) ||
        typeof item.name !== "string" || photoName(item.name) !== item.name ||
        typeof item.favorite !== "boolean" || !Number.isFinite(item.ratio) || item.ratio <= 0) {
      throw new Error(INVALID);
    }
    paths.add(item.path.toLowerCase());
    if (Object.hasOwn(item, "frame")) {
      const original = catalog.get(item.frame);
      if (data.version !== 2 || !original || original.path !== item.path) throw new Error(INVALID);
      return { ...original, name: item.name, favorite: item.favorite };
    }
    return { path: item.path, name: item.name, favorite: item.favorite, ratio: item.ratio };
  });
}

function encodeIndex(photos) {
  // v1 remains byte-compatible for ordinary user albums. Older plugins must
  // fail closed rather than try to resolve a v2 atlas entry as a real file.
  const version = photos.some(item => item.frame != null) ? 2 : 1;
  return JSON.stringify({ kind: KIND, version, photos }, null, 2) + "\n";
}

function folderOf(plugin) {
  const folder = plugin.settings.sunPhotoFolder;
  if (folder == null || folder === "") return "";
  // A user may rename or move the entire directory within the Vault.
  if (typeof folder !== "string" || /[\\:%\u0000-\u001f]/.test(folder) ||
      folder.split("/").some((part) => !part.trim() || part.startsWith(".") || part.trim() !== part)) {
    throw new Error(INVALID);
  }
  const journal = plugin.settings.secureJournalFolder?.toLowerCase();
  if (journal && (folder.toLowerCase() === journal || folder.toLowerCase().startsWith(journal + "/"))) {
    throw new Error(INVALID);
  }
  return folder;
}

async function exists(vault, path) {
  if (vault.getAbstractFileByPath(path)) return true;
  return !!(vault.adapter && vault.adapter.exists && await vault.adapter.exists(path));
}

async function createPhotoFolder(plugin, initialPhotos) {
  const vault = plugin.app.vault;
  let folder = PHOTO_FOLDER;
  const journal = plugin.settings.secureJournalFolder?.toLowerCase();
  for (let suffix = 2; folder.toLowerCase() === journal || await exists(vault, folder); suffix++) {
    folder = PHOTO_FOLDER + " " + suffix;
  }
  if (folderOf(plugin)) throw new Error(NEWER);
  // Reserve the path before the first Vault event so module auto-discovery
  // can exclude it immediately. Do not adopt even an empty existing folder.
  plugin.settings.sunPhotoFolder = folder;
  try {
    await vault.createFolder(folder);
    const initial = encodeIndex(initialPhotos);
    await vault.create(folder + "/" + PHOTO_INDEX, initial);
    if (await vault.read(getIndexFile(vault, folder)) !== initial) throw new Error(INVALID);
    await plugin.persistSettings();
  } catch {
    plugin.settings.sunPhotoFolder = "";
    throw new Error(CREATE_FAILED);
  }
  return folder;
}

function getIndexFile(vault, folder) {
  const path = folder + "/" + PHOTO_INDEX;
  const file = vault.getAbstractFileByPath(path);
  if (!file || file.path !== path || Array.isArray(file.children)) throw new Error(INVALID);
  return file;
}

async function readPhoto(vault, file) {
  if (typeof vault.readBinary === "function") return vault.readBinary(file);
  if (typeof vault.adapter?.readBinary === "function") return vault.adapter.readBinary(file.path);
  throw new Error(BAD_COPY);
}

function bytesEqual(a, b) {
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  if (!left.length || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}

// Order is the order of the array. The index is the only mutable file. Removed
// and replaced items keep their Vault copies, including after the undo expires.
function createPhotoLibrary(plugin, samples = []) {
  const vault = plugin.app.vault;
  const catalog = sampleLibrary(samples);
  let folder = "";
  let indexText = "";
  let photos = [];

  async function load() {
    const next = folderOf(plugin);
    let text, parsed;
    if (next) {
      text = await vault.read(getIndexFile(vault, next));
      parsed = parsePhotoIndex(text, catalog);
    } else {
      const metadata = catalog.size ? (await plugin.readHostData?.())?.sunAlbumSamples : undefined;
      parsed = sampleRows(catalog, metadata);
      text = encodeIndex(parsed);
    }
    folder = next;
    indexText = text;
    photos = parsed;
  }

  function fileFor(path) {
    if (!folder || !validPath(path) || folderOf(plugin) !== folder) return null;
    const fullPath = folder + "/" + path;
    const file = vault.getAbstractFileByPath(fullPath);
    if (!file || file.path !== fullPath || Array.isArray(file.children)) return null;
    return file;
  }

  function resource(path) {
    // Atlas paths (even ones just removed) never fall through to disk. An
    // existing v1 album may legitimately have an explicitly linked namesake.
    if (/^sample-\d\d\.webp$/i.test(path) && !photos.some(p => p.frame == null && p.path === path)) return "";
    const file = fileFor(path);
    if (!file) return "";
    const url = vault.getResourcePath(file);
    return /^(app|capacitor|ionic|blob|file):|^https?:\/\/(?:localhost|127\.0\.0\.1)(?:[:/]|$)/i.test(url) ? url : "";
  }

  async function checkPreview() {
    const host = await plugin.readHostData();
    if (folderOf(plugin) || encodeIndex(sampleRows(catalog, host.sunAlbumSamples)) !== indexText) {
      throw new Error(NEWER);
    }
    return host;
  }

  async function commit(next) {
    const previous = indexText;
    if (!folder && catalog.size) {
      const host = await checkPreview();
      const old = host.sunAlbumSamples;
      const metadata = { version: 1, photos: next.map(({ frame, name, favorite }) => ({ frame, name, favorite })) };
      const parsed = sampleRows(catalog, metadata);
      host.sunAlbumSamples = metadata;
      try {
        await plugin.writeHostData();
      } catch {
        if (host.sunAlbumSamples === metadata) {
          if (old === undefined) delete host.sunAlbumSamples;
          else host.sunAlbumSamples = old;
        }
        throw new Error(BAD_INDEX);
      }
      photos = parsed;
      indexText = encodeIndex(parsed);
      return;
    }
    if (!folder || folderOf(plugin) !== folder) throw new Error(NEWER);
    const file = getIndexFile(vault, folder);
    const text = encodeIndex(next);
    parsePhotoIndex(text, catalog);
    // Re-check under Vault's read/modify/write lock. A second window or a
    // sync conflict must never silently roll back a newer index.
    try {
      await vault.process(file, (current) => {
        if (current !== previous || file.path !== folder + "/" + PHOTO_INDEX) throw new Error(NEWER);
        return text;
      });
      const saved = await vault.read(getIndexFile(vault, folder));
      if (saved !== text || folder !== folderOf(plugin)) throw new Error(BAD_INDEX);
      photos = parsePhotoIndex(saved, catalog);
      indexText = saved;
    } catch (error) {
      if (error.message === NEWER) throw error;
      throw new Error(BAD_INDEX);
    }
  }

  // Never scan the Vault or descend into subfolders. Only the explicitly
  // opened picker enumerates the album directory, without changing its index.
  function unlinked() {
    if (!folder) return [];
    if (folderOf(plugin) !== folder) throw new Error(NEWER);
    const dir = vault.getAbstractFileByPath(folder);
    if (dir?.path !== folder || !Array.isArray(dir.children)) throw new Error(INVALID);
    const linked = new Set(photos.map((p) => p.path.toLowerCase()));
    const candidates = [];
    for (const file of dir.children) {
      if (!file?.path?.startsWith(folder + "/")) continue;
      const path = file.path.slice(folder.length + 1);
      if (!validPath(path) || linked.has(path.toLowerCase()) || !fileFor(path)) continue;
      candidates.push(path);
    }
    return candidates;
  }

  async function relink(paths, measure, signal) {
    const allowed = new Set(unlinked());
    if (!Array.isArray(paths) || !paths.length || !paths.every((path) => allowed.delete(path))) {
      throw new Error(BAD_LINK);
    }
    const added = [];
    for (const path of paths) {
      const file = fileFor(path);
      if (!file || signal?.aborted) throw new Error(BAD_LINK);
      const bytes = await readPhoto(vault, file);
      const format = imageType(bytes);
      if (!format || format !== path.split(".").pop().toLowerCase().replace(/^jpg$/, "jpeg")) {
        throw new Error(BAD_LINK);
      }
      const ratio = await measure(bytes, "image/" + format);
      if (!Number.isFinite(ratio) || ratio <= 0 || !fileFor(path) || signal?.aborted) throw new Error(BAD_LINK);
      added.push({ path, name: photoName(path.replace(/\.[^.]+$/, "")), favorite: false, ratio });
    }
    await commit(added.concat(photos));
    return added.length;
  }

  async function copy(file, measure) {
    if (!file || typeof file.arrayBuffer !== "function") throw new Error("请选择本地图片。");
    const bytes = await file.arrayBuffer();
    const format = imageType(bytes);
    if (!format) throw new Error("不支持的图片格式。");
    const ratio = await measure(bytes, "image/" + format);
    if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("图片无法解码。");
    if (!folder) {
      if (catalog.size) await checkPreview();
      if (!folderOf(plugin)) await createPhotoFolder(plugin, photos);
      await load();
    }
    if (!folder || folderOf(plugin) !== folder) throw new Error(NEWER);
    const current = await vault.read(getIndexFile(vault, folder));
    if (current !== indexText) throw new Error(NEWER);
    for (let i = 0; i < 8; i++) {
      const path = createId("photo") + "." + format;
      const target = folder + "/" + path;
      if (await exists(vault, target)) continue;
      await vault.createBinary(target, bytes);
      try {
        const stored = fileFor(path);
        if (!stored || !bytesEqual(bytes, await readPhoto(vault, stored))) throw new Error(BAD_COPY);
      } catch {
        throw new Error(BAD_COPY);
      }
      return { path, name: photoName(file.name.replace(/\.[^.]+$/, "")), ratio, favorite: false };
    }
    throw new Error("无法分配照片文件名。");
  }

  async function importFiles(files, measure, { replace, progress, signal, keepSamples = false } = {}) {
    if (!indexText) await load();
    const firstImport = photos.length > 0 && photos.every(p => p.frame != null);
    const added = [];
    const failures = [];
    const batch = replace ? files.slice(0, 1) : files;
    if (replace && !photos.some((p) => p.path === replace)) throw new Error(NEWER);
    for (const file of batch) {
      if (signal && signal.aborted) break;
      if (progress) progress(added.length + failures.length + 1, batch.length);
      try {
        added.push(await copy(file, measure));
      } catch (error) {
        if ([INVALID, NEWER, CREATE_FAILED].includes(error.message)) throw error;
        failures.push(error);
      }
    }
    if (!added.length) {
      if (failures.length) throw failures.find((error) => error.message === BAD_COPY) || failures[0];
      return { added: [], skipped: 0 };
    }
    const next = replace
      ? photos.map((p) => p.path === replace ? { ...added[0], favorite: p.favorite } : p)
      : added.concat(firstImport && !keepSamples ? [] : photos);
    try {
      await commit(next);
    } catch {
      throw new Error("照片墙索引更新未能核验。已复制的文件保留在专用目录，请重新打开后检查，可从「添加照片」重新挂上。");
    }
    return { added, skipped: failures.length, failedVerification: failures.some((error) => error.message === BAD_COPY) };
  }

  async function edit(action, path, value) {
    const index = photos.findIndex((p) => p.path === path);
    if (index < 0) throw new Error(NEWER);
    const item = photos[index];
    const next = photos.slice();
    if (action === "favorite") next[index] = { ...item, favorite: !item.favorite };
    else if (action === "rename") next[index] = { ...item, name: photoName(value) };
    else if (action === "remove") next.splice(index, 1);
    else if (action === "swap") {
      const target = photos.findIndex((p) => p.path === value);
      if (target < 0) throw new Error(NEWER);
      [next[index], next[target]] = [next[target], next[index]];
    } else throw new Error("未知照片操作。");
    await commit(next);
    if (action === "remove") {
      const from = folder;
      return queued(plugin, async () => {
        if (folder !== from) throw new Error(NEWER);
        const restored = photos.slice();
        restored.splice(index, 0, item);
        await commit(restored);
      });
    }
    if (action === "swap") return queued(plugin, () => edit("swap", path, value));
  }

  async function hideSamples() {
    const before = photos;
    const real = photos.filter(item => item.frame == null);
    if (real.length === before.length) return null;
    await commit(real);
    const saved = indexText;
    const from = folder;
    return queued(plugin, async () => {
      if (folder !== from || saved !== indexText) throw new Error(NEWER);
      await commit(before);
    });
  }

  return {
    load: queued(plugin, load), resource, unlinked,
    importFiles: queued(plugin, importFiles), relink: queued(plugin, relink),
    edit: queued(plugin, edit), hideSamples: queued(plugin, hideSamples),
    get photos() { return photos; }
  };
}

module.exports = { PHOTO_FOLDER, PHOTO_INDEX, FORMATS, imageType, createPhotoLibrary, parsePhotoIndex };
