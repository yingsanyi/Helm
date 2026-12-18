const NOTE_ENCRYPTED_EXT = "helm-enc";
const FOLDER_ENCRYPTED_EXT = "helm-file-enc";
const ENCRYPTED_EXTENSIONS = [FOLDER_ENCRYPTED_EXT, NOTE_ENCRYPTED_EXT];

function normalizePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function filesInFolder(app, folderPath) {
  const root = normalizePath(folderPath);
  if (!app || !app.vault || typeof app.vault.getFiles !== "function") return [];
  const prefix = root ? root + "/" : "";
  return app.vault.getFiles()
    .filter((file) => !prefix || String(file.path || "").replace(/\\/g, "/").startsWith(prefix))
    .sort((a, b) => String(a.path || "").localeCompare(String(b.path || "")));
}

function extensionOf(file) {
  return String(file && file.extension || "").toLowerCase();
}

function isHelmEncryptedFile(file) {
  return ENCRYPTED_EXTENSIONS.includes(extensionOf(file));
}

function plaintextFilesInFolder(app, folderPath) {
  return filesInFolder(app, folderPath).filter((file) => !isHelmEncryptedFile(file));
}

function encryptedFilesInFolder(app, folderPath) {
  return filesInFolder(app, folderPath).filter(isHelmEncryptedFile);
}

function originalPathForEncryptedFile(filePath) {
  const path = String(filePath || "");
  const lowerPath = path.toLowerCase();
  const extension = ENCRYPTED_EXTENSIONS.find((value) => lowerPath.endsWith("." + value));
  if (!extension) throw new Error("不是 Helm 加密文件");
  return path.slice(0, -(extension.length + 1));
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error("加密内容必须是二进制数据");
}

function bytesEqual(left, right) {
  const a = toBytes(left);
  const b = toBytes(right);
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

function toArrayBuffer(value) {
  const bytes = toBytes(value);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function fingerprintBytes(value, cryptoProvider) {
  const crypto = cryptoProvider || globalThis.crypto;
  if (!crypto || !crypto.subtle || typeof crypto.subtle.digest !== "function") {
    throw new Error("当前环境不支持安全校验，无法处理文件夹");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", toBytes(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parentPath(filePath) {
  const path = String(filePath || "").replace(/\\/g, "/");
  const separator = path.lastIndexOf("/");
  return separator < 0 ? "" : path.slice(0, separator);
}

module.exports = {
  ENCRYPTED_EXTENSIONS,
  FOLDER_ENCRYPTED_EXT,
  NOTE_ENCRYPTED_EXT,
  bytesEqual,
  encryptedFilesInFolder,
  filesInFolder,
  fingerprintBytes,
  isHelmEncryptedFile,
  normalizePath,
  originalPathForEncryptedFile,
  parentPath,
  plaintextFilesInFolder,
  toArrayBuffer,
  toBytes
};
