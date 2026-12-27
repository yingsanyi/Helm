// Server-side only. Bilibili OAuth and signature v2 require the registered
// application's secret, even for read-only requests.
const crypto = require("node:crypto");

const OAUTH = "https://api.bilibili.com/x/account-oauth2/v1/";
const API = "https://member.bilibili.com/arcopen/fn/";
const AUTHORIZE = "https://account.bilibili.com/pc/account-pc/auth/oauth";
const EMPTY_MD5 = crypto.createHash("md5").update("").digest("hex");
const STAT_FIELDS = {
  view: "播放量", danmaku: "弹幕量", reply: "评论量", favorite: "收藏量",
  coin: "投币量", share: "分享量", like: "点赞量"
};
const ERROR_CODES = new Set(["invalid", "denied", "expired", "scope", "busy", "unavailable"]);
const validToken = s => typeof s === "string" && s.length <= 4096 && /^[\x21-\x7e]+$/.test(s);
const count = value => Number.isSafeInteger(value) && value >= 0;

function ensure(ok, code = "unavailable") {
  if (!ok) throw Object.assign(new Error(code), { code });
}

function payload(json) {
  const code = json?.code;
  if ([122002, 127003, 127008].includes(code)) ensure(false, "denied");
  if ([122007, 127001].includes(code)) ensure(false, "expired");
  if ([127005, 127006, 127007, 127010, 127011, 127304, 127305, 123001].includes(code)) ensure(false, "scope");
  if ([122009, 127009, 127306, 131001].includes(code)) ensure(false, "busy");
  ensure(code === 0 && json.data && typeof json.data === "object" && !Array.isArray(json.data));
  return json.data;
}

// Upstream errors can contain request headers, token material or URLs.
async function safeCall(fn) {
  try {
    return await fn();
  } catch (err) {
    ensure(false, ERROR_CODES.has(err?.code) ? err.code : "unavailable");
  }
}

function bilibili({ clientId, clientSecret, request, now = Date.now, archives = false }) {
  ensure(validToken(clientId) && validToken(clientSecret) && typeof request === "function" &&
    typeof now === "function" && typeof archives === "boolean", "invalid");
  const required = ["USER_INFO", "USER_DATA"];
  if (archives) required.push("ARC_BASE", "ARC_DATA");

  function authorize({ redirectUri, state }) {
    let callback;
    try { callback = new URL(redirectUri); } catch { ensure(false, "invalid"); }
    ensure(callback.protocol === "https:" && !callback.username && !callback.password &&
      !callback.hash && !callback.search && validToken(state), "invalid");
    // The authorization page displays the app's approved permissions.
    const query = new URLSearchParams({ client_id: clientId, gourl: callback.href, state });
    return AUTHORIZE + "?" + query;
  }

  function checkScopes(scopes) {
    ensure(Array.isArray(scopes) && required.every(s => scopes.includes(s)), "scope");
  }

  async function token(grant, params) {
    const body = new URLSearchParams({
      client_id: clientId, client_secret: clientSecret, grant_type: grant, ...params
    }).toString();
    const data = payload(await safeCall(() => request(OAUTH + (grant === "refresh_token" ? "refresh_token" : "token"), {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body
    })));
    if (data.scopes !== undefined) checkScopes(data.scopes);
    // Bilibili's expires_in is an absolute UTC timestamp in seconds, not a TTL.
    ensure(validToken(data.access_token) && validToken(data.refresh_token) &&
      Number.isSafeInteger(data.expires_in) && Number.isSafeInteger(data.expires_in * 1000));
    const expires = data.expires_in * 1000;
    ensure(expires > now(), "expired");
    return { access: data.access_token, refresh: data.refresh_token, expires };
  }

  async function get(path, access) {
    const fields = {
      "x-bili-accesskeyid": clientId,
      "x-bili-content-md5": EMPTY_MD5,
      "x-bili-signature-method": "HMAC-SHA256",
      "x-bili-signature-nonce": crypto.randomUUID(),
      "x-bili-signature-version": "2.0",
      "x-bili-timestamp": String(Math.floor(now() / 1000))
    };
    // Only the six lowercase x-bili-* fields are signed, without a final LF.
    const canonical = Object.keys(fields).sort().map(key => key + ":" + fields[key]).join("\n");
    const headers = {
      ...fields, accept: "application/json", "content-type": "application/json", "access-token": access,
      authorization: crypto.createHmac("sha256", clientSecret).update(canonical).digest("hex")
    };
    return payload(await safeCall(() => request(API + path, { method: "GET", headers })));
  }

  async function checkGrant(subject, credentials) {
    const current = await get("user/account/scopes", credentials.access);
    ensure(current.openid === subject, "denied");
    checkScopes(current.scopes);
  }

  async function exchange({ code }) {
    ensure(validToken(code), "denied");
    const credentials = await token("authorization_code", { code });
    const user = await get("user/account/info", credentials.access);
    ensure(validToken(user.openid) && user.openid.length <= 256 && typeof user.name === "string" &&
      user.name.trim() && user.name.length <= 256 && !/[\p{Cc}\p{Cf}]/u.test(user.name), "denied");
    await checkGrant(user.openid, credentials);
    return { subject: user.openid, nickname: user.name.trim(), credentials };
  }

  async function publicPosts(access) {
    const page = await get("archive/viewlist?pn=1&ps=10&status=pubed", access);
    ensure(Array.isArray(page.list));
    const posts = [], seen = new Set();
    for (const row of page.list.slice(0, 10)) {
      // Never query statistics for a draft, private or pending video.
      if (row?.addit_info?.state !== 0) continue;
      const externalId = row.resource_id;
      ensure(typeof externalId === "string" && /^BV[a-zA-Z0-9]{10}$/.test(externalId));
      if (seen.has(externalId)) continue;
      seen.add(externalId);
      const stats = await get("data/arc/stat?resource_id=" + externalId, access);
      const title = stats.title ?? row.title;
      const seconds = stats.ptime ?? row.ptime;
      ensure(typeof title === "string" && title.trim() && title.length <= 300 &&
        !/[\p{Cc}]/u.test(title) && Number.isSafeInteger(seconds) && seconds > 0 && seconds * 1000 <= now());
      const values = {};
      for (const [field, name] of Object.entries(STAT_FIELDS)) {
        ensure(count(stats[field]));
        values[name] = stats[field];
      }
      posts.push({ externalId, title: title.trim(), publishedAt: new Date(seconds * 1000).toISOString(), values });
    }
    return posts;
  }

  async function metrics({ subject, credentials, saveCredentials }) {
    ensure(validToken(subject) && validToken(credentials?.access) && validToken(credentials.refresh) &&
      Number.isSafeInteger(credentials.expires) && credentials.expires > now(), "expired");
    let current = credentials;
    // Allow two 6-hour scheduler ticks. Once expired, the
    // platform requires fresh authorization rather than a refresh attempt.
    if (credentials.expires <= now() + 12 * 60 * 60 * 1000) {
      current = await token("refresh_token", { refresh_token: credentials.refresh });
    }
    await checkGrant(subject, current);
    if (current !== credentials && saveCredentials) await safeCall(() => saveCredentials(current));
    const stat = await get("data/user/stat", current.access);
    ensure(count(stat.follower));
    const result = { values: { 粉丝数: stat.follower } };
    if (archives) result.posts = await publicPosts(current.access);
    if (current !== credentials && !saveCredentials) result.credentials = current;
    return result;
  }

  return { authorize, exchange, metrics };
}

module.exports = { bilibili };
