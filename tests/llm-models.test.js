const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchAvailableModels, isLoopbackHostname, isVerifiedModel, modelsEndpoint, profileFingerprint } = require("../src/llm-models.js");

test("discovers and normalizes OpenAI-compatible models", async () => {
  let request;
  const models = await fetchAvailableModels(
    { protocol: "openai", baseUrl: "https://api.example.test/v1/", apiKey: "secret" },
    async (value) => {
      request = value;
      return { status: 200, json: { data: [{ id: "model-b" }, { id: "model-a" }, { id: "model-a" }] } };
    }
  );
  assert.equal(request.url, "https://api.example.test/v1/models");
  assert.equal(request.headers.Authorization, "Bearer secret");
  assert.deepEqual(models.map((model) => model.id), ["model-a", "model-b"]);
});

test("uses the Anthropic models endpoint and authentication headers", async () => {
  const requests = [];
  const models = await fetchAvailableModels(
    { protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKey: "secret" },
    async (value) => {
      requests.push(value);
      if (requests.length === 1) return { status: 200, json: { data: [{ id: "claude-sonnet", display_name: "Claude Sonnet" }], has_more: true, last_id: "claude-sonnet" } };
      return { status: 200, json: { data: [{ id: "claude-opus", display_name: "Claude Opus" }], has_more: false } };
    }
  );
  assert.equal(new URL(requests[0].url).pathname, "/v1/models");
  assert.equal(new URL(requests[0].url).searchParams.get("limit"), "1000");
  assert.equal(new URL(requests[1].url).searchParams.get("after_id"), "claude-sonnet");
  assert.equal(requests[0].headers["x-api-key"], "secret");
  assert.equal(models.find((model) => model.id === "claude-sonnet").label, "Claude Sonnet");
  assert.deepEqual(models.map((model) => model.id), ["claude-opus", "claude-sonnet"]);
});

test("uses the Gemini Models API, filters methods, reads limits, and follows pages", async () => {
  const requests = [];
  const models = await fetchAvailableModels(
    { protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "secret" },
    async (value) => {
      requests.push(value);
      if (requests.length === 1) {
        return {
          status: 200,
          json: {
            models: [
              { name: "models/gemini-2.0-flash", displayName: "Gemini Flash", inputTokenLimit: 1048576, outputTokenLimit: 8192, supportedGenerationMethods: ["generateContent"] },
              { name: "models/embedding-001", supportedGenerationMethods: ["embedContent"] }
            ],
            nextPageToken: "next"
          }
        };
      }
      return { status: 200, json: { models: [{ name: "models/gemini-1.5-pro", supportedGenerationMethods: ["generateContent"] }] } };
    }
  );
  assert.equal(new URL(requests[0].url).pathname, "/v1beta/models");
  assert.equal(new URL(requests[0].url).searchParams.get("pageSize"), "100");
  assert.equal(requests[0].headers["x-goog-api-key"], "secret");
  assert.equal(new URL(requests[1].url).searchParams.get("pageToken"), "next");
  assert.deepEqual(models.map((model) => model.id), ["gemini-2.0-flash", "gemini-1.5-pro"]);
  assert.deepEqual(models.find((model) => model.id === "gemini-2.0-flash").capability, {
    contextWindow: 1048576,
    maxOutput: 8192,
    source: "probe"
  });
});

test("rejects missing credentials and upstream failures", async () => {
  await assert.rejects(fetchAvailableModels({ protocol: "openai", baseUrl: "https://api.example.test/v1" }, async () => ({})), /API Key/);
  await assert.rejects(
    fetchAvailableModels({ protocol: "openai", baseUrl: "https://api.example.test/v1", apiKey: "bad" }, async () => ({ status: 401, text: "{}" })),
    /API Key 无效/
  );
  assert.equal(modelsEndpoint({ protocol: "anthropic", baseUrl: "https://api.example.test" }), "https://api.example.test/v1/models");
  await assert.rejects(
    fetchAvailableModels({ protocol: "openai", baseUrl: "file:///tmp/models", apiKey: "secret" }, async () => ({})),
    /HTTP 或 HTTPS/
  );
  await assert.rejects(
    fetchAvailableModels({ protocol: "openai", baseUrl: "https://api.example.test/v1?token=embedded", apiKey: "secret" }, async () => ({})),
    /不能包含查询参数或片段/
  );
  await assert.rejects(
    fetchAvailableModels({ protocol: "openai", baseUrl: "https://api.example.test/v1#models", apiKey: "secret" }, async () => ({})),
    /不能包含查询参数或片段/
  );
  await assert.rejects(
    fetchAvailableModels({ protocol: "openai", baseUrl: "http://api.example.test/v1", apiKey: "secret" }, async () => ({})),
    /必须使用 HTTPS/
  );
  await assert.rejects(
    fetchAvailableModels({ protocol: "openai", baseUrl: "https://user:pass@api.example.test/v1", apiKey: "secret" }, async () => ({})),
    /接口地址不能包含 URL 用户名或密码/
  );
  assert.equal(isLoopbackHostname("localhost"), true);
  assert.equal(isLoopbackHostname("[::1]"), true);
  assert.equal(isLoopbackHostname("192.168.1.20"), false);
});

test("a selected model is valid only for the credentials that discovered it", () => {
  const profile = { protocol: "openai", baseUrl: "https://api.example.test/v1/", apiKey: "secret" };
  const models = [{ id: "model-a" }];
  const fingerprint = profileFingerprint(profile);
  assert.equal(isVerifiedModel(profile, models, fingerprint, "model-a"), true);
  assert.equal(isVerifiedModel({ ...profile, apiKey: "changed" }, models, fingerprint, "model-a"), false);
  assert.equal(isVerifiedModel({ ...profile, baseUrl: "https://other.example.test/v1" }, models, fingerprint, "model-a"), false);
  assert.equal(isVerifiedModel({ ...profile, protocol: "anthropic" }, models, fingerprint, "model-a"), false);
  assert.equal(isVerifiedModel(profile, models, fingerprint, "unlisted"), false);
});
