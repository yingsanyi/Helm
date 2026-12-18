const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const {
  FOLDER_ENCRYPTED_EXT,
  NOTE_ENCRYPTED_EXT,
  bytesEqual,
  encryptedFilesInFolder,
  fingerprintBytes,
  originalPathForEncryptedFile,
  plaintextFilesInFolder,
  toArrayBuffer
} = require("../src/secure-folder.js");

function file(path) {
  return { path, extension: path.split(".").pop() };
}

test("enumerates every file recursively and separates Helm ciphertexts", () => {
  const app = { vault: { getFiles: () => [
    file("Vault/Notes/a.md"),
    file("Vault/Notes/sub/image.png"),
    file("Vault/Notes/sub/report.pdf"),
    file("Vault/Notes/old.md.helm-enc"),
    file("Vault/Notes/sub/image.png.helm-file-enc"),
    file("Vault/Elsewhere/skip.txt")
  ] } };
  assert.deepEqual(plaintextFilesInFolder(app, "Vault/Notes").map((item) => item.path), [
    "Vault/Notes/a.md",
    "Vault/Notes/sub/image.png",
    "Vault/Notes/sub/report.pdf"
  ]);
  assert.deepEqual(encryptedFilesInFolder(app, "Vault/Notes").map((item) => item.path), [
    "Vault/Notes/old.md.helm-enc",
    "Vault/Notes/sub/image.png.helm-file-enc"
  ]);
});

test("restores original paths for note and folder ciphertext extensions", () => {
  assert.equal(originalPathForEncryptedFile("Notes/private.md.helm-enc"), "Notes/private.md");
  assert.equal(originalPathForEncryptedFile("Notes/sub/photo.PNG.helm-file-enc"), "Notes/sub/photo.PNG");
  assert.throws(() => originalPathForEncryptedFile("Notes/photo.png"), /不是 Helm 加密文件/);
  assert.equal(FOLDER_ENCRYPTED_EXT, "helm-file-enc");
  assert.equal(NOTE_ENCRYPTED_EXT, "helm-enc");
});

test("compares typed array views and creates exact-sized buffers", () => {
  const backing = Uint8Array.from([99, 1, 2, 3, 88]);
  const view = backing.subarray(1, 4);
  assert.equal(bytesEqual(view, Uint8Array.from([1, 2, 3])), true);
  assert.equal(bytesEqual(view, Uint8Array.from([1, 2, 4])), false);
  assert.deepEqual(new Uint8Array(toArrayBuffer(view)), Uint8Array.from([1, 2, 3]));
});

test("fingerprints bytes for source-change checks", async () => {
  const left = await fingerprintBytes(Uint8Array.from([1, 2, 3]), webcrypto);
  const right = await fingerprintBytes(Uint8Array.from([1, 2, 4]), webcrypto);
  assert.match(left, /^[a-f0-9]{64}$/);
  assert.notEqual(left, right);
});
