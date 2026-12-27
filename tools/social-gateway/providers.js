// Standalone service only. Never bundle operator credentials in the plugin.
const { bilibili } = require("./bilibili.js");

function ensure(value, code = "unavailable") {
  if (!value) throw Object.assign(new Error(code), { code });
}

async function request(url, options) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    await response.body?.cancel();
    ensure(false, ({ 401: "expired", 403: "scope", 429: "busy" })[response.status]);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    ensure(length <= 1024 * 1024);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const SCOPE = "user_info,fans.data.bind";
const DO_MAIN = "https://open.douyin.com";
const ERROR_CODES = new Set(["invalid", "denied", "expired", "scope", "busy", "unavailable"]);
const validToken = value => typeof value === "string" && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value);

// Fetch errors and provider descriptions can contain full request details.
// Return only gateway error codes and never forward upstream messages.
async function safeCall(fn) {
  try {
    return await fn();
  } catch (err) {
    ensure(false, ERROR_CODES.has(err?.code) ? err.code : "unavailable");
  }
}

function douyin({ clientKey, clientSecret, request: send, now = Date.now }) {
  ensure(validToken(clientKey) && validToken(clientSecret) && typeof send === "function" && typeof now === "function", "invalid");
  function authorize({ redirectUri, state }) {
    let callback;
    try { callback = new URL(redirectUri); } catch { ensure(false, "invalid"); }
    ensure(callback.protocol === "https:" && !callback.username && !callback.password &&
      !callback.hash && !callback.search && validToken(state), "invalid");
    const query = new URLSearchParams({
      client_key: clientKey, response_type: "code", scope: SCOPE, redirect_uri: redirectUri, state
    });
    return DO_MAIN + "/platform/oauth/connect/?" + query;
  }

  function payload(json) {
    const codes = [json?.data?.error_code, json?.error_code, json?.err_no];
    ensure(codes.some(code => code != null));
    for (const raw of [...codes, json?.extra?.error_code]) {
      if (raw === undefined || raw === 0 || raw === "0") continue;
      const code = String(raw);
      if (["10007", "10010", "28001003", "28001008"].includes(code)) ensure(false, "expired");
      if (["10004", "28001014", "28001016", "28001018", "28001019"].includes(code)) ensure(false, "scope");
      if (code === "28003017") ensure(false, "busy");
      ensure(false);
    }
    ensure(json.data && typeof json.data === "object" && !Array.isArray(json.data));
    return json.data;
  }

  const form = async (path, data) => payload(await send(DO_MAIN + path, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(data).toString()
  }));

  function checked(data, previous) {
    ensure(typeof data.scope === "string", "scope");
    const scopes = new Set(data.scope.split(/[,\s]+/));
    ensure(SCOPE.split(",").every(s => scopes.has(s)), "scope");
    const refresh = data.refresh_token ?? previous?.refresh;
    const ttl = typeof data.expires_in === "string" && /^\d+$/.test(data.expires_in) ? Number(data.expires_in) : data.expires_in;
    ensure(validToken(data.access_token) && validToken(refresh) && validToken(data.open_id) && data.open_id.length <= 256 &&
      Number.isSafeInteger(ttl) && ttl > 0);
    const expires = now() + ttl * 1000;
    ensure(Number.isSafeInteger(expires));
    return { access: data.access_token, refresh, expires };
  }

  async function exchange({ code }) {
    ensure(validToken(code), "denied");
    const data = await form("/oauth/access_token/", {
      client_key: clientKey, client_secret: clientSecret, grant_type: "authorization_code", code
    });
    const credentials = checked(data);
    const user = await form("/oauth/userinfo/", { access_token: credentials.access, open_id: data.open_id });
    ensure(user.open_id === data.open_id && typeof user.nickname === "string" && user.nickname.trim() &&
      user.nickname.length <= 256 && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(user.nickname), "denied");
    return { subject: user.open_id, nickname: user.nickname, credentials };
  }

  async function metrics({ subject, credentials, saveCredentials }) {
    ensure(validToken(subject) && validToken(credentials?.access) && validToken(credentials.refresh) &&
      Number.isSafeInteger(credentials.expires), "expired");
    let current = credentials;
    if (current.expires <= now() + 300000) {
      const data = await form("/oauth/refresh_token/", {
        client_key: clientKey, grant_type: "refresh_token", refresh_token: current.refresh
      });
      ensure(data.open_id === subject, "denied");
      current = checked(data, credentials);
      await saveCredentials?.(current);
    }
    const result = payload(await send(DO_MAIN + "/api/douyin/v1/user/fans_data/?open_id=" + encodeURIComponent(subject), {
      method: "GET", headers: { "access-token": current.access, "content-type": "application/json" }
    }));
    const total = result.fans_data?.all_fans_num;
    // The endpoint is available only above 100 followers. An empty/default
    // response during platform warm-up must not erase a known count.
    ensure(Number.isSafeInteger(total) && total > 100);
    return { values: { 粉丝数: total }, ...(!saveCredentials && current !== credentials ? { credentials: current } : {}) };
  }
  return { authorize, exchange: args => safeCall(() => exchange(args)), metrics: args => safeCall(() => metrics(args)) };
}

function providers(env) {
  const adapters = {};
  if (env.HELM_DOUYIN_CLIENT_KEY && env.HELM_DOUYIN_CLIENT_SECRET) {
    adapters.douyin = douyin({ clientKey: env.HELM_DOUYIN_CLIENT_KEY, clientSecret: env.HELM_DOUYIN_CLIENT_SECRET, request });
  }
  if (env.HELM_BILI_CLIENT_ID && env.HELM_BILI_CLIENT_SECRET) {
    const archives = env.HELM_BILI_ARCHIVES === "1";
    adapters.bilibili = { ...bilibili({ clientId: env.HELM_BILI_CLIENT_ID, clientSecret: env.HELM_BILI_CLIENT_SECRET,
      request, archives }), archives };
  }
  return adapters;
}

module.exports = { providers, douyin };
