function sanitizeBaseUrl(value) {
  return String(value || "").trim().replace(/\s+/g, "").replace(/\/+$/, "");
}

function profileFingerprint(profile) {
  return JSON.stringify([
    profile && profile.protocol || "openai",
    sanitizeBaseUrl(profile && profile.baseUrl),
    String(profile && profile.apiKey || "").trim()
  ]);
}

function isVerifiedModel(profile, models, fingerprint, modelId) {
  return Boolean(modelId && fingerprint === profileFingerprint(profile) && Array.isArray(models) && models.some((model) => model.id === modelId));
}

function modelsEndpoint(profile) {
  const base = sanitizeBaseUrl(profile.baseUrl);
  if (profile.protocol === "anthropic") {
    return base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
  }
  return `${base}/models`;
}

function isLoopbackHostname(hostname) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1";
}

function responseBody(response) {
  if (response && response.json && typeof response.json === "object" && !Array.isArray(response.json)) return response.json;
  try {
    const body = JSON.parse(String((response && response.text) || ""));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid model response");
    return body;
  } catch (error) {
    throw new Error("模型列表接口返回的内容不是有效 JSON");
  }
}

function modelEntries(profile, body) {
  if (profile.protocol === "gemini") return Array.isArray(body.models) ? body.models : [];
  if (profile.protocol === "anthropic") return Array.isArray(body.data) ? body.data : [];
  if (Array.isArray(body.data)) return body.data;
  if (Array.isArray(body.models)) return body.models;
  return [];
}

function normalizeModel(profile, entry) {
  let id = entry && (entry.id || entry.name || entry.model || entry.key);
  if (typeof id !== "string" || !id.trim()) return null;
  id = id.trim();
  if (profile.protocol === "gemini") {
    if (Array.isArray(entry.supportedGenerationMethods) && !entry.supportedGenerationMethods.includes("generateContent")) return null;
    id = id.replace(/^models\//, "");
  }
  const model = { id, label: String(entry.display_name || entry.displayName || id) };
  const contextWindow = Number(entry.inputTokenLimit || entry.context_length || entry.context_window);
  const maxOutput = Number(entry.outputTokenLimit || entry.max_output_tokens || entry.max_completion_tokens);
  if (Number.isFinite(contextWindow) && contextWindow > 0 && Number.isFinite(maxOutput) && maxOutput > 0 && maxOutput < contextWindow) {
    model.capability = { contextWindow, maxOutput, source: "probe" };
  }
  return model;
}

function describeFailure(response) {
  let message = "";
  try {
    const body = responseBody(response);
    const error = body && body.error;
    message = typeof error === "string" ? error : error && (error.message || error.type);
    if (!message && body && typeof body.message === "string") message = body.message;
  } catch (error) {
    message = String((response && response.text) || "").slice(0, 180);
  }
  const status = response && response.status;
  if (status === 401 || status === 403) return "API Key 无效或没有读取模型列表的权限";
  if (status === 404) return "模型列表接口不存在，请核对接口地址和协议";
  return message || `模型列表请求失败（HTTP ${status || "未知"}）`;
}

async function fetchAvailableModels(profile, requestUrl) {
  const baseUrl = sanitizeBaseUrl(profile && profile.baseUrl);
  const apiKey = String((profile && profile.apiKey) || "").trim();
  if (!baseUrl) throw new Error("请先填写接口地址");
  if (!apiKey) throw new Error("请先填写 API Key");
  if (typeof requestUrl !== "function") throw new Error("当前环境没有可用的 HTTP 请求接口");
  let parsedBase;
  try {
    parsedBase = new URL(baseUrl);
  } catch (error) {
    throw new Error("接口地址必须是有效的 HTTP 或 HTTPS 地址");
  }
  if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") {
    throw new Error("接口地址必须是有效的 HTTP 或 HTTPS 地址");
  }
  if (parsedBase.search || parsedBase.hash) {
    throw new Error("接口基础地址不能包含查询参数或片段");
  }
  if (parsedBase.username || parsedBase.password) {
    throw new Error("接口地址不能包含 URL 用户名或密码");
  }
  if (parsedBase.protocol === "http:" && !isLoopbackHostname(parsedBase.hostname)) {
    throw new Error("含 API Key 的远程接口必须使用 HTTPS；HTTP 仅允许 localhost 或回环地址");
  }

  const protocol = profile.protocol === "anthropic" || profile.protocol === "gemini" ? profile.protocol : "openai";
  const headers = { Accept: "application/json" };
  if (protocol === "anthropic") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (protocol === "gemini") {
    headers["x-goog-api-key"] = apiKey;
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const models = [];
  const seenCursors = new Set();
  let cursor = "";
  for (let page = 0; page < 20; page += 1) {
    const endpoint = new URL(modelsEndpoint({ ...profile, protocol }));
    if (protocol === "gemini") {
      endpoint.searchParams.set("pageSize", "100");
      if (cursor) endpoint.searchParams.set("pageToken", cursor);
    } else if (protocol === "anthropic") {
      endpoint.searchParams.set("limit", "1000");
      if (cursor) endpoint.searchParams.set("after_id", cursor);
    }
    const response = await requestUrl({ url: endpoint.toString(), method: "GET", headers, throw: false });
    if (!response || response.status >= 400) throw new Error(describeFailure(response));
    const body = responseBody(response);
    models.push(...modelEntries({ ...profile, protocol }, body)
      .map((entry) => normalizeModel({ ...profile, protocol }, entry))
      .filter(Boolean));

    let nextCursor = "";
    if (protocol === "gemini" && typeof body.nextPageToken === "string") nextCursor = body.nextPageToken;
    if (protocol === "anthropic" && body.has_more && Array.isArray(body.data) && body.data.length) {
      nextCursor = typeof body.last_id === "string" ? body.last_id : String(body.data[body.data.length - 1].id || "");
    }
    if (!nextCursor) break;
    if (seenCursors.has(nextCursor)) throw new Error("上游模型列表分页游标重复，已停止请求");
    if (page === 19) throw new Error("上游模型列表超过 20 页，请缩小服务端可见模型范围后重试");
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  const unique = Array.from(new Map(models.map((model) => [model.id, model])).values());
  unique.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  if (!unique.length) throw new Error("上游没有返回可用模型，请检查协议、Key 权限或服务端模型列表");
  return unique;
}

module.exports = { fetchAvailableModels, isLoopbackHostname, isVerifiedModel, modelsEndpoint, profileFingerprint, sanitizeBaseUrl };
