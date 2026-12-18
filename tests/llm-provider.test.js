const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const vendorFile = path.join(root, "vendor/helm-board-core.js");

function loadBoardBundle(requestUrl) {
  global.window = global.window || {};
  global.document = global.document || {};
  const classes = new Proxy({ requestUrl }, {
    get(target, key) {
      if (key in target) return target[key];
      target[key] = class Stub {};
      return target[key];
    }
  });
  const module = { exports: {} };
  const localRequire = (id) => {
    if (id === "obsidian") return classes;
    if (id === "../src/llm-models.js") return require(path.join(root, "src/llm-models.js"));
    if (id === "../src/privacy-boundary.js") return require(path.join(root, "src/privacy-boundary.js"));
    throw new Error(`unexpected require: ${id}`);
  };
  const factory = new Function("module", "exports", "require", "__filename", "__dirname", fs.readFileSync(vendorFile, "utf8"));
  factory(module, module.exports, localRequire, vendorFile, path.dirname(vendorFile));
  return module.exports;
}

test("Gemini provider maps chat turns and parses usage", async () => {
  let request;
  const bundle = loadBoardBundle(async (value) => {
    request = value;
    return {
      status: 200,
      json: {
        candidates: [{ content: { parts: [{ text: "Hello" }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 3, thoughtsTokenCount: 0 }
      }
    };
  });
  const provider = bundle.createProvider({
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.0-flash",
    apiKey: "secret"
  });
  const result = await provider.complete(
    [{ role: "user", content: "Question" }, { role: "assistant", content: "Earlier answer" }, { role: "user", content: "Follow-up" }],
    { system: "Be concise", maxTokens: 256, cache: false, thinking: "auto" }
  );

  assert.equal(request.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent");
  assert.equal(request.headers["x-goog-api-key"], "secret");
  assert.deepEqual(JSON.parse(request.body), {
    contents: [
      { role: "user", parts: [{ text: "Question" }] },
      { role: "model", parts: [{ text: "Earlier answer" }] },
      { role: "user", parts: [{ text: "Follow-up" }] }
    ],
    systemInstruction: { parts: [{ text: "Be concise" }] },
    generationConfig: { maxOutputTokens: 256, temperature: 0.6 }
  });
  assert.equal(result.text, "Hello");
  assert.equal(result.usage.inputTokens, 11);
  assert.equal(result.usage.outputTokens, 3);
});

