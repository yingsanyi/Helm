const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PHOTO_FOLDER,
  PHOTO_INDEX,
  createPhotoLibrary,
  imageType,
  parsePhotoIndex
} = require("../src/helm-photo-library.js");
const { layoutPrints } = require("../src/helm-photo-wall.js");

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

test("new directory avoids occupied names, duplicate inputs get distinct relative paths and survive reopening", async () => {
  const f = fixture();
  await f.vault.createFolder(PHOTO_FOLDER);
  await f.vault.create(PHOTO_FOLDER + " 2", "留在原地");
  const lib = createPhotoLibrary(f.plugin);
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
  const lib = createPhotoLibrary(f.plugin);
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
  const original = createPhotoLibrary(f.plugin);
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
  await assert.rejects(createPhotoLibrary(fresh.plugin).importFiles([photo("x.png"), photo("y.png")], measure), /未导入/);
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
  const lib = createPhotoLibrary(f.plugin);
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
  const lib = createPhotoLibrary(f.plugin);
  f.vault.process = async () => { throw new Error("sync conflict"); };
  await assert.rejects(lib.importFiles([photo("夜色.png")], measure), /保留在专用目录/);
  assert.equal(lib.photos.length, 0);
  assert.equal(parsePhotoIndex(f.index().text).length, 0);
  assert.equal([...f.files.values()].filter((entry) => entry.bytes).length, 1);
});

test("a binary read-back mismatch blocks indexing and is distinguished in mixed batches", async () => {
  const f = fixture();
  const lib = createPhotoLibrary(f.plugin);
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
  const lib = createPhotoLibrary(f.plugin);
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
  const lib = createPhotoLibrary(f.plugin);
  f.vault.read = async () => "";
  await assert.rejects(lib.importFiles([photo("山.png")], measure), /未能创建/);
  assert.equal(f.saved(), 0);
  assert.equal([...f.files.values()].filter((file) => file.bytes).length, 0);
});

test("a copy orphaned by index failure or manual removal can be explicitly rehung without another binary write", async () => {
  const f = fixture();
  const lib = createPhotoLibrary(f.plugin);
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
  const lib = createPhotoLibrary(f.plugin);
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
  const lib = createPhotoLibrary(f.plugin);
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

test("peg positions follow the same rope arc on phone, split view and desktop without overlap", () => {
  const photos = Array.from({ length: 25 }, (_, index) => ({ ratio: [1.8, .7, 1.3][index % 3] }));
  for (const [width, cols] of [[360, 2], [510, 3], [720, 4], [1000, 6], [1440, 6]]) {
    for (const fullscreen of [false, true]) {
      const layout = layoutPrints(width, 860, photos, fullscreen);
      assert.equal(layout.cols, cols);
      assert.equal(layout.strands.length, Math.ceil(photos.length / cols));
      for (const [i, row] of layout.strands.entries()) {
        for (const [j, print] of row.prints.entries()) {
          const t = (print.x - row.left) / row.span;
          assert.ok(Math.abs(print.y - 4 * row.sag * t * (1 - t)) < 1e-6);
          assert.ok(print.x - print.w / 2 > 0 && print.x + print.w / 2 < width);
          assert.ok(row.y + print.y + print.h < layout.height);
          const below = layout.strands[i + 1];
          if (below?.prints[j]) {
            assert.ok(row.y + print.y + print.h < below.y + below.prints[j].y - below.prints[j].h * .15);
          }
        }
      }
    }
  }
});
