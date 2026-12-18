const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const {
  WORKSPACE_FORMAT,
  decryptWorkspace,
  encryptWorkspace,
  normalizeWorkspacePath,
  packWorkspace,
  unlockWorkspace,
  unpackWorkspace
} = require("../src/secure-workspace.js");

const cryptoOptions = { crypto: webcrypto, iterations: 100000 };

function bytes(value) {
  return new TextEncoder().encode(value);
}

test("packs a directory into one portable workspace payload", () => {
  const payload = packWorkspace([
    { path: "子目录/记录.md", bytes: bytes("# 私密记录\n") },
    { path: "image.bin", bytes: Uint8Array.from([0, 1, 2, 255]) }
  ], { name: "Synthetic Vault" });
  assert.match(new TextDecoder().decode(payload), new RegExp("^" + WORKSPACE_FORMAT));
  const workspace = unpackWorkspace(payload);
  assert.equal(workspace.name, "Synthetic Vault");
  assert.deepEqual(workspace.entries.map((entry) => entry.path), ["子目录/记录.md", "image.bin"]);
  assert.equal(new TextDecoder().decode(workspace.entries[0].bytes), "# 私密记录\n");
  assert.deepEqual(Array.from(workspace.entries[1].bytes), [0, 1, 2, 255]);
});

test("rejects traversal, absolute, and duplicate paths", () => {
  assert.throws(() => normalizeWorkspacePath("../secret.md"), /不安全/);
  assert.throws(() => normalizeWorkspacePath("/rooted.md"), /不安全/);
  assert.throws(() => normalizeWorkspacePath("C:/secret.md"), /不安全/);
  assert.throws(() => packWorkspace([
    { path: "A.md", bytes: bytes("a") },
    { path: "a.md", bytes: bytes("b") }
  ]), /重复路径/);
});

test("encrypts a whole synthetic directory as one authenticated container", async () => {
  const entries = [
    { path: "Inbox/alpha.md", bytes: bytes("alpha") },
    { path: "Assets/icon.bin", bytes: Uint8Array.from([5, 4, 3, 2, 1]) }
  ];
  const envelope = await encryptWorkspace(entries, "folder key 🔐", {
    ...cryptoOptions,
    metadata: { name: "Synthetic Vault" }
  });
  assert.match(envelope, /^HELM-ENCRYPTED\/1\n/);
  assert.equal(envelope.includes("Inbox/alpha.md"), false);
  assert.equal(envelope.includes("alpha"), false);
  const workspace = await decryptWorkspace(envelope, "folder key 🔐", cryptoOptions);
  const image = workspace.entries.find((entry) => entry.path === "Assets/icon.bin");
  const note = workspace.entries.find((entry) => entry.path === "Inbox/alpha.md");
  assert.ok(image);
  assert.ok(note);
  assert.deepEqual(Array.from(image.bytes), [5, 4, 3, 2, 1]);
  assert.equal(new TextDecoder().decode(note.bytes), "alpha");
});

test("unlocks for in-memory browsing and re-encrypts with the same session key", async () => {
  const first = await encryptWorkspace([{ path: "note.md", bytes: bytes("before") }], "session key", cryptoOptions);
  const unlocked = await unlockWorkspace(first, "session key", { crypto: webcrypto });
  unlocked.entries[0].bytes.fill(0);
  unlocked.entries[0].bytes = bytes("after");
  const second = await require("../src/secure-workspace.js").encryptWorkspaceWithKey(
    unlocked.entries,
    unlocked.key,
    unlocked.metadata,
    webcrypto
  );
  assert.equal(new TextDecoder().decode((await decryptWorkspace(second, "session key", cryptoOptions)).entries[0].bytes), "after");
  assert.equal(unlocked.key.extractable, false);
});
