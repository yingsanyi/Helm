const { createId } = require("./id-utils.js");
const { check } = require("./helm-social-model.js");

const stamped = () => new Date().toISOString();
const LOOKUP = {
  scheduled: "已排期", ready: "待发布", review: "待复核", submitted: "审核中",
  published: "已公开", unknown: "待核实", failed: "未通过", cancelled: "已取消"
};
const pending = pub => ["scheduled", "ready", "review", "failed"].includes(pub.status);
const mine = (items, brandId, id) => items.find(r => r.id === id && r.brandId === brandId);

function revoked(state, work) {
  return !!work?.shareIds?.some(id => !state.shares.some(s => s.id === id && s.targetBrandId === work.brandId && s.revoked === false));
}

function shareWork(state, brandId, id, targetBrandId, parts) {
  const work = mine(state.works, brandId, id);
  check(work && !work.shareIds?.length && brandId !== targetBrandId && state.brands.some(b => b.id === targetBrandId),
    "请从原品牌选择另一品牌共享，不能转授其他品牌的资料。");
  check(parts.body && work.body || parts.assets && work.assetPaths?.length, "请至少选择一项可用的内容。");
  check(!state.shares.some(s => s.workId === id && s.targetBrandId === targetBrandId && !s.revoked),
    "该品牌已获得此稿件的共享，请先核对原授权。");
  state.shares.push({
    id: createId("share"), brandId, targetBrandId, workId: id, revoked: false,
    title: work.title, body: parts.body ? work.body : "", assetPaths: parts.assets ? work.assetPaths.slice() : [],
    sourcePaths: [], versionId: work.versionId, createdAt: stamped()
  });
}

function revokeShare(state, brandId, id) {
  const share = mine(state.shares, brandId, id);
  check(share && !share.revoked, "共享已失效。");
  share.revoked = true;
  share.revokedAt = stamped();
  share.body = "";
  share.assetPaths = [];
  for (const work of state.works) {
    if (!work.shareIds?.includes(id)) continue;
    for (const pub of state.publications) {
      if (pub.workId === work.id && pending(pub)) {
        pub.status = "review";
        pub.confirmedAt = "";
        pub.updatedAt = share.revokedAt;
      }
    }
  }
}

function saveWork(state, draft) {
  check(draft.title.trim(), "请填写稿件标题。");
  if (draft.topicId) check(mine(state.topics, draft.brandId, draft.topicId)?.status === "accepted", "请先采纳这个选题。");
  const index = state.works.findIndex(w => w.id === draft.id);
  const previous = state.works[index];
  const work = { ...draft, versionId: createId("version"), updatedAt: stamped() };
  if (!previous) {
    work.createdAt = work.updatedAt;
    state.works.push(work);
  } else {
    check(previous.brandId === draft.brandId && previous.versionId === draft.versionId, "原稿已更新，请重新打开。");
    state.works[index] = work;
    for (const pub of state.publications) {
      if (pub.workId === work.id && pending(pub)) {
        pub.status = "review";
        pub.confirmedAt = "";
        pub.updatedAt = work.updatedAt;
      }
    }
  }
  return work;
}

// Publication rows hold snapshots, never getters into a live work. Editing one
// account's copy must leave an earlier release and its analytics untouched.
function planPublication(state, work, account, fields, previous) {
  const source = mine(state.works, work.brandId, work.id);
  const owner = mine(state.accounts, work.brandId, account.id);
  check(source && source.versionId === work.versionId && owner?.active && owner.platform === account.platform, "稿件或账号已变化，请重新选择。");
  check(fields.title.trim() && (fields.body.trim() || source.assetPaths?.length), "请填写发布标题和正文或添加素材。");
  if (fields.scheduledAt) check(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(fields.scheduledAt) &&
    Number.isFinite(Date.parse(fields.scheduledAt)), "请检查计划时间。");
  if (previous) check(pending(previous) && previous.workId === source.id && previous.accountId === account.id, "这条记录不能再改期。");
  const now = stamped();
  const row = {
    id: previous?.id || createId("release"), brandId: source.brandId, accountId: owner.id, platform: account.platform,
    workId: source.id, versionId: source.versionId, title: fields.title.trim(), body: fields.body,
    originPaths: [...(source.originPaths || [])], shareIds: [...(source.shareIds || [])], sourcePaths: [...(source.sourcePaths || [])],
    cover: fields.cover || "", tags: fields.tags || "", assetPaths: [...(source.assetPaths || [])],
    scheduledAt: fields.scheduledAt || "", zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    status: previous?.status === "review" || revoked(state, work) ? "review" : fields.scheduledAt ? "scheduled" : "ready",
    accountIdentity: owner.identity || "", attempts: previous?.attempts || [], publishedAt: "", url: "", externalId: "",
    createdAt: previous?.createdAt || now, updatedAt: now, confirmedAt: ""
  };
  if (previous) Object.assign(previous, row);
  else state.publications.push(row);
  return row;
}

function validateRelease(state, row) {
  const owner = mine(state.accounts, row.brandId, row.accountId);
  check(owner?.active && owner.platform === row.platform && (owner.identity || "") === row.accountIdentity, "账号已停用或标识有变，请核对并重新保存排期。");
  const work = mine(state.works, row.brandId, row.workId);
  check(work && row.versionId === work.versionId, "原稿已有新版本，请先编辑发布内容并核对版本。");
  return { work, owner };
}

function reviewKey(state, work) {
  return JSON.stringify((work.shareIds || []).map(id => {
    const share = state.shares.find(s => s.id === id && s.targetBrandId === work.brandId);
    return [id, share ? (share.revoked ? share.revokedAt || "revoked" : "allowed") : "missing"];
  }));
}

function changeRelease(state, id, action, data = {}) {
  const row = state.publications.find(r => r.id === id);
  check(row && !["published", "cancelled"].includes(row.status), "这条记录已结束。");
  const now = stamped();
  if (action === "cancel") {
    check(pending(row), "请先核实平台处理结果。");
    row.status = "cancelled";
  } else if (action === "confirm") {
    const { work } = validateRelease(state, row);
    check(pending(row) && (!revoked(state, work) || data.reviewed), "请先复核稿件与共享资料。");
    row.status = "ready";
    row.confirmedAt = now;
    row.reviewKey = reviewKey(state, work);
    row.mediaStamp = data.mediaStamp || "";
  } else if (action === "handoff") {
    const { work } = validateRelease(state, row);
    check(row.reviewKey === reviewKey(state, work), "共享范围已改变，请重新复核。");
    check(row.mediaStamp === (data.mediaStamp || ""), "素材已变化，请重新复核。");
    check(row.status === "ready" && row.confirmedAt && data.verified === true, "请先核对本次身份及终稿。");
    row.status = "unknown";
    row.attempts.push({ id: createId("attempt"), at: now, type: "manual" });
  } else {
    check(["submitted", "unknown"].includes(row.status), "请先完成发布核对。");
    check(["published", "failed", "submitted", "notSent"].includes(action));
    if (action === "published") {
      const owner = mine(state.accounts, row.brandId, row.accountId);
      check(owner?.platform === row.platform && (owner.deleted === true || (owner.identity || "") === row.accountIdentity), "账号标识与本次交稿不一致，请先核实原账号。");
      const url = publicUrl(data.url, row.platform);
      const day = Date.parse(data.publishedAt);
      check(url && Number.isFinite(day) && day <= Date.now() + 60000, "请核对实际公开时间和本平台作品链接（HTTPS）。");
      check(!state.publications.some(p => p.id !== id && p.platform === row.platform &&
        (p.url === url || data.externalId && p.externalId === data.externalId)), "该作品已登记，请核对平台链接和作品编号。");
      row.url = url;
      row.externalId = data.externalId || "";
      row.publishedAt = new Date(day).toISOString();
    }
    row.status = action === "notSent" ? "review" : action;
    if (["failed", "notSent"].includes(action)) row.confirmedAt = "";
    row.attempts.push({ id: createId("result"), at: now, type: action, note: data.note || "" });
  }
  row.updatedAt = now;
  return row;
}

function publicUrl(input, platform) {
  try {
    const url = new URL(String(input).trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname === "/") return "";
    const domains = { "小红书": ["xiaohongshu.com", "xhslink.com"], "抖音": ["douyin.com", "iesdouyin.com"], "B站": ["bilibili.com", "b23.tv"] };
    if (Object.hasOwn(domains, platform) && !domains[platform].some(d => url.hostname === d || url.hostname.endsWith("." + d))) return "";
    url.hash = "";
    url.search = "";
    return url.toString();
  } catch { return ""; }
}

module.exports = { LOOKUP, pending, mine, revoked, shareWork, revokeShare, saveWork, planPublication, validateRelease, changeRelease, publicUrl, reviewKey };
