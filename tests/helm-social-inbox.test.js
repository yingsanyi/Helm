const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { promises: fs, constants } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { ensureInbox, openInbox, readInbox } = require("../src/helm-social-inbox.js");

const hash = input => crypto.createHash("sha256").update(input).digest("hex");
const account = { id: "a", brandId: "b", active: true, identity: "demo", platform: "抖音" };

function context(base, row = account) {
  return {
    state: { accounts: [{ ...row }] }, brandId: row.brandId,
    app: { vault: { adapter: { getBasePath: () => base } } }
  };
}

async function collect(generator) {
  const result = [];
  for await (const item of generator) result.push(item);
  return result;
}

// The fake home and fake Vault are inside one newly created temporary tree.
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(tmpdir(), "helm-inbox-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const base = path.join(home, "Notes");
  await fs.mkdir(base);
  const ctx = context(base);
  const opened = [];
  const runtime = {
    platform: "darwin", home, path, constants, fs, hash,
    openPath: async folder => { opened.push(folder); return ""; }
  };
  return {
    ctx, runtime, opened,
    create: () => ensureInbox(ctx, account, runtime),
    scan: seen => collect(readInbox(ctx, account, seen, runtime))
  };
}

test("only explicit setup creates the report folder, never reads or copies unrelated files", async t => {
  const { ctx, runtime, opened, create, scan } = await fixture(t);
  await assert.rejects(scan(), /报表目录/);
  assert.deepEqual(await fs.readdir(runtime.home), ["Notes"]);
  const dir = await create();
  assert.match(dir, /Helm Social[\\/]Reports[\\/][a-f0-9]{64}$/);
  await openInbox(ctx, account, runtime);
  assert.deepEqual(opened, [dir]);
  for (const [name, body] of [["first.csv", "a,b"], ["second.CSV", "a,b"], ["metrics.tsv", "1\t2"],
    ["summary.XLS", "r"], ["log.xlsx", "s"], ["unrelated.txt", "secret"], [".hidden.csv", "secret"], ["~$lock.xlsx", "lock"]]) {
    await fs.writeFile(path.join(dir, name), body);
  }
  await fs.mkdir(path.join(dir, "archive"));
  await fs.writeFile(path.join(dir, "archive", "old.csv"), "secret");
  const first = await scan();
  assert.equal(first.length, 4);
  assert.deepEqual(new Set(first.map(row => row.digest)), new Set(["a,b", "1\t2", "r", "s"].map(hash)));
  for (const row of first) {
    assert.ok(row.bytes instanceof Uint8Array);
    assert.equal(hash(row.bytes), row.digest);
  }
  const seen = new Set(first.map(row => row.digest));
  assert.deepEqual(await scan(seen), []);
  await fs.writeFile(path.join(dir, "first.csv"), "a,b,c");
  const next = await scan(seen);
  assert.equal(next.length, 1);
  assert.equal(next[0].digest, hash("a,b,c"));
  assert.equal(seen.has(next[0].digest), false);
  assert.equal(await fs.readFile(path.join(dir, "second.CSV"), "utf8"), "a,b");
});

test("a fake Windows account cannot inject paths or reuse another identity's folder", async () => {
  const made = new Set();
  const runtime = {
    platform: "win32", path: path.win32, home: "C:\\mock", hash,
    fs: {
      async realpath(value) { return value; },
      async mkdir(value) { made.add(value); },
      async lstat(value) { return { isDirectory: () => made.has(value), isSymbolicLink: () => false }; }
    }
  };
  for (const base of ["", undefined, "relative", "C:\\mock", "C:\\mock\\AppData\\Local\\Helm Social\\Reports\\Notes"]) {
    await assert.rejects(ensureInbox(context(base), account, runtime), /报表目录/);
  }
  assert.equal(made.size, 0);
  const resolve = (changes = {}, vault = "D:\\mock-vault") => {
    const a = { ...account, ...changes };
    return ensureInbox(context(vault, a), a, runtime);
  };
  const paths = await Promise.all([
    resolve(), resolve({ identity: "../secret" }), resolve({ id: "D:\\custom" }),
    resolve({ platform: "小红书" }), resolve({ brandId: "elsewhere" }), resolve({}, "D:\\other")
  ]);
  assert.equal(new Set(paths).size, paths.length);
  for (const dir of paths) {
    assert.equal(path.win32.dirname(dir), "C:\\mock\\AppData\\Local\\Helm Social\\Reports");
    assert.match(path.win32.basename(dir), /^[0-9a-f]{64}$/);
  }
  const ctx = context("D:\\mock-vault");
  await assert.rejects(ensureInbox(ctx, { ...account, active: false }, runtime), /账号/);
  await assert.rejects(ensureInbox(ctx, { ...account, identity: "other" }, runtime), /账号/);
  await assert.rejects(ensureInbox({ ...ctx, brandId: "other" }, account, runtime), /账号/);
  await assert.rejects(ensureInbox(ctx, account, null), /桌面版/);
});

test("links, directory replacements, large files and interrupted writes fail closed", async t => {
  const { runtime, scan, create } = await fixture(t);
  const dir = await create();
  const source = path.join(runtime.home, "Notes", "test.txt");
  await fs.writeFile(source, "private-test-value");
  await fs.link(source, path.join(dir, "hard.csv"));
  if (process.platform !== "win32") await fs.symlink(source, path.join(dir, "alias.xls"));
  const large = path.join(dir, "large.xlsx");
  await fs.writeFile(large, "");
  await fs.truncate(large, 25 * 1024 * 1024 + 1);
  const changed = path.join(dir, "partial.tsv");
  await fs.writeFile(changed, "old");
  const opened = [];
  runtime.fs = {
    ...fs,
    async open(file, flags) {
      opened.push(file);
      if (file === changed) await fs.appendFile(file, " in progress");
      return fs.open(file, flags);
    }
  };
  const results = await scan();
  assert.equal(results.length, process.platform === "win32" ? 3 : 4);
  assert.ok(results.every(row => row.error && !row.bytes && !row.digest));
  assert.match(results.find(row => row.name === "large.xlsx").error, /25 MB/);
  assert.deepEqual(opened, [changed]);
  assert.equal(JSON.stringify(results).includes(runtime.home), false);
  assert.equal(await fs.readFile(source, "utf8"), "private-test-value");
  await fs.rename(dir, dir + "-old");
  await fs.symlink(path.join(runtime.home, "Notes"), dir, "junction");
  await assert.rejects(scan(), error => /报表目录/.test(error.message) && !error.message.includes(runtime.home));
  await assert.rejects(create(), /报表目录/);
});

test("already processed hashes do not exhaust the count budget and new rows remain resumable", async t => {
  const { create, scan } = await fixture(t);
  const dir = await create();
  const seen = new Set();
  for (let i = 0; i < 40; ++i) {
    const body = "value," + i;
    await fs.writeFile(path.join(dir, i + ".csv"), body);
    if (i > 0) seen.add(hash(body));
  }
  const pending = await scan(seen);
  assert.deepEqual(pending.map(row => row.name), ["0.csv"]);
  const first = await scan();
  assert.equal(first.length, 33);
  assert.match(first.at(-1).error, /32 个文件/);
  const more = await scan(new Set(first.filter(row => row.digest).map(row => row.digest)));
  assert.equal(more.length, 8);
});

test("identical snapshots on two filename dates both count, copies of the same day do not", async t => {
  const { create, scan } = await fixture(t);
  const dir = await create();
  for (const name of ["2026-03-10.csv", "2026-03-11.csv", "copy-20260310.csv"]) {
    await fs.writeFile(path.join(dir, name), "账号,粉丝数\n教学,120");
  }
  const first = await scan();
  assert.equal(first.length, 2);
  const seen = new Set(first.map(r => r.digest));
  assert.equal(seen.size, 2);
  assert.deepEqual(await scan(seen), []);
});
