const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { encryptWorkspace } = require("../src/secure-workspace.js");
const { isAiExcludedSource } = require("../src/privacy-boundary.js");
const {
  InvestmentSession, availableIds, containerPath, withJournalLock, isReviewDue,
  emptyJournal, appendJournal, earliestReview, todayKey
} = require("../src/helm-investment-data.js");

const options = { crypto: webcrypto, iterations: 100000 };
const folder = "账本/理财";
const secret = "synthetic journal passphrase";
const date = "2027-02-17";
const snapshot = {
  type: "snapshot", item: { date, total: 14652.09, change: -2.4, balance: 8.2 }
};
const decision = {
  type: "decision", item: {
    date, title: "Synthetic example", judgment: "wait for results", reason: "sample thesis",
    observation: "synthetic only", mood: "curious", reviewDate: "2027-02-18"
  }
};

function review(index, status, nextDate = "") {
  return { type: "review", index, item: { date: "2027-02-18", text: "new information", status, nextDate } };
}

function fixture() {
  const files = new Map();
  const folders = new Set(["", folder, "备份"]);
  function directory(path) {
    if (!folders.has(path)) return null;
    const children = [...files.values()].filter(file => file.path.split("/").slice(0, -1).join("/") === path);
    return { path, children };
  }
  const vault = {
    getRoot() { return directory(""); },
    getFiles() { return [...files.values()]; },
    getAbstractFileByPath(path) { return files.get(path) || directory(path); },
    async create(path, contents) {
      assert.match(path, /^账本\/理财\/helm-[0-9a-f]{32}\.helm-workspace$/);
      assert.match(contents, /^HELM-ENCRYPTED\/1\n/);
      assert.ok(!files.has(path));
      const file = { path, contents };
      files.set(path, file);
      return file;
    },
    async read(file) { return file.contents; },
    async process(file, update) {
      const contents = update(file.contents);
      assert.match(contents, /^HELM-ENCRYPTED\/1\n/);
      file.contents = contents;
    }
  };
  const plugin = {
    app: { vault },
    settings: { folderBindings: { finance: folder } },
    moduleFolder(key) {
      assert.equal(key, "finance");
      const path = this.settings.folderBindings[key];
      return folders.has(path) ? path : null;
    },
    hostData: { existing: "unrelated" },
    async readHostData() { return this.hostData; },
    async writeHostData() { this.saved = JSON.stringify(this.hostData); }
  };
  return { plugin, vault, files, folders, session: () => new InvestmentSession(plugin, options) };
}

test("investment journal persists only a verified container, opaque ID and the earliest date", async () => {
  const { plugin, vault, session } = fixture();
  const first = session();
  await first.unlock(secret, "create");
  await first.save(snapshot);
  await first.save(decision);
  const [file] = vault.getFiles();
  assert.equal(vault.getFiles().length, 1);
  assert.ok(isAiExcludedSource(file.path));
  const id = availableIds(vault, folder)[0];
  assert.equal(file.path, folder + "/helm-" + id + ".helm-workspace");
  assert.deepEqual(availableIds(vault), []);
  assert.deepEqual(JSON.parse(plugin.saved), { existing: "unrelated", sunJournal: { id, nextReview: "2027-02-18" } });
  for (const text of [secret, "Synthetic example", "sample thesis", "14652.09", "curious", "2027-02-17"]) {
    assert.equal(file.contents.includes(text) || plugin.saved.includes(text), false);
  }
  assert.equal(first.state.key.extractable, false);
  const salt = first.state.metadata.salt;
  first.lock();
  assert.equal(first.state, null);
  assert.ok(salt.every(byte => !byte));
  await assert.rejects(first.save(snapshot), /锁定/);
  const reopened = session();
  await assert.rejects(reopened.unlock("wrong password"), /密码|损坏/);
  assert.equal(reopened.state, null);
  await reopened.unlock(secret);
  assert.deepEqual(reopened.state.book.snapshots, [snapshot.item]);
  assert.deepEqual(reopened.state.book.decisions[0], { ...decision.item, reviews: [] });
  reopened.lock();
});

test("creation requires a live folder, including when a queued binding change wins the race", async () => {
  const { plugin, vault, session } = fixture();
  const bindings = plugin.settings.folderBindings;
  for (const path of [undefined, "", "已移除"]) {
    bindings.finance = path;
    await assert.rejects(session().unlock(secret, "create"), /理财目录/);
  }
  bindings.finance = folder;
  const change = withJournalLock(vault, () => { bindings.finance = "备份"; });
  const creation = session().unlock(secret, "create");
  await change;
  await assert.rejects(creation, /理财目录/);
  assert.deepEqual(vault.getFiles(), []);
  assert.equal(plugin.hostData.sunJournal, undefined);
});

test("an old root journal can still be opened, updated and recovered without copying it", async () => {
  const { plugin, vault, files, session } = fixture();
  const initial = session();
  await initial.unlock(secret, "create");
  const { id, file } = initial.state;
  initial.lock();
  files.delete(file.path);
  file.path = containerPath(id);
  files.set(file.path, file);
  delete plugin.settings.folderBindings.finance;
  const legacy = session();
  await legacy.unlock(secret);
  await legacy.save(decision);
  legacy.lock();
  delete plugin.hostData.sunJournal;
  plugin.settings.folderBindings.finance = "";
  assert.deepEqual(availableIds(vault), [id]);
  const recovered = session();
  await recovered.unlock(secret, "recover", id);
  assert.deepEqual(recovered.state.book.decisions[0], { ...decision.item, reviews: [] });
  assert.deepEqual(plugin.hostData.sunJournal, { id, nextReview: decision.item.reviewDate });
  assert.deepEqual([...files.keys()], ["helm-" + id + ".helm-workspace"]);
  recovered.lock();
});

test("recovery is scoped to direct children and a missing binding never selects a root copy", async () => {
  const { plugin, vault, files, folders, session } = fixture();
  const initial = session();
  await initial.unlock(secret, "create");
  const { id, file } = initial.state;
  initial.lock();
  const other = "f".repeat(32);
  for (const path of [containerPath(id), containerPath(other), containerPath(other, "备份"),
    containerPath(other, folder + "/子目录"), containerPath(other, folder + "副本")]) {
    files.set(path, { path, contents: file.contents });
  }
  assert.deepEqual(availableIds(vault, folder), [id]);
  const read = vault.read;
  vault.read = async () => assert.fail("must not read outside the selected folder");
  files.delete(file.path);
  await assert.rejects(session().unlock(secret), /未找到/);
  delete plugin.hostData.sunJournal;
  await assert.rejects(session().unlock(secret, "recover", other), /未找到/);
  folders.delete(folder);
  await assert.rejects(session().unlock(secret, "recover", id), /理财目录/);
  assert.equal(plugin.hostData.sunJournal, undefined);
  folders.add(folder);
  files.set(file.path, file);
  vault.read = read;
  const recovered = session();
  await recovered.unlock(secret, "recover", id);
  assert.equal(recovered.state.file, file);
  await assert.rejects(session().unlock(secret, "recover", other), /已有投资手记/);
  recovered.lock();
});

test("a changed binding, moved file or replaced file stops an in-flight write", async () => {
  const { plugin, vault, files, session } = fixture();
  const journal = session();
  await journal.unlock(secret, "create");
  const { file, envelope, id } = journal.state;
  const process = vault.process;
  vault.process = (target, update) => {
    plugin.settings.folderBindings.finance = "备份";
    return process(target, update);
  };
  await assert.rejects(journal.save(decision), /理财目录/);
  plugin.settings.folderBindings.finance = folder;
  vault.process = process;
  const path = file.path;
  files.set(path, { ...file });
  await assert.rejects(journal.save(decision), /手记位置/);
  files.delete(path);
  file.path = containerPath(id, "备份");
  files.set(file.path, file);
  await assert.rejects(journal.save(decision), /手记位置/);
  assert.equal(file.contents, envelope);
  assert.deepEqual(plugin.hostData.sunJournal, { id });
  journal.lock();
});

test("overdue decisions share one local reminder and append reviews without changing the thesis", async () => {
  const { plugin, session } = fixture();
  const journal = session();
  await journal.unlock(secret, "create");
  assert.equal(isReviewDue(plugin), false);
  await journal.save(decision);
  await journal.save(decision);
  const original = journal.state.book;
  assert.equal(isReviewDue(plugin, new Date(2027, 1, 17, 23, 59)), false);
  assert.equal(isReviewDue(plugin, new Date(2027, 1, 18)), true);
  await journal.save(review(0, "defer", "2027-02-24"));
  assert.equal(isReviewDue(plugin, new Date(2027, 1, 19)), true);
  await journal.save(review(1, "done"));
  assert.equal(isReviewDue(plugin, new Date(2027, 1, 19)), false);
  assert.equal(plugin.hostData.sunJournal.nextReview, "2027-02-24");
  await journal.save(review(0, "continue", "2027-03-01"));
  await journal.save(review(0, "done"));
  assert.deepEqual(Object.keys(plugin.hostData.sunJournal), ["id"]);
  assert.equal(original.decisions[0].reviews.length, 0);
  journal.lock();
  const again = session();
  await again.unlock(secret);
  assert.equal(again.state.book.decisions[0].judgment, decision.item.judgment);
  assert.deepEqual(again.state.book.decisions[0].reviews.map(r => r.status), ["defer", "continue", "done"]);
  again.lock();
});

test("trend inputs reflect saved measurements only and invalid dates and amounts fail closed", () => {
  const empty = emptyJournal();
  assert.deepEqual(empty.snapshots, []);
  assert.equal(earliestReview(empty), "");
  assert.equal(todayKey(new Date(2028, 1, 29)), "2028-02-29");
  const initial = appendJournal(empty, snapshot);
  const earlier = { type: "snapshot", item: { date: "2027-02-01", total: 0, change: null, balance: null } };
  const sorted = appendJournal(initial, earlier);
  assert.deepEqual(sorted.snapshots, [earlier.item, snapshot.item]);
  assert.deepEqual(initial.snapshots, [snapshot.item]);
  for (const invalid of [{ total: Infinity }, { balance: NaN }, { total: "" }, { date: "2027-02-29" }]) {
    assert.throws(() => appendJournal(initial, { type: "snapshot", item: { ...snapshot.item, ...invalid } }));
  }
  const book = appendJournal(initial, decision);
  assert.throws(() => appendJournal(book, review(0, "defer", date)), /延期/);
  assert.throws(() => appendJournal(book, review(0, "done", date)), /日期/);
  assert.throws(() => appendJournal(book, review(5, "done")), /未找到/);
  assert.throws(() => appendJournal(book, { type: "decision", item: { ...decision.item, reason: " " } }));
});

test("two concurrent windows cannot create twice or overwrite a newer encrypted version", async () => {
  const { plugin, vault, session } = fixture();
  const a = session();
  const b = session();
  const results = await Promise.allSettled([a.unlock(secret, "create"), b.unlock(secret, "create")]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected"]);
  assert.equal(vault.getFiles().length, 1);
  await b.unlock(secret);
  await a.save(decision);
  const saved = vault.getFiles()[0].contents;
  await assert.rejects(b.save(snapshot), /其他窗口/);
  assert.equal(vault.getFiles()[0].contents, saved);
  assert.equal(plugin.hostData.sunJournal.nextReview, decision.item.reviewDate);
  assert.deepEqual(b.state.book, emptyJournal());
  a.lock();
  b.lock();
});

test("ciphertext failure never publishes a date and reminder failure heals on unlock", async () => {
  const { plugin, vault, session } = fixture();
  const journal = session();
  await journal.unlock(secret, "create");
  const write = plugin.writeHostData;
  const process = vault.process;
  vault.process = async () => { throw new Error("synthetic write failure"); };
  await assert.rejects(journal.save(decision), /write failure/);
  assert.deepEqual(journal.state.book, emptyJournal());
  assert.equal(plugin.hostData.sunJournal.nextReview, undefined);
  vault.process = process;
  await journal.save(decision);
  plugin.writeHostData = async () => { throw new Error("simulated settings failure"); };
  await journal.save(review(0, "done"));
  assert.equal(journal.reminderSaved, false);
  assert.equal(plugin.hostData.sunJournal.nextReview, decision.item.reviewDate);
  journal.lock();
  plugin.writeHostData = write;
  const again = session();
  await again.unlock(secret);
  assert.equal(again.reminderSaved, true);
  assert.equal(plugin.hostData.sunJournal.nextReview, undefined);
  assert.equal(again.state.book.decisions[0].reviews.length, 1);
  again.lock();
});

test("failed initial association is recoverable and an ordinary encrypted workspace is rejected", async () => {
  const { plugin, vault, session } = fixture();
  const write = plugin.writeHostData;
  plugin.writeHostData = async () => { throw new Error("simulated settings failure"); };
  await assert.rejects(session().unlock(secret, "create"), /关联保存失败/);
  const [id] = availableIds(vault, folder);
  assert.ok(id);
  assert.equal(plugin.hostData.sunJournal, undefined);
  plugin.writeHostData = write;
  const ordinary = await encryptWorkspace([], secret, options);
  const otherId = "0".repeat(32);
  await vault.create(containerPath(otherId, folder), ordinary);
  await assert.rejects(session().unlock(secret, "recover", otherId), /不是投资手记/);
  assert.equal(plugin.hostData.sunJournal, undefined);
  const recovered = session();
  await recovered.unlock(secret, "recover", id);
  assert.deepEqual(plugin.hostData.sunJournal, { id });
  assert.equal(vault.getFiles()[1].contents, ordinary);
  recovered.lock();
});

test("locking during unlock or save cannot revive a closed session", async () => {
  const { plugin, vault, session } = fixture();
  const journal = session();
  await journal.unlock(secret, "create");
  const read = vault.read;
  vault.read = async file => {
    journal.lock();
    return read(file);
  };
  await journal.save(decision);
  assert.equal(journal.state, null);
  assert.equal(plugin.hostData.sunJournal.nextReview, decision.item.reviewDate);
  const reopening = session();
  vault.read = async file => {
    reopening.lock();
    return read(file);
  };
  await assert.rejects(reopening.unlock(secret), /锁定/);
  assert.equal(reopening.state, null);
});
