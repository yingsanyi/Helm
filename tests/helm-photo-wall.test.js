const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PHOTO_FOLDER,
  PHOTO_INDEX,
  bindPhotoFolder,
  canBindPhotoFolder,
  createPhotoLibrary,
  imageType,
  parsePhotoIndex
} = require("../src/helm-photo-library.js");
const { template, samples: originals } = require("../src/helm-photo-art.js");

function fixture() {
  const files = new Map();
  let saved = 0;
  const create = (path, properties) => {
    assert.equal(files.has(path), false, "an existing entry must not be overwritten");
    const file = { path, ...properties };
    files.set(path, file);
    const parent = files.get(path.slice(0, path.lastIndexOf("/")));
    if (parent) parent.children.push(file);
    return file;
  };
  const vault = {
    getAbstractFileByPath: (path) => files.get(path),
    getResourcePath: (file) => "app://local/" + file.path,
    createFolder: async (path) => create(path, { children: [] }),
    create: async (path, text) => create(path, { text }),
    createBinary: async (path, bytes) => create(path, { bytes }),
    read: async (file) => file.text,
    readBinary: async (file) => file.bytes.slice(0),
    process: async (file, fn) => { file.text = fn(file.text); }
  };
  const plugin = { app: { vault }, settings: {}, persistSettings: async () => { saved++; } };
  const index = () => files.get(plugin.settings.sunPhotoFolder + "/" + PHOTO_INDEX);
  return { plugin, vault, files, index, saved: () => saved };
}

const measure = async () => 1.2;
const png = [137, 80, 78, 71, 13, 10, 26, 10];
const photo = (name, bytes = png) => ({ name, arrayBuffer: async () => new Uint8Array(bytes).buffer });

async function newAlbum(f, folder = PHOTO_FOLDER) {
  await bindPhotoFolder(f.plugin, { folder, create: true });
  return createPhotoLibrary(f.plugin);
}

const samples = Array.from({ length: 24 }, (_, frame) => ({
  path: "sample-" + String(frame + 1).padStart(2, "0") + ".webp",
  frame, name: "风景 " + frame, tags: "自然 景物", favorite: false, ratio: 1.25
}));

function previewFixture() {
  const f = fixture();
  f.plugin.choosePhotoFolder = async () => ({ folder: PHOTO_FOLDER, create: true });
  f.plugin.hostData = { existing: true };
  f.plugin.readHostData = async () => f.plugin.hostData;
  f.plugin.writeHostData = async () => { f.savedData = JSON.stringify(f.plugin.hostData); };
  f.album = () => createPhotoLibrary(f.plugin, samples);
  return f;
}

test("sample edits are serialized and persisted as metadata without touching Vault files", async () => {
  const f = previewFixture();
  f.plugin.app.vault = new Proxy({}, { get() { assert.fail("sample preview must not access Vault"); } });
  const lib = f.album();
  await lib.load();
  assert.deepEqual(lib.photos, samples);
  assert.equal(f.savedData, undefined);
  const [a, b] = lib.photos;
  assert.equal(lib.resource(a.path), "");
  const [, , undo] = await Promise.all([
    lib.edit("rename", a.path, "春日"), lib.edit("favorite", a.path), lib.edit("swap", a.path, b.path)
  ]);
  assert.deepEqual(lib.photos[1], { ...a, name: "春日", favorite: true });
  assert.equal(lib.photos[0].frame, 1);
  await undo();
  const undoRemove = await lib.edit("remove", a.path);
  assert.equal(lib.photos.length, 23);
  await undoRemove();
  assert.equal(lib.photos[0].frame, 0);
  assert.equal(samples[0].favorite, false);
  assert.doesNotMatch(f.savedData, /webp|ratio|tags|url|path/);
  assert.equal(JSON.parse(f.savedData).existing, true);
  const second = f.album();
  await second.load();
  assert.deepEqual(second.photos, lib.photos);
  const restore = await lib.hideSamples();
  await second.load();
  assert.deepEqual(second.photos, []);
  await restore();
  assert.equal(lib.photos.length, 24);
});

test("stale preview panes and failed metadata writes do not roll back newer sample changes", async () => {
  const f = previewFixture();
  const a = f.album(), b = f.album();
  await Promise.all([a.load(), b.load()]);
  const first = samples[0].path;
  await a.edit("favorite", first);
  await assert.rejects(b.edit("rename", first, "旧窗口"), /别处更新/);
  await assert.rejects(b.importFiles([photo("a.png")], measure), /别处更新/);
  f.plugin.writeHostData = async () => { throw new Error("synthetic persistence failure"); };
  await assert.rejects(a.hideSamples(), /未能核验/);
  assert.equal(a.photos.length, 24);
  await b.load();
  assert.equal(b.photos[0].favorite, true);
  assert.equal(f.files.size, 0);
});

test("first personal import removes preview photos, later loads never merge preview state into a real album", async () => {
  const f = previewFixture();
  const lib = f.album();
  await lib.load();
  await lib.edit("favorite", samples[0].path);
  await assert.rejects(lib.importFiles([photo("bad.png", [1])], measure), /格式/);
  assert.equal(lib.photos.length, 24);
  assert.equal(f.files.size, 0);
  assert.equal(await lib.requestFolder(), true);
  await lib.importFiles([photo("花.png")], measure);
  assert.equal(lib.photos.length, 1);
  assert.equal(lib.photos[0].name, "花");
  assert.deepEqual(parsePhotoIndex(f.index().text), lib.photos);
  assert.equal(await lib.hideSamples(), null);
  f.plugin.readHostData = () => assert.fail("a configured album must not read preview metadata");
  const reopened = f.album();
  await reopened.load();
  assert.deepEqual(reopened.photos, lib.photos);
  await reopened.edit("remove", reopened.photos[0].path);
  await reopened.load();
  assert.equal(reopened.photos.length, 0);
});

test("replacing a sample preserves the slot and favorites while hide/undo affects only atlas frames", async () => {
  const f = previewFixture();
  const lib = f.album();
  await lib.load();
  const replaced = samples[4].path;
  await lib.edit("favorite", replaced);
  await lib.edit("rename", samples[0].path, "夏天");
  await lib.requestFolder();
  await lib.importFiles([photo("海边.png")], measure, { replace: replaced });
  const real = lib.photos[4];
  assert.equal(real.frame, undefined);
  assert.equal(real.favorite, true);
  assert.equal(lib.photos[0].name, "夏天");
  assert.equal(lib.photos.length, 24);
  assert.equal(f.files.size, 3);
  const reopened = f.album();
  await reopened.load();
  assert.deepEqual(reopened.photos, lib.photos);
  const original = f.vault.getAbstractFileByPath;
  f.vault.getAbstractFileByPath = () => assert.fail("samples must never resolve to disk");
  assert.equal(reopened.resource(samples[0].path), "");
  f.vault.getAbstractFileByPath = original;
  const undo = await reopened.hideSamples();
  assert.deepEqual(reopened.photos, [real]);
  assert.deepEqual(parsePhotoIndex(f.index().text), [real]);
  await undo();
  assert.deepEqual(reopened.photos, lib.photos);
  assert.equal(f.files.size, 3);
});

test("a mixed index validates every atlas reference and refuses injected sample paths and duplicate frames", async () => {
  const f = previewFixture();
  const lib = f.album();
  await lib.load();
  f.plugin.hostData.sunAlbumSamples = { version: 1, photos: [
    { frame: 0, name: "风景", favorite: false, path: "../private.png", url: "file:///outside", tags: "spoofed" }
  ] };
  await lib.load();
  assert.deepEqual(lib.photos, [{ ...samples[0], name: "风景" }]);
  const entry = f.plugin.hostData.sunAlbumSamples.photos[0];
  f.plugin.hostData.sunAlbumSamples.photos.push(entry);
  await assert.rejects(lib.load(), /索引/);
  f.plugin.hostData.sunAlbumSamples.photos = [{ ...entry, frame: 24 }];
  await assert.rejects(lib.load(), /索引/);
  delete f.plugin.hostData.sunAlbumSamples;
  await lib.load();
  await lib.requestFolder();
  await lib.importFiles([photo("a.png")], measure, { keepSamples: true });
  assert.equal(lib.photos.length, 25);
  const valid = JSON.parse(f.index().text);
  const sample = valid.photos[1];
  for (const change of [{ frame: 24 }, { frame: "0" }, { frame: null }, { frame: 1 }, { path: "real.png" }]) {
    f.index().text = JSON.stringify({ ...valid, photos: [{ ...sample, ...change }] });
    await assert.rejects(lib.load(), /索引/);
  }
  assert.throws(() => createPhotoLibrary(f.plugin, [{ ...sample, path: "../outside.webp" }]), /索引/);
  assert.throws(() => parsePhotoIndex(JSON.stringify({ ...valid, version: 1 })), /索引/);
});

test("opening a blank photo wall and rejecting unsupported input never write to the Vault", async () => {
  const f = fixture();
  const lib = createPhotoLibrary(f.plugin);
  await lib.load();
  assert.deepEqual(lib.photos, []);
  await assert.rejects(lib.importFiles([photo("fake.jpg", [60, 115, 118, 103, 62])], measure), /格式/);
  await assert.rejects(lib.importFiles([photo("bad.png")], async () => 0), /解码/);
  assert.equal(f.saved(), 0);
  assert.equal(f.files.size, 0);
});

test("cancelled and dismissed photo pickers leave preview, default-named folders and settings untouched", async () => {
  const f = previewFixture();
  await f.vault.createFolder(PHOTO_FOLDER);
  const lib = f.album();
  await lib.load();
  f.plugin.choosePhotoFolder = async () => null;
  assert.equal(await lib.requestFolder(), false);
  const controller = new AbortController();
  f.plugin.choosePhotoFolder = async () => {
    controller.abort();
    return { folder: "Other", create: true };
  };
  assert.equal(await lib.requestFolder(controller.signal), false);
  await assert.rejects(lib.importFiles([photo("a.png")], measure), /尚未绑定/);
  assert.equal(lib.bound(), false);
  assert.deepEqual(lib.photos, samples);
  assert.deepEqual([...f.files.keys()], [PHOTO_FOLDER]);
  assert.equal(f.saved(), 0);
  assert.deepEqual(f.plugin.settings, {});
});

test("binding existing photos creates just an index and requires explicit relinking", async () => {
  const f = fixture();
  const folder = "Travel/Images";
  await f.vault.createFolder("Travel");
  await f.vault.createFolder(folder);
  const file = await f.vault.createBinary(folder + "/山.png", Uint8Array.from(png).buffer);
  await bindPhotoFolder(f.plugin, { folder, create: false });
  assert.equal(f.files.size, 4);
  const lib = createPhotoLibrary(f.plugin);
  await lib.load();
  assert.equal(lib.bound(), true);
  assert.deepEqual(lib.photos, []);
  assert.deepEqual(lib.unlinked(), ["山.png"]);
  await lib.relink(["山.png"], measure);
  const index = f.index();
  const saved = index.text;
  f.plugin.settings.sunPhotoFolder = "";
  const preview = createPhotoLibrary(f.plugin, samples);
  await preview.load();
  f.plugin.readHostData = async () => ({});
  f.plugin.choosePhotoFolder = async () => ({ folder, create: false });
  assert.equal(await preview.requestFolder(), true);
  assert.deepEqual(preview.photos, lib.photos);
  assert.equal(f.index(), index);
  assert.equal(index.text, saved);
  assert.equal(f.files.get(file.path), file);
});

test("new nested paths protect old albums, permit explicit return and roll back failed setting changes", async () => {
  const f = fixture();
  f.plugin.settings.privacy = { excludedFolders: ["禁止访问"], autoLockMinutes: 15 };
  const old = await newAlbum(f, "Old");
  await old.importFiles([photo("a.png")], measure);
  const index = f.index();
  const saved = index.text;
  const folder = "Projects/2026/Photos";
  const create = f.vault.createFolder;
  f.vault.createFolder = async (path) => {
    assert.equal(f.plugin.settings.sunPhotoFolder, folder);
    assert.deepEqual(f.plugin.settings.privacy.excludedFolders, ["禁止访问", "Old"]);
    return create(path);
  };
  await bindPhotoFolder(f.plugin, { folder, create: true });
  assert.ok(f.files.has("Projects"));
  assert.ok(f.files.has("Projects/2026"));
  assert.deepEqual(f.plugin.settings.photoFolderHistory, ["Old"]);
  assert.equal(f.plugin.settings.privacy.autoLockMinutes, 15);
  assert.equal(canBindPhotoFolder(f.plugin, "Old"), true);
  assert.equal(canBindPhotoFolder(f.plugin, "Old/Child"), false);
  assert.equal(old.bound(), false);
  await assert.rejects(old.importFiles([photo("b.png")], measure), /别处更新/);
  assert.deepEqual(parsePhotoIndex(f.index().text), []);
  const previous = JSON.parse(JSON.stringify(f.plugin.settings));
  const persist = f.plugin.persistSettings;
  f.plugin.persistSettings = async () => {
    assert.deepEqual(f.plugin.settings.photoFolderHistory, ["Old", folder]);
    assert.deepEqual(f.plugin.settings.privacy.excludedFolders, ["禁止访问", "Old", folder]);
    throw new Error("full");
  };
  await assert.rejects(bindPhotoFolder(f.plugin, { folder: "Old", create: false }), /未导入/);
  assert.deepEqual(f.plugin.settings, previous);
  f.plugin.persistSettings = persist;
  await bindPhotoFolder(f.plugin, { folder: "Old", create: false });
  assert.equal(f.index(), index);
  assert.equal(index.text, saved);
});

test("a private folder, protected ancestor, file or invalid index cannot be adopted or overwritten", async () => {
  const f = fixture();
  f.plugin.settings.secureJournalFolder = "Private/Journal";
  f.plugin.settings.privacy = { excludedFolders: ["NoAI"] };
  f.plugin.settings.folderBindings = { cards: "Cards" };
  f.vault.configDir = "Config";
  await f.vault.createFolder("NoAI");
  await f.vault.create("NoAI/" + PHOTO_INDEX, JSON.stringify({ kind: "helm-photo-wall", version: 1, photos: [] }));
  await f.vault.create("File", "");
  await f.vault.createFolder("Broken");
  const malformed = await f.vault.create("Broken/" + PHOTO_INDEX, "{");
  const before = [...f.files.keys()];
  for (const folder of ["", "/", "A/../B", ".obsidian", "Private", "private/journal/Photos",
    "Config/Photos", "NoAI", "NOAI/Photos", "A\\B"]) {
    assert.equal(canBindPhotoFolder(f.plugin, folder), false);
    for (const create of [true, false]) await assert.rejects(bindPhotoFolder(f.plugin, { folder, create }), /无法绑定/);
  }
  for (const folder of ["Missing", "File", "Broken"]) {
    await assert.rejects(bindPhotoFolder(f.plugin, { folder, create: false }), /索引/);
  }
  await assert.rejects(newAlbum(f, "Cards/Photos"), /无法绑定/);
  assert.equal(malformed.text, "{");
  assert.deepEqual([...f.files.keys()], before);
  assert.equal(f.saved(), 0);
});

test("missing configured directories and indexes need explicit recovery, stale pickers cannot change albums", async () => {
  const f = fixture();
  const lib = await newAlbum(f, "Album");
  await lib.load();
  f.files.delete("Album");
  assert.equal(lib.bound(), false);
  await assert.rejects(lib.load(), /索引/);
  await assert.rejects(lib.importFiles([photo("a.png")], measure), /索引/);
  assert.equal(f.files.has("Album"), false);
  f.plugin.choosePhotoFolder = async () => null;
  assert.equal(await lib.requestFolder(), false);
  assert.equal(f.plugin.settings.sunPhotoFolder, "Album");
  f.plugin.choosePhotoFolder = async () => ({ folder: "New", create: true });
  assert.equal(await lib.requestFolder(), true);
  assert.equal(lib.bound(), true);
  f.files.delete(f.index().path);
  assert.equal(lib.bound(), false);
  await assert.rejects(lib.load(), /索引/);
  assert.equal(f.index(), undefined);
  f.plugin.choosePhotoFolder = async () => {
    await bindPhotoFolder(f.plugin, { folder: "Third", create: true });
    return { folder: "Stale", create: true };
  };
  await assert.rejects(lib.requestFolder(), /别处更新/);
  assert.equal(f.plugin.settings.sunPhotoFolder, "Third");
  assert.equal(f.files.has("Stale"), false);
});

test("an unreadable or malformed index prompts recovery, a concurrent valid edit stays a conflict", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  await lib.load();
  assert.equal(await lib.canImport(), true);
  const index = f.index();
  const valid = index.text;
  index.text = "{";
  assert.equal(await lib.canImport(), false);
  await assert.rejects(bindPhotoFolder(f.plugin, { folder: PHOTO_FOLDER, create: false }), /索引不可用/);
  assert.equal(index.text, "{");
  index.text = valid + " ";
  assert.equal(await lib.canImport(), true);
  await assert.rejects(lib.importFiles([photo("新.png")], measure), /别处更新/);
  f.vault.read = async () => { throw new Error("permission denied"); };
  assert.equal(await lib.canImport(), false);
  await assert.rejects(lib.importFiles([photo("新.png")], measure), /读取权限/);
  assert.equal(f.files.size, 2);
  assert.equal(f.saved(), 1);
});

test("only the chosen name is created, duplicate inputs get distinct relative paths and survive reopening", async () => {
  const f = fixture();
  await f.vault.createFolder(PHOTO_FOLDER);
  await f.vault.create(PHOTO_FOLDER + " 2", "留在原地");
  await assert.rejects(newAlbum(f), /无法绑定/);
  await assert.rejects(newAlbum(f, PHOTO_FOLDER + " 2"), /无法绑定/);
  assert.equal(f.files.size, 2);
  const lib = await newAlbum(f, PHOTO_FOLDER + " 3");
  await lib.load();
  const imported = await lib.importFiles([
    photo("one/two/纪念.jpg"), photo("纪念.jpg"), photo("unsupported.png", [0])
  ], measure);
  assert.equal(imported.added.length, 2);
  assert.equal(imported.skipped, 1);
  assert.equal(f.plugin.settings.sunPhotoFolder, PHOTO_FOLDER + " 3");
  assert.equal(f.saved(), 1);
  assert.equal(f.files.get(PHOTO_FOLDER + " 2").text, "留在原地");
  assert.equal(f.files.size, 6);
  assert.doesNotMatch(f.index().text, /one|Helm|data:|app:|blob:|[\\/]/);
  const [a, b] = lib.photos;
  assert.equal(a.name, "纪念");
  assert.match(a.path, /^photo-[\w-]+\.png$/);
  assert.notEqual(a.path, b.path);
  assert.equal(lib.resource(a.path), "app://local/" + PHOTO_FOLDER + " 3/" + a.path);
  assert.equal(lib.resource("../" + a.path), "");
  f.vault.getResourcePath = () => "https://example.invalid/photo";
  assert.equal(lib.resource(a.path), "");
  const second = createPhotoLibrary(f.plugin);
  await second.load();
  assert.deepEqual(second.photos, lib.photos);
});

test("photo library stores order, display titles and favorites without mutating image copies", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  await lib.importFiles([photo("a.png"), photo("b.png")], measure);
  const [a, b] = lib.photos;
  const copy = f.files.get(PHOTO_FOLDER + "/" + a.path);
  await lib.edit("favorite", a.path);
  await lib.edit("rename", a.path, "晨光");
  const undoSwap = await lib.edit("swap", a.path, b.path);
  assert.deepEqual(lib.photos.map((p) => p.path), [b.path, a.path]);
  await undoSwap();
  const undoRemove = await lib.edit("remove", a.path);
  assert.deepEqual(lib.photos, [b]);
  assert.equal(f.files.get(copy.path), copy);
  await undoRemove();
  await lib.load();
  assert.deepEqual(lib.photos, [{ ...a, name: "晨光", favorite: true }, b]);
  await lib.importFiles([photo("替换.png")], measure, { replace: a.path });
  await lib.load();
  assert.equal(lib.photos[0].name, "替换");
  assert.equal(lib.photos[0].favorite, true);
  assert.notEqual(lib.photos[0].path, a.path);
  assert.deepEqual(lib.photos[1], b);
  assert.equal(f.files.get(copy.path), copy);
  assert.deepEqual([...new Uint8Array(copy.bytes)], png);
});

test("concurrent edits, missing index and failed persistence cannot overwrite or recreate existing data", async () => {
  const f = fixture();
  const original = await newAlbum(f);
  const other = createPhotoLibrary(f.plugin);
  await original.importFiles([photo("春.png")], measure);
  await other.load();
  const path = original.photos[0].path;
  await original.edit("favorite", path);
  await assert.rejects(other.edit("remove", path), /别处更新/);
  assert.deepEqual(parsePhotoIndex(f.index().text), original.photos);
  assert.equal(other.photos.length, 1);
  f.files.delete(f.index().path);
  await assert.rejects(original.load(), /索引不可用/);
  await assert.rejects(original.importFiles([photo("冬.png")], measure), /索引不可用/);
  assert.equal(f.files.size, 2);
  const fresh = fixture();
  fresh.plugin.persistSettings = async () => { throw new Error("full"); };
  await assert.rejects(newAlbum(fresh), /未导入/);
  assert.equal(fresh.plugin.settings.sunPhotoFolder, "");
  assert.equal([...fresh.files.values()].filter((file) => file.bytes).length, 0);
});

test("only supported raster signatures are admitted before the image decoder", () => {
  const ascii = (value) => Uint8Array.from(Buffer.from(value));
  assert.equal(imageType(new Uint8Array([255, 216, 255])), "jpeg");
  assert.equal(imageType(Uint8Array.from(png)), "png");
  assert.equal(imageType(ascii("RIFF1234WEBP")), "webp");
  assert.equal(imageType(ascii("GIF89a")), "gif");
  assert.equal(imageType(ascii("1234ftypavif")), "avif");
  assert.equal(imageType(ascii("1234ftypmif1____avif")), "avif");
  assert.equal(imageType(ascii("<svg>")), "");
});

test("a moved album keeps photos accessible via the relative index and cannot write to its old location", async () => {
  const f = fixture();
  f.plugin.settings.secureJournalFolder = PHOTO_FOLDER;
  await assert.rejects(newAlbum(f), /无法绑定/);
  const lib = await newAlbum(f, PHOTO_FOLDER + " 2");
  await lib.importFiles([photo("风".repeat(79) + " 景.png")], measure);
  assert.equal(lib.photos[0].name, "风".repeat(79));
  assert.equal(f.plugin.settings.sunPhotoFolder, PHOTO_FOLDER + " 2");
  const moved = "记忆/相册";
  for (const [path, entry] of Array.from(f.files)) {
    f.files.delete(path);
    entry.path = path.replace(f.plugin.settings.sunPhotoFolder, moved);
    f.files.set(entry.path, entry);
  }
  f.plugin.settings.sunPhotoFolder = moved;
  const { path } = lib.photos[0];
  assert.equal(lib.resource(path), "");
  await assert.rejects(lib.edit("remove", path), /别处更新/);
  await lib.load();
  assert.equal(lib.resource(path), "app://local/" + moved + "/" + path);
});

test("failed index writes do not report success or delete a copied photo", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  f.vault.process = async () => { throw new Error("sync conflict"); };
  await assert.rejects(lib.importFiles([photo("夜色.png")], measure), /保留在专用目录/);
  assert.equal(lib.photos.length, 0);
  assert.equal(parsePhotoIndex(f.index().text).length, 0);
  assert.equal([...f.files.values()].filter((entry) => entry.bytes).length, 1);
});

test("a binary read-back mismatch blocks indexing and is distinguished in mixed batches", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  let reads = 0;
  f.vault.readBinary = async (file) => {
    const copy = file.bytes.slice(0);
    if (++reads !== 2) new Uint8Array(copy)[4] ^= 1;
    return copy;
  };
  await assert.rejects(lib.importFiles([photo("夕阳.png")], measure), /副本未通过回读核验/);
  assert.deepEqual(parsePhotoIndex(f.index().text), []);
  const result = await lib.importFiles([photo("已验证.png"), photo("未验证.png")], measure);
  assert.equal(result.failedVerification, true);
  assert.equal(result.skipped, 1);
  assert.deepEqual(lib.photos.map((p) => p.name), ["已验证"]);
  assert.equal(lib.unlinked().length, 2);
});

test("a stale read after writing the index leaves the displayed list unchanged until a verified reload", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  await lib.importFiles([photo("山.png")], measure);
  const prior = f.index().text;
  f.vault.read = async () => prior;
  await assert.rejects(lib.edit("favorite", lib.photos[0].path), /未能核验/);
  assert.equal(lib.photos[0].favorite, false);
  f.vault.read = async (file) => file.text;
  await lib.load();
  assert.equal(lib.photos[0].favorite, true);
});

test("new index must round-trip before settings or photo data are written", async () => {
  const f = fixture();
  f.vault.read = async () => "";
  await assert.rejects(newAlbum(f), /未能创建/);
  assert.equal(f.saved(), 0);
  assert.equal([...f.files.values()].filter((file) => file.bytes).length, 0);
});

test("a copy orphaned by index failure or manual removal can be explicitly rehung without another binary write", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  const process = f.vault.process;
  f.vault.process = async () => { throw new Error("no write"); };
  await assert.rejects(lib.importFiles([photo("悬挂.png")], measure), /未能核验/);
  f.vault.process = process;
  f.vault.createBinary = () => assert.fail("relink must not copy the image");
  await lib.load();
  const [path] = lib.unlinked();
  assert.ok(path);
  assert.equal(await lib.relink([path], measure), 1);
  assert.deepEqual(lib.unlinked(), []);
  await assert.rejects(lib.relink([path], measure), /尚未挂上/);
  await lib.edit("remove", path);
  await lib.load();
  assert.deepEqual(lib.unlinked(), [path]);
  await lib.relink([path], measure);
  await lib.load();
  assert.equal(lib.photos[0].path, path);
  assert.equal(f.files.size, 3);
});

test("explicit relinking only inspects direct album children and validates image bytes before indexing", async () => {
  const f = fixture();
  f.vault.getFiles = () => assert.fail("never enumerate the Vault");
  const lib = await newAlbum(f);
  await lib.importFiles([photo("窗.png")], measure);
  const bytes = Uint8Array.from(png).buffer;
  const existing = await f.vault.createBinary(PHOTO_FOLDER + "/山水.PNG", bytes);
  const external = await f.vault.createBinary("other/外部.png", bytes);
  const folder = f.files.get(PHOTO_FOLDER);
  await f.vault.createFolder(PHOTO_FOLDER + "/sub");
  const nested = await f.vault.createBinary(PHOTO_FOLDER + "/sub/景色.png", bytes);
  folder.children.push(external, nested);
  await f.vault.createBinary(PHOTO_FOLDER + "/未知.svg", bytes);
  await f.vault.createBinary(PHOTO_FOLDER + "/.隐藏.png", bytes);
  assert.deepEqual(lib.unlinked(), ["山水.PNG"]);
  for (const path of ["../other/外部.png", "sub/景色.png", "未知.svg", "外部.png", "/tmp/a.png", "%2e%2e.png"]) {
    await assert.rejects(lib.relink([path], measure), /尚未挂上/);
  }
  await f.vault.createBinary(PHOTO_FOLDER + "/假.jpg", bytes);
  await assert.rejects(lib.relink(["山水.PNG", "假.jpg"], measure), /尚未挂上/);
  assert.equal(lib.photos.length, 1);
  await lib.relink(["山水.PNG"], measure);
  assert.equal(lib.photos[0].name, "山水");
  assert.equal(f.files.get(existing.path), existing);
  assert.equal(f.files.get(external.path), external);
});

test("index rejects foreign paths, duplicate entries, malformed data and private directory selection", async () => {
  const f = fixture();
  const lib = await newAlbum(f);
  await lib.importFiles([photo("冰.png")], measure);
  const valid = JSON.parse(f.index().text);
  const row = valid.photos[0];
  for (const path of ["vault/f.png", "../file.png", "photo-x.svg", "https://example.invalid/photo.png", "photo-12345678%2F.png"]) {
    assert.throws(() => parsePhotoIndex(JSON.stringify({ ...valid, photos: [{ ...row, path }] })), /索引/);
  }
  assert.throws(() => parsePhotoIndex(JSON.stringify({ ...valid, photos: [row, row] })), /索引/);
  assert.throws(() => parsePhotoIndex("{"), /索引/);
  assert.throws(() => parsePhotoIndex(JSON.stringify({ ...valid, version: 20 })), /索引/);
  const saved = f.index().text;
  f.plugin.settings.secureJournalFolder = "私密";
  f.vault.read = async () => assert.fail("invalid paths must not be read");
  for (const name of ["/usr", "../album", "a/../b", ".obsidian", "私密/相册", "file:///a", "a\\b"]) {
    f.plugin.settings.sunPhotoFolder = name;
    await assert.rejects(lib.load(), /索引/);
  }
  assert.equal(f.files.get(PHOTO_FOLDER + "/" + PHOTO_INDEX).text, saved);
});


test("original album keeps all 24 prints, the window controls and tags", () => {
  assert.equal(originals.length, 24);
  assert.equal(originals[0].name, "浪花拍岸");
  assert.equal(originals.at(-1).name, "港湾灯火");
  assert.equal(new Set(originals.map(p => p.frame)).size, 24);
  for (const key of ["wall", "prints", "ropes", "wind", "viewer", "focus", "helmBack", "query"]) assert.ok(template.includes('id="' + key + '"'));
  assert.doesNotMatch(template, /<script|<iframe|https?:\/\/(?!www\.w3\.org)/);
});
