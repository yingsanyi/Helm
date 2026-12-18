const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { encryptWorkspace } = require("../src/secure-workspace.js");
const { isAiExcludedSource } = require("../src/privacy-boundary.js");
const {
  InvestmentSession, availableIds, isReviewDue, emptyJournal, appendJournal, earliestReview, todayKey
} = require("../src/helm-investment-data.js");

const options = { crypto: webcrypto, iterations: 100000 };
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
  const vault = {
    getFiles() { return [...files.values()]; },
    getAbstractFileByPath(path) { return files.get(path); },
    async create(path, contents) {
      assert.match(path, /^helm-[0-9a-f]{32}\.helm-workspace$/);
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
    hostData: { existing: "unrelated" },
    async readHostData() { return this.hostData; },
    async writeHostData() { this.saved = JSON.stringify(this.hostData); }
  };
  return { plugin, vault, session: () => new InvestmentSession(plugin, options) };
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
  const id = availableIds(vault)[0];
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
  const [id] = availableIds(vault);
  assert.ok(id);
  assert.equal(plugin.hostData.sunJournal, undefined);
  plugin.writeHostData = write;
  const ordinary = await encryptWorkspace([], secret, options);
  const otherId = "0".repeat(32);
  await vault.create("helm-" + otherId + ".helm-workspace", ordinary);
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
