const { createByteDecryptionSession, createByteEncryptionSession, encryptBytesWithKey, unlockBytes } = require("./local-crypto.js");
const { hasAsciiControl } = require("./dom-utils.js");

const WORKSPACE_FORMAT = "HELM-WORKSPACE/1";
const WORKSPACE_EXT = "helm-workspace";

// Keep container order stable when moving a workspace between system locales.
const compareWorkspacePaths = (left, right) => left.path.localeCompare(right.path, "zh-CN");

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error("工作区内容必须是二进制数据");
}

function bytesToBase64(bytes) {
  const source = toBytes(bytes);
  if (typeof btoa === "function") {
    let binary = "";
    for (let offset = 0; offset < source.length; offset += 0x8000) {
      binary += String.fromCharCode(...source.subarray(offset, Math.min(offset + 0x8000, source.length)));
    }
    return btoa(binary);
  }
  if (typeof Buffer !== "undefined") return Buffer.from(source).toString("base64");
  throw new Error("当前环境不支持工作区编码");
}

function base64ToBytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new Error("工作区内容格式无效");
  }
  if (typeof atob === "function") {
    try {
      const binary = atob(value);
      return Uint8Array.from(binary, (character) => character.charCodeAt(0));
    } catch (error) {
      throw new Error("工作区内容格式无效");
    }
  }
  if (typeof Buffer !== "undefined") {
    try {
      return Uint8Array.from(Buffer.from(value, "base64"));
    } catch (error) {
      throw new Error("工作区内容格式无效");
    }
  }
  throw new Error("当前环境不支持工作区解码");
}

function normalizeWorkspacePath(value) {
  const raw = String(value || "").replace(/\\/g, "/");
  if (!raw || raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) throw new Error("工作区内存在不安全的文件路径");
  const path = raw.replace(/\/+$/g, "");
  const parts = path.split("/");
  if (
    !path ||
    parts.some((part) => !part || part === "." || part === ".." || hasAsciiControl(part) || /[<>:"|?*]/.test(part))
  ) {
    throw new Error("工作区内存在不安全的文件路径");
  }
  return path;
}

function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object") throw new Error("工作区文件条目无效");
  const path = normalizeWorkspacePath(entry.path);
  const bytes = toBytes(entry.bytes);
  return { path, bytes: new Uint8Array(bytes) };
}

function packWorkspace(entries, metadata = {}) {
  if (!Array.isArray(entries)) throw new Error("工作区文件列表无效");
  const seen = new Set();
  const normalized = entries.map(normalizeEntry).sort(compareWorkspacePaths);
  for (const entry of normalized) {
    const key = entry.path.toLowerCase();
    if (seen.has(key)) throw new Error("工作区内存在重复路径：" + entry.path);
    seen.add(key);
  }
  const body = {
    version: 1,
    kind: "directory",
    name: typeof metadata.name === "string" ? metadata.name : "",
    sourcePath: typeof metadata.sourcePath === "string" ? metadata.sourcePath : "",
    entries: normalized.map((entry) => ({ path: entry.path, data: bytesToBase64(entry.bytes) }))
  };
  return new TextEncoder().encode(WORKSPACE_FORMAT + "\n" + JSON.stringify(body));
}

function unpackWorkspace(value) {
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(toBytes(value));
  } catch (error) {
    throw new Error("工作区内容不是有效的 UTF-8 数据");
  }
  const boundary = source.indexOf("\n");
  if (boundary < 0 || source.slice(0, boundary) !== WORKSPACE_FORMAT) {
    throw new Error("不支持的 Helm 工作区格式");
  }
  let body;
  try {
    body = JSON.parse(source.slice(boundary + 1));
  } catch (error) {
    throw new Error("工作区清单损坏");
  }
  if (!body || body.version !== 1 || body.kind !== "directory" || !Array.isArray(body.entries)) {
    throw new Error("工作区清单参数无效");
  }
  const seen = new Set();
  const entries = body.entries.map((entry) => {
    const path = normalizeWorkspacePath(entry && entry.path);
    const key = path.toLowerCase();
    if (seen.has(key)) throw new Error("工作区内存在重复路径：" + path);
    seen.add(key);
    const bytes = base64ToBytes(entry && entry.data);
    return { path, bytes };
  });
  return {
    version: 1,
    name: typeof body.name === "string" ? body.name : "",
    sourcePath: typeof body.sourcePath === "string" ? body.sourcePath : "",
    entries: entries.sort(compareWorkspacePaths)
  };
}

async function encryptWorkspace(entries, password, options = {}) {
  const session = await createByteEncryptionSession(password, options);
  let payload = null;
  try {
    payload = packWorkspace(entries, options.metadata || {});
    return await session.encryptBytes(payload);
  } finally {
    if (payload) payload.fill(0);
    session.clear();
  }
}

async function unlockWorkspace(envelope, password, options = {}) {
  const unlocked = await unlockBytes(envelope, password, options);
  try {
    const workspace = unpackWorkspace(unlocked.bytes);
    return {
      name: workspace.name,
      sourcePath: workspace.sourcePath,
      entries: workspace.entries,
      key: unlocked.key,
      metadata: unlocked.metadata
    };
  } finally {
    unlocked.bytes.fill(0);
  }
}

async function decryptWorkspace(envelope, password, options = {}) {
  const session = await createByteDecryptionSession(password, options);
  let payload = null;
  try {
    payload = await session.decryptBytes(envelope);
    return unpackWorkspace(payload);
  } finally {
    if (payload) payload.fill(0);
    session.clear();
  }
}

async function encryptWorkspaceWithKey(entries, key, metadata, provider, options = {}) {
  let payload = null;
  try {
    payload = packWorkspace(entries, options.metadata || {});
    return await encryptBytesWithKey(payload, key, metadata, provider);
  } finally {
    if (payload) payload.fill(0);
  }
}

module.exports = {
  WORKSPACE_EXT,
  WORKSPACE_FORMAT,
  base64ToBytes,
  bytesToBase64,
  decryptWorkspace,
  encryptWorkspace,
  encryptWorkspaceWithKey,
  normalizeWorkspacePath,
  packWorkspace,
  toBytes,
  unlockWorkspace,
  unpackWorkspace
};
