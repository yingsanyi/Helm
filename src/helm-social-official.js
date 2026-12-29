// The signed platform requests run on the operator's authorized service.
// Never accept an issuer, callback, credential or account ID from a Vault note.
const { check } = require("./helm-social-model.js");
const { validOwner, commit } = require("./helm-social-sync.js");
const { planSync, parseSyncSheets } = require("./helm-social-sync-data.js");

const PROVIDERS = new Map([["抖音", "douyin"], ["B站", "bilibili"]]);
const POST_KEYS = ["播放量", "弹幕量", "评论量", "收藏量", "投币量", "分享量", "点赞量"];
const HEX = /^[a-f0-9]{64}$/;
const INTERVAL = 6 * 3600000;
const running = new WeakMap();
const messages = {
  denied: "授权已取消或账号不符，请重新核对授权。",
  expired: "连接已过期，请断开并重新授权。",
  scope: "应用或账号未授予所需的数据权限，请检查开放平台设置。",
  busy: "服务繁忙或平台限流，请稍后再试。",
  unavailable: "暂未取得官方数据，请检查服务地址、应用权限和平台数据条件。",
  invalid: "授权服务响应异常，请检查服务版本。"
};

function originOf(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { /* checked below */ }
  check(url?.protocol === "https:" && !url.username && !url.password && !url.search &&
    !url.hash && url.pathname === "/" && !/[?#\\]/.test(value), "请填写授权服务的 HTTPS 域名，不带路径、凭据或参数。");
  return url.origin;
}

function callbackURL(origin, provider) {
  return origin + "/oauth/callback/" + provider;
}

function authorizeURL(origin, provider, result) {
  const invalid = "未识别到安全的官方授权地址。";
  check(typeof result?.url === "string" && result.url.length < 4096 &&
    typeof result.state === "string" && HEX.test(result.state), invalid);
  let url;
  try { url = new URL(result.url); } catch { throw new Error(invalid); }
  const douyin = provider === "douyin";
  const api = douyin ? "https://open.douyin.com/platform/oauth/connect/" : "https://account.bilibili.com/pc/account-pc/auth/oauth";
  const allowed = douyin ? ["client_key", "scope", "response_type", "redirect_uri", "state"] : ["client_id", "gourl", "state"];
  const q = url.searchParams;
  check((douyin || provider === "bilibili") && url.origin + url.pathname === api && !url.username && !url.password &&
    !url.hash && [...q.keys()].length === allowed.length && allowed.every(k => q.getAll(k).length === 1 && q.get(k)) &&
    q.get("state") === result.state && q.get(douyin ? "redirect_uri" : "gourl") === callbackURL(origin, provider) &&
    (!douyin || (q.get("response_type") === "code" && q.get("scope") === "user_info,fans.data.bind")), invalid);
  return url.href;
}

// Obsidian's request helpers can follow redirects. Keep the bearer on the
// pinned HTTPS origin, including on redirects or a compromised gateway.
function post(origin, path, body, token) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("unavailable"));
    try {
      if (require("obsidian").Platform?.isDesktopApp === false) return fail();
    } catch { /* node test runtime */ }
    let BufferCtor, https;
    try {
      BufferCtor = require("buffer").Buffer;
      https = require("https");
    } catch {
      return fail();
    }
    const payload = JSON.stringify(body);
    const headers = { "Content-Type": "application/json", "Content-Length": BufferCtor.byteLength(payload) };
    if (token) headers.Authorization = "Bearer " + token;
    const request = https.request(origin + "/v1/" + path, { method: "POST", headers }, res => {
      let size = 0;
      const chunks = [];
      res.on("data", chunk => {
        size += chunk.length;
        if (size > 65536) { res.destroy(); fail(); }
        else chunks.push(chunk);
      });
      res.on("error", fail);
      res.on("end", () => {
        try {
          const value = JSON.parse(BufferCtor.concat(chunks).toString("utf8"));
          if (res.statusCode !== 200 && !value?.error) return fail();
          resolve(value);
        } catch { fail(); }
      });
    });
    const timeout = setTimeout(() => { request.destroy(); fail(); }, 45000);
    request.once("close", () => clearTimeout(timeout));
    request.on("error", fail);
    request.end(payload);
  });
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value) {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

function problem(code) {
  const type = Object.hasOwn(messages, code) ? code : "unavailable";
  return Object.assign(new Error(messages[type]), { type });
}

async function call(send, origin, route, input, token) {
  let res;
  try { res = await send(origin, route, input, token); } catch { throw problem("unavailable"); }
  if (!res || typeof res !== "object" || Array.isArray(res)) throw problem("invalid");
  if (res.error) throw problem(res.error);
  return res;
}

function key(ctx, a) {
  return "helm-social-api-v1:" + JSON.stringify([ctx.rootPath, a.brandId, a.id]);
}
function stamp(a) {
  return JSON.stringify([a.platform, a.name, a.identity || ""]);
}

function binding(ctx, a) {
  try {
    const x = ctx.app.loadLocalStorage(key(ctx, a));
    if (!x || x.provider !== PROVIDERS.get(a.platform) || !x.provider ||
        !/^helm-social-[a-f0-9]{32}$/.test(x.ref) || x.origin !== originOf(x.origin)) return null;
    return { ...x, stale: x.owner !== stamp(a) };
  } catch { return null; }
}

function available(ctx) {
  return typeof ctx.app?.secretStorage?.getSecret === "function" && typeof ctx.app?.secretStorage?.setSecret === "function";
}

function active(ctx, a, config) {
  const now = binding(ctx, a);
  check(validOwner(ctx, a) && now && !now.stale && now.ref === config.ref &&
    now.origin === config.origin && now.revision === config.revision, "连接或账号已变化，请重新检查。");
}

function readCredential(ctx, a, config) {
  let saved;
  try { saved = JSON.parse(ctx.app.secretStorage.getSecret(config.ref)); } catch { /* fail closed */ }
  if (!saved || saved.key !== key(ctx, a) || saved.provider !== config.provider || saved.origin !== config.origin ||
      saved.owner !== config.owner || saved.archives !== config.archives || !HEX.test(saved.token) || !saved.subject) throw problem("expired");
  return saved;
}

function update(ctx, a, config, changes) {
  active(ctx, a, config);
  ctx.app.saveLocalStorage(key(ctx, a), { ...config, ...changes });
}

function setAutomatic(ctx, a, config, enabled) {
  update(ctx, a, config, { automatic: !!enabled, revision: ctx.id("api") });
}

async function disconnect(ctx, a, config, send = post) {
  check(!ctx.closed && binding(ctx, a)?.ref === config.ref, "该账号的连接已变化。");
  const saved = readCredential(ctx, a, config);
  const res = await call(send, config.origin, "disconnect", { provider: config.provider }, saved.token);
  check(res.ok === true, messages.invalid);
}

function forget(ctx, a, config) {
  check(!ctx.closed && binding(ctx, a)?.ref === config.ref, "该账号的连接已变化。");
  try {
    readCredential(ctx, a, config);
    ctx.app.secretStorage.setSecret(config.ref, "");
  } catch {
    ctx.notice("请检查 Obsidian 的密钥存储，移除不再使用的 Helm 连接。");
  }
  ctx.app.saveLocalStorage(key(ctx, a), null);
}

async function begin(ctx, a, service, send = post) {
  const origin = originOf(service);
  const provider = PROVIDERS.get(a.platform);
  check(provider && available(ctx) && validOwner(ctx, a) && !binding(ctx, a) && await ctx.isFresh(),
    "请检查账号与 Obsidian 密钥存储，已有连接请先断开。");
  const verifier = randomHex(32);
  const challenge = await sha256Hex(verifier);
  const result = await call(send, origin, "start", { provider, challenge });
  const url = authorizeURL(origin, provider, result);
  const archives = provider === "bilibili" && result.archives === true;
  let used = false;
  return {
    origin, url, archives,
    async claim(confirm) {
      check(!used && validOwner(ctx, a) && !binding(ctx, a), "账号或授权已变化。");
      const identity = await call(send, origin, "claim", { provider, state: result.state, verifier });
      if (identity.pending === true) return "pending";
      used = true;
      check(typeof identity.token === "string" && HEX.test(identity.token), messages.invalid);
      let stored = false, ref = "";
      try {
        check([identity.subject, identity.nickname].every(s => typeof s === "string" && s.trim() && s.length <= 256 &&
          !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s)), messages.invalid);
        check(validOwner(ctx, a) && !binding(ctx, a), "账号已变化。");
        if (!await confirm(identity.nickname, identity.subject.slice(-6))) return "cancelled";
        check(await ctx.isFresh() && validOwner(ctx, a) && !binding(ctx, a), "账号已变化，请重新授权。");
        for (const other of ctx.state.accounts) {
          const existing = binding(ctx, other);
          if (existing?.provider === provider && existing.origin === origin && !existing.stale) {
            check(readCredential(ctx, other, existing).subject !== identity.subject, "此平台账号已经连接到另一份档案。");
          }
        }
        const record = { provider, origin, archives, owner: stamp(a) };
        ref = "helm-social-" + randomHex(16);
        const config = { ...record, ref, automatic: true, revision: ctx.id("api") };
        try {
          ctx.app.secretStorage.setSecret(ref, JSON.stringify({ ...record, key: key(ctx, a), token: identity.token, subject: identity.subject }));
        } catch { throw new Error("无法保存服务连接，请检查 Obsidian 密钥存储。"); }
        readCredential(ctx, a, config);
        ctx.app.saveLocalStorage(key(ctx, a), config);
        check(binding(ctx, a)?.ref === ref, "本机未保存连接，请重新授权。");
        stored = true;
        return "connected";
      } finally {
        if (!stored) {
          if (ref) try { ctx.app.secretStorage.setSecret(ref, ""); } catch { /* revoke at service */ }
          try { await call(send, origin, "disconnect", { provider }, identity.token); }
          catch { ctx.notice("未保存连接，请到平台授权管理中取消此次授权。"); }
        }
      }
    }
  };
}

function parseOfficial(state, a, data, day, archives) {
  const fans = data.values?.粉丝数;
  check(Number.isSafeInteger(fans) && fans >= 0 && (a.platform !== "抖音" || fans > 100), messages.invalid);
  const sheets = [{ name: "账号", rows: [["粉丝数"], [fans]] }];
  const posts = data.posts ?? [];
  check(Array.isArray(posts) && posts.length <= 10 && (!posts.length || (a.platform === "B站" && archives)), messages.invalid);
  const ids = new Set();
  for (const p of posts) {
    check(typeof p?.externalId === "string" && /^BV[a-zA-Z0-9]{10}$/.test(p.externalId) && !ids.has(p.externalId) &&
      typeof p.title === "string" && p.title.trim() && p.title.length <= 300 &&
      typeof p.publishedAt === "string" && /^\d{4}-\d\d-\d\dT/.test(p.publishedAt) &&
      Number.isFinite(Date.parse(p.publishedAt)) && Date.parse(p.publishedAt) <= Date.now(), messages.invalid);
    ids.add(p.externalId);
    const names = POST_KEYS.filter(k => p.values?.[k] != null);
    check(names.length && names.every(k => Number.isSafeInteger(p.values[k]) && p.values[k] >= 0), messages.invalid);
    sheets.push({ name: "公开稿件", rows: [["BVID", "稿件标题", "发布时间", ...names],
      [p.externalId, p.title, p.publishedAt, ...names.map(k => p.values[k])]] });
  }
  const parsed = parseSyncSheets(state, a, sheets, { day, mode: "total" });
  check(parsed.rows.some(row => !row.publicationId && row.metric === "粉丝数"), messages.invalid);
  return parsed;
}

async function syncOfficial(ctx, a, automatic = false, send = post) {
  const config = binding(ctx, a);
  check(config, "请先连接官方数据服务。");
  active(ctx, a, config);
  if (automatic && (!config.automatic || Date.now() - Number(config.attempt || 0) < INTERVAL)) return null;
  const jobs = running.get(ctx.plugin) || new Set();
  running.set(ctx.plugin, jobs);
  if (jobs.has(config.ref) && automatic) return null;
  check(!jobs.has(config.ref), "此账号正在连接官方服务。");
  jobs.add(config.ref);
  const guard = () => active(ctx, a, config);
  try {
    check(await ctx.isFresh(), "账号已变化，请重试。");
    guard();
    const auth = readCredential(ctx, a, config);
    const data = await call(send, config.origin, "metrics", { provider: config.provider }, auth.token);
    guard();
    if (auth.subject !== data.subject) throw problem("denied");
    const state = ctx.state;
    const parsed = parseOfficial(state, a, data, ctx.today(), config.archives);
    // New titles stay local to the preview until the owner accepts them.
    const unknown = new Set(parsed.publications.map(p => p.id));
    const rows = parsed.rows.filter(m => !unknown.has(m.publicationId));
    const plan = planSync(state, { rows });
    const selected = new Map(plan.conflicts.filter(e => e.prev?.source === "official" && e.choices.length === 1).map(e => [e.key, 0]));
    const skipped = plan.conflicts.length - selected.size;
    const added = plan.newCount + selected.size ? await commit(ctx, a, state, plan, selected, "official", guard) : 0;
    const pending = unknown.size;
    update(ctx, a, config, { attempt: Date.now(), success: Date.now(), pending, skipped, invalid: parsed.issues.length, issue: "" });
    const review = !automatic && pending ? { ...parsed, rows: parsed.rows.filter(m => unknown.has(m.publicationId)) } : null;
    return { added, skipped, pending, invalid: parsed.issues.length, review, guard };
  } catch (e) {
    const type = Object.hasOwn(messages, e.type) ? e.type : "unavailable";
    if (!ctx.closed && binding(ctx, a)?.revision === config.revision && validOwner(ctx, a)) {
      const pause = ["denied", "expired", "scope"].includes(type);
      update(ctx, a, config, { attempt: Date.now(), issue: type, automatic: !pause && config.automatic });
    }
    throw problem(type);
  } finally {
    jobs.delete(config.ref);
  }
}

async function officialDue(ctx) {
  for (const a of ctx.state.accounts) {
    if (ctx.closed) return;
    const before = binding(ctx, a);
    if (!a.active || !before?.automatic || before.stale) continue;
    try {
      const r = await syncOfficial(ctx, a, true);
      if (r && (r.added || r.pending > (before.pending || 0) || r.invalid > (before.invalid || 0) || r.skipped > (before.skipped || 0))) {
        ctx.notice(a.platform + " · 官方数据更新 " + r.added + " 项" +
          (r.pending || r.invalid || r.skipped ? "，有待确认或已跳过的记录，请在数据中心查看。" : "。"));
      }
    } catch (e) {
      if (!ctx.closed && !before.issue) ctx.notice(a.platform + " · " + (messages[e.type] || messages.unavailable));
    }
  }
}

module.exports = { PROVIDERS, binding, available, begin, syncOfficial, officialDue, setAutomatic, disconnect, forget,
  messages, authorizeURL, originOf, parseOfficial, post, update };
