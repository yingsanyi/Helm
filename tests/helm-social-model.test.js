const test = require("node:test");
const assert = require("node:assert/strict");
const {
  EMPTY, allowedRoot, changesBetween, serialize, parseRevision, materialize, SocialStore
} = require("../src/helm-social-model.js");

const base = "项目/社媒";
const records = base + "/运营记录";
const at = "2026-02-14T02:00:00.000Z";

function fixture() {
  const nodes = new Map([["", { name: "", path: "", children: [] }]]);
  const writes = [];
  function put(path, text) {
    const parts = path.split("/");
    const name = parts.pop();
    const parent = nodes.get(parts.join("/"));
    assert.ok(parent && !nodes.has(path), "never overwrite an existing file");
    const node = { name, path, ...(text === undefined ? { children: [] } :
      { extension: "md", text, stat: { mtime: 1, size: Buffer.byteLength(text) } }) };
    nodes.set(path, node);
    parent.children.push(node);
    return node;
  }
  const vault = {
    configDir: "Config",
    getAbstractFileByPath: (path) => nodes.get(path),
    createFolder: async (path) => put(path),
    create: async (path, text) => {
      const file = put(path, text);
      writes.push(file);
      return file;
    },
    read: async (file) => file.text
  };
  const settings = {
    hiddenModuleFolders: ["隐藏"], secureJournalFolder: "隐私/日记", sunPhotoFolder: "相册",
    privacy: { excludedFolders: ["个人"] }
  };
  const plugin = {
    app: { vault }, settings, persistSettings: async () => {},
    getPrivacyExcludedFolders: () => [...settings.privacy.excludedFolders, settings.secureJournalFolder, settings.sunPhotoFolder]
  };
  const store = new SocialStore(plugin);
  const add = (rev) => put(records + "/" + rev.id + ".md", serialize(rev));
  return { store, vault, settings, plugin, put, add, writes, nodes };
}

const op = (key, value, ...parents) => ({ key, id: value.id, parents, value });
const event = (id, ...changes) => ({ id, schema: 1, at, changes });
const brand = (name, ...parents) => op("brands", { id: "b", name }, ...parents);
const work = (body, ...parents) => op("works", { id: "w", title: "演示", brandId: "b", body }, ...parents);
const initial = () => event("hs-base", brand("机构"), work("原稿"));

test("revision round-trips Windows line endings without losing the original text or privacy markers", () => {
  const rev = event("hs-win", work("标题\r\n首段\r\n~~~json\r\n{}\r\n~~~\r\n尾段"));
  const file = { name: "hs-win.md" };
  const md = serialize(rev);
  assert.match(md, /^---\nhelm_social: 1\nhelm_ai: false\nhelm_private: true\n---/);
  assert.deepEqual(parseRevision(md, file), rev);
  assert.deepEqual(parseRevision(md.replace(/\r?\n/g, "\r\n"), file), rev);
});

test("checks the filename, human-readable block, schema, record IDs and parent references on read", () => {
  const rev = initial(), file = { name: rev.id + ".md" };
  const good = serialize(rev);
  assert.deepEqual(parseRevision(good, file), rev);
  assert.throws(() => parseRevision(good, { name: "hs-copy.md" }));
  assert.throws(() => parseRevision(good.replace("# 机构", "# 新名字"), file));
  assert.throws(() => parseRevision(good.slice(0, -5), file));
  assert.throws(() => parseRevision(serialize({ ...rev, schema: 2 }), file));
  assert.throws(() => parseRevision(serialize(event(rev.id, brand("机构", rev.id))), file));
  assert.throws(() => parseRevision(serialize(event(rev.id, brand("机构"), brand("重复"))), file));
  assert.throws(() => parseRevision(serialize(event(rev.id, { ...brand("机构"), id: "different" })), file));
  assert.throws(() => parseRevision(serialize(event(rev.id, op("works", { id: "w", brandId: "b", assetPaths: ["../x"] }))), file));
});

test("separate edits merge in any sync order, equivalent branches coalesce and later edits keep both parents", () => {
  const mac = event("hs-mac", brand("课程", "hs-base"));
  const win = event("hs-win", work("终稿", "hs-base"));
  const same = event("hs-other", work("终稿", "hs-base"));
  for (const revisions of [[initial(), mac, win, same], [same, win, mac, initial()]]) {
    const { state, heads, conflicts } = materialize(revisions);
    assert.equal(conflicts.length, 0);
    assert.equal(state.brands[0].name, "课程");
    assert.equal(state.works[0].body, "终稿");
    const next = structuredClone(state);
    next.works[0].body = "新版本";
    assert.deepEqual(changesBetween(state, next, heads), [work("新版本", "hs-other", "hs-win")]);
    assert.deepEqual(changesBetween(state, state, heads), []);
  }
  assert.throws(() => materialize([win]), /历史版本/);
  assert.throws(() => materialize([mac, event("hs-base", work("other item"))]), /历史版本/);
  assert.throws(() => materialize([event("x", brand("a", "y")), event("y", brand("b", "x"))]));
});

test("rejects duplicate IDs and broken brand, account, work and publication references before persisting", () => {
  const state = materialize([initial()]).state;
  state.brands.push({ id: "other", name: "其他" });
  state.accounts.push({ id: "a", name: "科普号", platform: "抖音", brandId: "b" });
  state.publications.push({ id: "p", brandId: "b", workId: "w", accountId: "a", status: "published", platform: "抖音" });
  const valid = { id: "m", brandId: "b", accountId: "a", publicationId: "p", value: 0, day: "2026-02-12",
    metric: "播放量", mode: "total", source: "manual", batchId: "batch", createdAt: at };
  state.metrics.push(valid);
  assert.equal(changesBetween(EMPTY(), state, new Map()).length, 6);
  for (const update of [
    (s) => s.accounts.push({ ...s.accounts[0] }),
    (s) => { s.accounts[0].brandId = "other"; },
    (s) => { s.works[0].brandId = "other"; },
    (s) => { s.publications[0].status = "invalid"; },
    (s) => { s.metrics[0].publicationId = "other"; },
    (s) => { s.metrics[0].value = -1; },
    (s) => { s.metrics[0].accountId = "other"; }
  ]) {
    const next = structuredClone(state);
    update(next);
    assert.throws(() => changesBetween(state, next, new Map()));
  }
});

test("refuses protected or occupied directories and rolls back binding on settings failure", async () => {
  const { store, plugin, nodes, put, settings } = fixture();
  for (const path of ["", "../outside", ".obsidian", "Config/插件", "隐藏/运营", "隐私", "个人/运营", "相册", "CON"]) {
    assert.equal(allowedRoot(plugin, path), false, path);
    await assert.rejects(store.bind(path));
  }
  assert.equal(nodes.size, 1);
  put("占用", "手记");
  await assert.rejects(store.bind("占用"), /占用/);
  assert.equal(nodes.get("占用").text, "手记");
  await store.bind(base);
  plugin.persistSettings = async () => { throw new Error("保存失败"); };
  await assert.rejects(store.bind("其他位置"), /保存失败/);
  assert.equal(settings.socialFolder, base);
  assert.equal(store.path, base);
  assert.ok(store.ready);
});

test("does not create or read the private records subdirectory even if its parent is allowed", async () => {
  const { settings, store, nodes } = fixture();
  settings.privacy.excludedFolders.push(records);
  await assert.rejects(store.bind(base));
  assert.equal(nodes.has(records), false);
});

test("appends history once per change, rejects stale writes from another pane and recovers queued writes", async () => {
  const { store, plugin, writes, put } = fixture();
  await store.bind(base);
  put(records + "/个人笔记.md", "不参与版本解析");
  const seen = store.state;
  const first = store.write((data) => { data.brands.push({ id: "b", name: "机构" }); }, seen);
  const stale = store.write((data) => { data.brands.push({ id: "x", name: "另一个" }); }, seen);
  await first;
  await assert.rejects(stale, /变化|保存/);
  assert.equal(await store.isFresh(seen), false);
  assert.equal(await store.isFresh(store.state), true);
  await store.write(() => {});
  await assert.rejects(store.write(async () => {}), /异步/);
  await assert.rejects(store.write((s) => { s.brands[0].name = "未保存"; throw new Error("取消"); }), /取消/);
  assert.equal(writes.length, 1);
  assert.equal(store.state.brands[0].name, "机构");
  await store.write((s) => { s.brands[0].name = "学校"; });
  assert.equal(writes.length, 2);
  assert.notEqual(writes[0].path, writes[1].path);
  assert.deepEqual(parseRevision(writes[1].text, writes[1]).changes[0].parents, [parseRevision(writes[0].text, writes[0]).id]);
  const reloaded = new SocialStore(plugin);
  await reloaded.refresh();
  assert.deepEqual(reloaded.state, store.state);
  store.destroy();
  await assert.rejects(store.refresh(), /关闭/);
});

test("external sync and loss of write permissions invalidate pending edits", async () => {
  const { store, settings, writes, add } = fixture();
  await store.bind(base);
  add(initial());
  await store.refresh();
  const seen = store.state;
  add(event("hs-other", work("同步稿", "hs-base")));
  await assert.rejects(store.write((s) => { s.works[0].body = "覆盖"; }, seen), /变化|保存/);
  assert.equal(store.state.works[0].body, "同步稿");
  settings.privacy.excludedFolders.push(base);
  assert.equal(await store.isFresh(store.state), false);
  await assert.rejects(store.write(() => {}), /隐私保护|不可用/);
  assert.equal(writes.length, 0);
});

test("missing parents and corrupted records block writes until repaired without discarding the previous state", async () => {
  const { store, add, writes } = fixture();
  await store.bind(base);
  const file = add(event("hs-win", work("终稿", "hs-base")));
  await assert.rejects(store.refresh(), /历史版本/);
  assert.equal(store.ready, false);
  add(initial());
  await store.refresh();
  assert.equal(store.ready, true);
  const previous = store.state;
  file.text = "损坏";
  file.stat.mtime++;
  await assert.rejects(store.write(() => {}), /格式异常/);
  assert.equal(store.ready, false);
  assert.equal(store.state, previous);
  assert.equal(store.state.works[0].body, "终稿");
  assert.equal(writes.length, 0);
});

test("conflict resolution preserves both branches and can resolve two independent conflicts in sequence", async () => {
  const { store, add, writes } = fixture();
  await store.bind(base);
  add(initial());
  add(event("hs-mac", brand("Mac", "hs-base"), work("甲", "hs-base")));
  add(event("hs-win", brand("Win", "hs-base"), work("乙", "hs-base")));
  await store.refresh();
  assert.equal(store.conflicts.length, 2);
  assert.equal(store.ready, false);
  await assert.rejects(store.write(() => {}));
  const first = store.conflicts.find((c) => c.ref === "works/w");
  await store.resolve(first, first.versions.find((v) => v.rev === "hs-win"));
  assert.equal(store.conflicts.length, 1);
  assert.deepEqual(parseRevision(writes[0].text, writes[0]).changes[0].parents, ["hs-mac", "hs-win"]);
  await assert.rejects(store.resolve(first, first.versions[0]));
  const next = store.conflicts[0];
  await store.resolve(next, next.versions.find((v) => v.rev === "hs-mac"));
  assert.ok(store.ready);
  assert.equal(store.state.works[0].body, "乙");
  assert.equal(store.state.brands[0].name, "Mac");
});

test("a concurrent draft edit cannot resurrect revoked material sharing", async () => {
  const { store, add, writes } = fixture();
  await store.bind(base);
  const share = { id: "s", brandId: "b", targetBrandId: "c", workId: "w", title: "演示", revoked: false, body: "初稿" };
  add(event("hs-base", brand("机构"), op("brands", { id: "c", name: "合作" }), work("初稿"), op("shares", share)));
  add(event("hs-mac", op("shares", { ...share, revoked: true, body: "" }, "hs-base")));
  add(event("hs-win", op("shares", { ...share, body: "改写内容" }, "hs-base")));
  await store.refresh();
  const conflict = store.conflicts[0];
  await assert.rejects(store.resolve(conflict, conflict.versions.find((v) => v.rev === "hs-win")), /撤回/);
  assert.equal(writes.length, 0);
  await store.resolve(conflict, conflict.versions.find((v) => v.rev === "hs-mac"));
  assert.equal(store.state.shares[0].revoked, true);
  assert.equal(store.state.shares[0].body, "");
});

test("a lost write acknowledgement is recovered by scanning, without replaying the stale edit", async () => {
  const { store, vault, writes } = fixture();
  await store.bind(base);
  const start = store.state;
  const create = vault.create;
  vault.create = async (...args) => {
    await create(...args);
    throw new Error("写入结果待确认");
  };
  const addBrand = (s) => { s.brands.push({ id: "b", name: "课程" }); };
  await assert.rejects(store.write(addBrand, start), /待确认/);
  vault.create = create;
  await assert.rejects(store.write(addBrand, start), /变化|保存/);
  assert.equal(writes.length, 1);
  assert.deepEqual(store.state.brands, [{ id: "b", name: "课程" }]);
  assert.ok(store.ready);
});

test("an interrupted revision scan keeps the last valid state, and retries when the file returns", async () => {
  const { store, vault, add } = fixture();
  await store.bind(base);
  add(initial());
  await store.refresh();
  const ready = store.state;
  const read = vault.read;
  const second = add(event("hs-edit", work("修改稿", "hs-base")));
  vault.read = async (file) => {
    if (file === second) throw new Error("文件同步中");
    return read(file);
  };
  await assert.rejects(store.refresh(), /同步/);
  assert.equal(store.ready, false);
  assert.equal(store.state, ready);
  vault.read = read;
  await store.refresh();
  assert.ok(store.ready);
  assert.equal(store.state.works[0].body, "修改稿");
});

test("a delete event invalidates an already loaded latest revision, even when its parents still exist", async (t) => {
  const { store, add, nodes, writes } = fixture();
  t.after(() => store.destroy());
  await store.bind(base);
  add(initial());
  const latest = event("hs-latest", work("已核对的新版本", "hs-base"));
  const file = add(latest);
  await store.refresh();
  const seen = store.state;
  assert.equal(await store.isFresh(seen), true);
  const siblings = nodes.get(records).children;
  siblings.splice(siblings.indexOf(file), 1);
  nodes.delete(file.path);
  store.changed(file);
  assert.equal(await store.isFresh(seen), false);
  await assert.rejects(store.write((s) => { s.works[0].body = "覆盖"; }, seen));
  assert.equal(writes.length, 0);
  const restored = add(latest);
  store.changed(restored);
  await store.refresh();
  assert.ok(store.ready);
  assert.equal(store.state.works[0].body, "已核对的新版本");
});
