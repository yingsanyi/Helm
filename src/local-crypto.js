const FORMAT = "HELM-ENCRYPTED/1";
const AAD = new TextEncoder().encode(FORMAT);
const DEFAULT_ITERATIONS = 600000;
const MIN_ITERATIONS = 100000;
const MAX_ITERATIONS = 1000000;

function getCrypto(provider) {
  const value = provider || globalThis.crypto;
  if (!value || !value.subtle || typeof value.getRandomValues !== "function") {
    throw new Error("当前环境不支持 Web Crypto，无法安全加密");
  }
  return value;
}

function toBase64Url(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("加密文件格式无效");
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch (error) {
    throw new Error("加密文件格式无效");
  }
}

async function deriveKey(password, salt, iterations, usages, provider) {
  const crypto = getCrypto(provider);
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages
  );
}

function parseEnvelope(envelope) {
  const source = String(envelope || "");
  const boundary = source.indexOf("\n");
  if (boundary < 0 || source.slice(0, boundary) !== FORMAT) throw new Error("不支持的 Helm 加密文件格式");
  let header;
  try {
    header = JSON.parse(source.slice(boundary + 1));
  } catch (error) {
    throw new Error("加密文件头损坏");
  }
  if (
    !header || header.version !== 1 || header.cipher !== "AES-256-GCM" ||
    !header.kdf || header.kdf.name !== "PBKDF2" || header.kdf.hash !== "SHA-256" ||
    !Number.isInteger(header.kdf.iterations) || header.kdf.iterations < MIN_ITERATIONS || header.kdf.iterations > MAX_ITERATIONS
  ) {
    throw new Error("加密文件参数无效或不受支持");
  }
  const salt = fromBase64Url(header.salt);
  const iv = fromBase64Url(header.iv);
  const ciphertext = fromBase64Url(header.ciphertext);
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error("加密文件内容不完整");
  return { header, salt, iv, ciphertext };
}

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error("加密内容必须是二进制数据");
}

async function encryptBytesWithKey(plaintext, key, metadata, provider) {
  const crypto = getCrypto(provider);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
    key,
    asBytes(plaintext)
  );
  const header = {
    version: 1,
    cipher: "AES-256-GCM",
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: metadata.iterations },
    salt: toBase64Url(metadata.salt),
    iv: toBase64Url(iv),
    ciphertext: toBase64Url(new Uint8Array(ciphertext))
  };
  return FORMAT + "\n" + JSON.stringify(header);
}

async function encryptWithKey(plaintext, key, metadata, provider) {
  return encryptBytesWithKey(new TextEncoder().encode(String(plaintext)), key, metadata, provider);
}

async function createByteEncryptionSession(password, options = {}) {
  if (typeof password !== "string" || password.length === 0) throw new Error("请输入加密密码");
  const crypto = getCrypto(options.crypto);
  const iterations = options.iterations || DEFAULT_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) throw new Error("KDF 迭代次数超出安全范围");
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await deriveKey(password, salt, iterations, ["encrypt", "decrypt"], crypto);
  const metadata = { salt, iterations };
  let activeKey = key;
  return {
    async encryptBytes(plaintext) {
      if (!activeKey) throw new Error("加密会话已锁定");
      return encryptBytesWithKey(plaintext, activeKey, metadata, crypto);
    },
    async decryptBytes(envelope) {
      if (!activeKey) throw new Error("加密会话已锁定");
      const parsed = parseEnvelope(envelope);
      if (parsed.header.kdf.iterations !== iterations || toBase64Url(parsed.salt) !== toBase64Url(salt)) {
        throw new Error("密文不属于当前加密会话");
      }
      return decryptParsedBytes(parsed, activeKey, crypto);
    },
    clear() {
      activeKey = null;
      salt.fill(0);
    }
  };
}

async function createByteDecryptionSession(password, options = {}) {
  if (typeof password !== "string" || password.length === 0) throw new Error("请输入加密密码");
  const crypto = getCrypto(options.crypto);
  const keyCache = new Map();
  let passwordValue = password;
  return {
    async decryptBytes(envelope) {
      if (!passwordValue) throw new Error("解密会话已锁定");
      const parsed = parseEnvelope(envelope);
      const keyId = parsed.header.kdf.iterations + ":" + toBase64Url(parsed.salt);
      let keyPromise = keyCache.get(keyId);
      if (!keyPromise) {
        keyPromise = deriveKey(passwordValue, parsed.salt, parsed.header.kdf.iterations, ["encrypt", "decrypt"], crypto);
        keyCache.set(keyId, keyPromise);
      }
      return decryptParsedBytes(parsed, await keyPromise, crypto);
    },
    clear() {
      passwordValue = "";
      keyCache.clear();
    }
  };
}

async function encryptByteArrays(byteArrays, password, options = {}) {
  if (!Array.isArray(byteArrays)) throw new Error("加密内容格式无效");
  if (typeof password !== "string" || password.length === 0) throw new Error("请输入加密密码");
  const iterations = options.iterations || DEFAULT_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) throw new Error("KDF 迭代次数超出安全范围");
  if (!byteArrays.length) return [];
  const session = await createByteEncryptionSession(password, options);
  try {
    const envelopes = [];
    for (let index = 0; index < byteArrays.length; index += 1) {
      envelopes.push(await session.encryptBytes(byteArrays[index]));
      if (typeof options.onProgress === "function") options.onProgress(index + 1, byteArrays.length);
    }
    return envelopes;
  } finally {
    session.clear();
  }
}

async function encryptTexts(plaintexts, password, options = {}) {
  if (!Array.isArray(plaintexts)) throw new Error("加密内容格式无效");
  const encoder = new TextEncoder();
  return encryptByteArrays(plaintexts.map((text) => encoder.encode(String(text))), password, options);
}

async function encryptText(plaintext, password, options = {}) {
  return (await encryptTexts([plaintext], password, options))[0];
}

async function decryptParsedBytes(parsed, key, crypto) {
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: parsed.iv, additionalData: AAD, tagLength: 128 },
      key,
      parsed.ciphertext
    );
    return new Uint8Array(plaintext);
  } catch (error) {
    throw new Error("密码错误，或加密文件已损坏");
  }
}

async function unlockBytes(envelope, password, options = {}) {
  if (typeof password !== "string" || !password) throw new Error("请输入加密密码");
  const crypto = getCrypto(options.crypto);
  const parsed = parseEnvelope(envelope);
  const key = await deriveKey(password, parsed.salt, parsed.header.kdf.iterations, ["encrypt", "decrypt"], crypto);
  const bytes = await decryptParsedBytes(parsed, key, crypto);
  return { bytes, key, metadata: { salt: parsed.salt, iterations: parsed.header.kdf.iterations } };
}

async function decryptByteArrays(envelopes, password, options = {}) {
  if (!Array.isArray(envelopes)) throw new Error("加密内容格式无效");
  if (typeof password !== "string" || password.length === 0) throw new Error("请输入加密密码");
  if (!envelopes.length) return [];
  const session = await createByteDecryptionSession(password, options);
  try {
    const plaintexts = [];
    for (let index = 0; index < envelopes.length; index += 1) {
      plaintexts.push(await session.decryptBytes(envelopes[index]));
      if (typeof options.onProgress === "function") options.onProgress(index + 1, envelopes.length);
    }
    return plaintexts;
  } finally {
    session.clear();
  }
}

async function unlockText(envelope, password, options = {}) {
  const session = await unlockBytes(envelope, password, options);
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(session.bytes),
      key: session.key,
      metadata: session.metadata
    };
  } catch (error) {
    throw new Error("密码错误，或加密文件已损坏");
  }
}

async function decryptText(envelope, password, options = {}) {
  return (await unlockText(envelope, password, options)).text;
}

module.exports = { DEFAULT_ITERATIONS, FORMAT, createByteDecryptionSession, createByteEncryptionSession, decryptByteArrays, decryptText, encryptByteArrays, encryptBytesWithKey, encryptText, encryptTexts, encryptWithKey, parseEnvelope, unlockBytes, unlockText };

