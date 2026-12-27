// Optional, single-process OAuth gateway. Terminate HTTPS at a trusted proxy.
// Keep access logs free of OAuth query strings and Authorization headers.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const STATUS = { invalid: 400, denied: 401, expired: 401, scope: 403, busy: 429, unavailable: 503 };
const PROVIDERS = ["douyin", "bilibili"];
const AUTHORIZE = {
  douyin: "https://open.douyin.com/platform/oauth/connect/",
  bilibili: "https://account.bilibili.com/pc/account-pc/auth/oauth"
};
const CONTROL = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;
const METRICS = new Set(["粉丝数", "互动量", "播放量", "阅读量", "曝光量", "点赞量", "评论量", "收藏量", "分享量",
  "投币量", "弹幕量", "新增关注", "有效咨询", "报名量"]);
const WORK_METRICS = new Set(["播放量", "弹幕量", "评论量", "收藏量", "投币量", "分享量", "点赞量"]);
const archivesAllowed = (provider, api) => provider === "bilibili" && api.archives === true;
const TTL = 5 * 60 * 1000;
const HEX = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const random = () => crypto.randomBytes(32).toString("hex");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const plain = value => value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
const safeError = err => typeof err?.code === "string" && Object.hasOwn(STATUS, err.code) ? err.code : "unavailable";

function ensure(ok, code = "invalid") {
  if (!ok) throw Object.assign(new Error(code), { code });
}

function identity(data) {
  ensure(plain(data) && plain(data.credentials) && typeof data.subject === "string" && data.subject.trim() &&
    data.subject.length <= 256 && typeof data.nickname === "string" && data.nickname.length <= 256 &&
    !CONTROL.test(data.subject + data.nickname) &&
    Buffer.byteLength(JSON.stringify(data.credentials)) <= 32768, "unavailable");
  return { subject: data.subject, nickname: data.nickname, credentials: data.credentials, archives: data.archives === true };
}

function normalized(values, allowed = METRICS) {
  ensure(plain(values), "unavailable");
  const result = {};
  for (const [name, value] of Object.entries(values)) {
    ensure(allowed.has(name) && Number.isSafeInteger(value) && value >= 0, "unavailable");
    result[name] = value;
  }
  ensure(Object.keys(result).length, "unavailable");
  return result;
}

function normalizedPosts(posts) {
  ensure(Array.isArray(posts) && posts.length <= 10, "unavailable");
  const seen = new Set();
  return posts.map(p => {
    ensure(plain(p), "unavailable");
    const { externalId, title, publishedAt, values } = p;
    ensure(typeof externalId === "string" && /^BV[A-Za-z0-9]{1,46}$/.test(externalId) && !seen.has(externalId) &&
      typeof title === "string" && title.trim() && title.length <= 300 && !CONTROL.test(title) &&
      typeof publishedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(publishedAt) &&
      Number.isFinite(Date.parse(publishedAt)), "unavailable");
    seen.add(externalId);
    return { externalId, title, publishedAt, values: normalized(values, WORK_METRICS) };
  });
}

// The token never goes to disk. The sealed record is bound to its filename,
// provider and deployment. No operator secrets are shared with the plugin.
function sessionStore(dir, origin, key) {
  ensure(typeof dir === "string" && path.isAbsolute(dir) && dir !== path.parse(dir).root);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(dir);
  ensure(info.isDirectory() && !info.isSymbolicLink());
  if (process.platform !== "win32") ensure(info.uid === process.getuid() && (info.mode & 0o077) === 0);
  const folder = fs.realpathSync(dir);
  for (let p = folder; p !== path.dirname(p); p = path.dirname(p)) {
    ensure(!fs.existsSync(path.join(p, ".obsidian")));
  }
  return function session(provider, token) {
    const id = hash(token);
    const file = path.join(folder, id + ".session");
    const aad = Buffer.from(JSON.stringify(["helm-social-v1", origin, provider, id]));
    function read() {
      try {
        const stat = fs.lstatSync(file);
        ensure(stat.isFile() && stat.nlink === 1 && stat.size > 28 && stat.size <= 65536);
        const bytes = fs.readFileSync(file);
        const dec = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
        dec.setAAD(aad);
        dec.setAuthTag(bytes.subarray(12, 28));
        const data = Buffer.concat([dec.update(bytes.subarray(28)), dec.final()]);
        return { record: identity(JSON.parse(data.toString("utf8"))), version: hash(bytes) };
      } catch {
        ensure(false, "expired");
      }
    }
    function write(data) {
      const record = identity(data);
      const iv = crypto.randomBytes(12);
      const enc = crypto.createCipheriv("aes-256-gcm", key, iv);
      enc.setAAD(aad);
      const body = Buffer.concat([enc.update(JSON.stringify(record)), enc.final()]);
      const temp = file + "." + random() + ".tmp";
      const fd = fs.openSync(temp, "wx", 0o600);
      try {
        try {
          fs.writeFileSync(fd, Buffer.concat([iv, enc.getAuthTag(), body]));
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(temp, file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    }
    return { id, read, write, remove: () => fs.unlinkSync(file) };
  };
}

async function jsonBody(req) {
  ensure(/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] || ""));
  ensure(!req.headers["content-encoding"] && Number(req.headers["content-length"] || 0) <= 4096);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    ensure(size <= 4096);
    chunks.push(Buffer.from(chunk));
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    ensure(plain(body));
    return body;
  } catch {
    ensure(false);
  }
}

function createHandler({ origin, key, dir, providers, now = Date.now }) {
  const site = new URL(origin);
  ensure(site.protocol === "https:" && site.origin === origin && typeof key === "string" && /^[a-fA-F0-9]{64}$/.test(key));
  ensure(PROVIDERS.some(p => Object.hasOwn(providers, p) && providers[p]));
  const session = sessionStore(dir, origin, Buffer.from(key, "hex"));
  const pending = new Map();
  const refreshing = new Set();
  const redirectUri = p => origin + "/oauth/callback/" + p;
  let windowStart = now(), requests = 0, starts = 0;

  function adapter(p) {
    ensure(PROVIDERS.includes(p));
    ensure(Object.hasOwn(providers, p) && providers[p], "unavailable");
    return providers[p];
  }

  function start(provider, challenge) {
    const api = adapter(provider);
    ensure(HEX(challenge));
    ensure(pending.size < 256 && ++starts <= 60, "busy");
    const state = random();
    const url = api.authorize({ state, redirectUri: redirectUri(provider) });
    const target = new URL(url);
    ensure(typeof url === "string" && target.protocol === "https:" && !target.username && !target.password &&
      !target.port && !target.hash && target.origin + target.pathname === AUTHORIZE[provider] &&
      target.searchParams.getAll("state").length === 1 && target.searchParams.get("state") === state, "unavailable");
    const timer = setTimeout(() => pending.delete(state), TTL);
    timer.unref();
    const archives = archivesAllowed(provider, api);
    pending.set(state, { provider, challenge, archives, timer, until: now() + TTL, used: false });
    return { url, state, archives };
  }

  function ticket(provider, state) {
    const t = pending.get(state);
    ensure(HEX(state) && t?.provider === provider && t.until > now(), "expired");
    return t;
  }

  async function callback(provider, query) {
    const state = query.get("state");
    ensure(query.getAll("state").length === 1 && query.getAll("code").length <= 1);
    const t = ticket(provider, state);
    ensure(!t.used, "expired");
    t.used = true;
    try {
      const code = query.get("code");
      ensure(!query.has("error") && code && code.length <= 2048 && !/[\p{Cc}]/u.test(code), "denied");
      const data = await adapter(provider).exchange({ code, redirectUri: redirectUri(provider) });
      ensure(ticket(provider, state) === t, "expired");
      t.result = { ...identity(data), archives: t.archives };
    } catch (err) {
      t.error = safeError(err);
      throw err;
    }
  }

  function claim(provider, state, verifier) {
    const t = ticket(provider, state);
    ensure(HEX(verifier) && crypto.timingSafeEqual(Buffer.from(t.challenge, "hex"), Buffer.from(hash(verifier), "hex")), "denied");
    if (!t.error && !t.result) return { pending: true };
    pending.delete(state);
    clearTimeout(t.timer);
    ensure(!t.error, t.error);
    const token = random();
    session(provider, token).write(t.result);
    return { token, subject: t.result.subject, nickname: t.result.nickname };
  }

  async function dispatch(req) {
    ensure(req.method === "POST" && ["/v1/start", "/v1/claim", "/v1/metrics", "/v1/disconnect"].includes(req.url));
    const body = await jsonBody(req);
    const { provider } = body;
    ensure(PROVIDERS.includes(provider));
    if (req.url === "/v1/start") return start(provider, body.challenge);
    if (req.url === "/v1/claim") return claim(provider, body.state, body.verifier);
    const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || "");
    ensure(bearer, "denied");
    const stored = session(provider, bearer[1]);
    const initial = stored.read();
    const { record } = initial;
    let version = initial.version;
    if (req.url === "/v1/disconnect") {
      stored.remove();
      return { ok: true };
    }
    ensure(!refreshing.has(stored.id) && refreshing.size < 32, "busy");
    const api = adapter(provider);
    ensure(archivesAllowed(provider, api) === record.archives, "scope");
    refreshing.add(stored.id);
    let open = true;
    try {
      const { subject, credentials } = record;
      // Persist rotating credentials even when a later upstream request fails.
      // Check-and-replace synchronously so a disconnect during any await wins.
      const checkVersion = () => ensure(open && stored.read().version === version, "expired");
      const persist = next => {
        checkVersion();
        stored.write({ ...record, credentials: next });
        version = stored.read().version;
      };
      const result = await api.metrics({ subject, credentials, saveCredentials: async next => persist(next) });
      checkVersion();
      if (result.credentials !== undefined) persist(result.credentials);
      const values = normalized(result.values);
      if (result.posts !== undefined) {
        ensure(record.archives, "scope");
        return { subject, values, posts: normalizedPosts(result.posts) };
      }
      return { subject, values };
    } finally {
      open = false;
      refreshing.delete(stored.id);
    }
  }

  return async function handle(req, res) {
    const browser = req.method === "GET";
    res.setHeader("Content-Type", browser ? "text/plain; charset=utf-8" : "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    try {
      if (now() - windowStart >= 60000) {
        requests = starts = 0;
        windowStart = now();
      }
      ensure(++requests <= 2400, "busy");
      ensure(typeof req.url === "string" && req.url.length <= 8192);
      for (const [state, t] of pending) if (t.until <= now()) {
        clearTimeout(t.timer);
        pending.delete(state);
      }
      if (browser) {
        const match = /^\/oauth\/callback\/(douyin|bilibili)\?/.exec(req.url);
        ensure(match);
        await callback(match[1], new URL(req.url, origin).searchParams);
        res.end("授权已完成，请返回 Helm 核对账号。");
      } else {
        res.end(JSON.stringify(await dispatch(req)));
      }
    } catch (err) {
      const error = safeError(err);
      res.statusCode = STATUS[error];
      res.end(browser ? "未完成授权，请返回 Helm 查看并重试。" : JSON.stringify({ error }));
    }
  };
}

if (require.main === module) {
  try {
    const env = process.env;
    const port = Number(env.HELM_SOCIAL_PORT || 43126);
    ensure(Number.isInteger(port) && port > 0 && port <= 65535);
    const handler = createHandler({
      origin: env.HELM_SOCIAL_ORIGIN, key: env.HELM_SOCIAL_KEY, dir: env.HELM_SOCIAL_DIR,
      providers: require("./providers.js").providers(env)
    });
    const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 16384 }, handler);
    server.on("error", () => { console.error("无法启动社媒授权服务，请检查监听端口。"); process.exitCode = 1; });
    server.listen(port, "127.0.0.1");
  } catch {
    console.error("社媒授权服务配置无效，请核对服务地址、密钥、独立私有目录和平台应用配置。");
    process.exitCode = 1;
  }
}

module.exports = { createHandler };
