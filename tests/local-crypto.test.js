const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { createByteDecryptionSession, createByteEncryptionSession, decryptByteArrays, decryptText, encryptByteArrays, encryptText, encryptTexts, encryptWithKey, parseEnvelope, unlockText } = require("../src/local-crypto.js");

const fast = { crypto: webcrypto, iterations: 100000 };

test("encrypts and decrypts Unicode note content with a portable authenticated envelope", async () => {
  const source = "# 私密日记\n\nUnicode 🔐\n";
  const envelope = await encryptText(source, "correct horse battery staple", fast);
  assert.match(envelope, /^HELM-ENCRYPTED\/1\n/);
  assert.equal(envelope.includes("私密日记"), false);
  assert.equal(await decryptText(envelope, "correct horse battery staple", { crypto: webcrypto }), source);
  assert.equal(parseEnvelope(envelope).header.cipher, "AES-256-GCM");
});

test("accepts short passwords and passwords containing any symbols or Unicode", async () => {
  for (const password of ["x", "!@#$", "密码🔐"]) {
    const envelope = await encryptText("secret", password, fast);
    assert.equal(await decryptText(envelope, password, { crypto: webcrypto }), "secret");
  }
});

test("encrypts folder notes as separate decryptable envelopes", async () => {
  const sources = ["# Alpha\nprivate A", "# Beta\nprivate B", "# 子目录/记录\nprivate C"];
  const envelopes = await encryptTexts(sources, "folder password 🔐", fast);
  assert.equal(envelopes.length, sources.length);
  assert.equal(new Set(envelopes.map((envelope) => parseEnvelope(envelope).header.iv)).size, sources.length);
  for (let index = 0; index < sources.length; index += 1) {
    assert.equal(await decryptText(envelopes[index], "folder password 🔐", { crypto: webcrypto }), sources[index]);
    assert.equal(envelopes[index].includes(sources[index]), false);
  }
});

test("keeps a non-extractable session key and rotates the IV when saving", async () => {
  const first = await encryptText("before", "correct horse battery staple", fast);
  const session = await unlockText(first, "correct horse battery staple", { crypto: webcrypto });
  const second = await encryptWithKey("after", session.key, session.metadata, webcrypto);
  assert.equal(session.key.extractable, false);
  assert.notEqual(parseEnvelope(first).header.iv, parseEnvelope(second).header.iv);
  assert.equal(await decryptText(second, "correct horse battery staple", { crypto: webcrypto }), "after");
});

test("rejects empty creation passwords, wrong passwords, tampering, and invalid KDF work factors", async () => {
  await assert.rejects(encryptText("secret", "", fast), /请输入加密密码/);
  const envelope = await encryptText("secret", "correct horse battery staple", fast);
  await assert.rejects(decryptText(envelope, "wrong password", { crypto: webcrypto }), /密码错误/);
  const parsed = parseEnvelope(envelope);
  parsed.header.kdf.iterations = 1;
  await assert.rejects(decryptText("HELM-ENCRYPTED/1\n" + JSON.stringify(parsed.header), "correct horse battery staple", { crypto: webcrypto }), /参数无效/);
  const tampered = envelope.slice(0, -2) + (envelope.endsWith("AA") ? "BB" : "AA");
  await assert.rejects(decryptText(tampered, "correct horse battery staple", { crypto: webcrypto }));
});



test("encrypts binary file contents without changing any bytes", async () => {
  const inputs = [
    Uint8Array.from([0, 1, 2, 127, 128, 255]),
    new TextEncoder().encode("图片附件 🔒\u0000尾部")
  ];
  const envelopes = await encryptByteArrays(inputs, "folder key", { crypto: webcrypto, iterations: 100000 });
  const decoded = await decryptByteArrays(envelopes, "folder key", { crypto: webcrypto });
  assert.equal(envelopes.length, inputs.length);
  for (let index = 0; index < inputs.length; index += 1) {
    assert.deepEqual(decoded[index], inputs[index]);
    assert.doesNotMatch(envelopes[index], /图片附件|尾部/);
  }
});

test("reuses a folder encryption session while generating a unique IV per file", async () => {
  const session = await createByteEncryptionSession("session key", { crypto: webcrypto, iterations: 100000 });
  try {
    const inputs = [Uint8Array.from([1, 2]), Uint8Array.from([3, 4, 5])];
    const envelopes = await Promise.all(inputs.map((value) => session.encryptBytes(value)));
    assert.notEqual(parseEnvelope(envelopes[0]).header.iv, parseEnvelope(envelopes[1]).header.iv);
    assert.deepEqual(await session.decryptBytes(envelopes[0]), inputs[0]);
    assert.deepEqual(await session.decryptBytes(envelopes[1]), inputs[1]);
  } finally {
    session.clear();
  }
  await assert.rejects(session.encryptBytes(Uint8Array.from([1])), /会话已锁定/);
});

test("decryption session handles multiple independent salts and clears its password", async () => {
  const first = await encryptByteArrays([Uint8Array.from([10])], "mixed key", { crypto: webcrypto, iterations: 100000 });
  const second = await encryptByteArrays([Uint8Array.from([20, 30])], "mixed key", { crypto: webcrypto, iterations: 100000 });
  const session = await createByteDecryptionSession("mixed key", { crypto: webcrypto });
  assert.deepEqual(await session.decryptBytes(first[0]), Uint8Array.from([10]));
  assert.deepEqual(await session.decryptBytes(second[0]), Uint8Array.from([20, 30]));
  session.clear();
  await assert.rejects(session.decryptBytes(first[0]), /会话已锁定/);
});
