const {
  WORKSPACE_EXT, encryptWorkspace, unlockWorkspace, encryptWorkspaceWithKey
} = require("./secure-workspace.js");

// The reminder remembers only the opaque container ID and the earliest pending day.
// All business data, including review history and record counts, stays inside.
const ENTRY = "records.helm-journal";
const CONTAINER_NAME = "投资手记";
const CONTAINER_ID = /^[a-f0-9]{32}$/;
const queues = new WeakMap();

class JournalError extends Error {}

function todayKey(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

function isDay(day) {
  if (typeof day !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const [year, month, date] = day.split("-").map(Number);
  return todayKey(new Date(year, month - 1, date)) === day;
}

function emptyJournal() {
  return { version: 1, snapshots: [], decisions: [] };
}

function hasText(value) {
  return typeof value === "string" && !!value.trim();
}

function checkNumber(value) {
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 100;
}

function checkSnapshot(snapshot) {
  if (!snapshot || !isDay(snapshot.date) || !checkNumber(snapshot.total) ||
      !(snapshot.change === null || checkNumber(snapshot.change)) ||
      !(snapshot.balance === null || checkNumber(snapshot.balance))) {
    throw new JournalError("请核对记录日期、金额和比例。");
  }
}

function checkDecision(decision) {
  if (!decision || !isDay(decision.date) || !hasText(decision.title) ||
      !hasText(decision.judgment) || !hasText(decision.reason) ||
      typeof decision.mood !== "string" || typeof decision.observation !== "string" ||
      !isDay(decision.reviewDate) || !Array.isArray(decision.reviews)) {
    throw new JournalError("请填写研究对象、判断、理由和有效复盘日期。");
  }
}

function checkReview(review) {
  if (!review || !isDay(review.date) || !["done", "continue", "defer"].includes(review.status) ||
      typeof review.text !== "string" || (review.status !== "defer" && !hasText(review.text))) {
    throw new JournalError("请填写复盘内容。");
  }
  if (review.status === "done" ? review.nextDate !== "" : !isDay(review.nextDate)) {
    throw new JournalError("请核对下一次复盘日期。");
  }
}

function readJournal(unlocked) {
  const { entries, name, sourcePath } = unlocked;
  if (sourcePath || name !== CONTAINER_NAME || entries.length !== 1 || entries[0].path !== ENTRY) {
    throw new JournalError("所选文件不是投资手记，未修改文件。");
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(entries[0].bytes);
    const book = JSON.parse(raw);
    if (book?.version !== 1 || !Array.isArray(book.snapshots) || !Array.isArray(book.decisions)) throw new Error();
    book.snapshots.forEach(checkSnapshot);
    for (const decision of book.decisions) {
      checkDecision(decision);
      decision.reviews.forEach(checkReview);
    }
    return book;
  } catch {
    throw new JournalError("无法识别手记版本或内容，原文件已保留。");
  }
}

function pendingDay(decision) {
  const last = decision.reviews[decision.reviews.length - 1];
  return last ? last.nextDate : decision.reviewDate;
}

function earliestReview(book) {
  let earliest = "";
  for (const decision of book.decisions) {
    const date = pendingDay(decision);
    if (date && (!earliest || date < earliest)) earliest = date;
  }
  return earliest;
}

function isReviewDue(plugin, now = new Date()) {
  const meta = plugin?.hostData?.sunJournal;
  return !!meta && CONTAINER_ID.test(meta.id) && isDay(meta.nextReview) && meta.nextReview <= todayKey(now);
}

function appendJournal(book, action) {
  const item = action.item;
  if (action.type === "snapshot") {
    checkSnapshot(item);
    const snapshots = [...book.snapshots, item].sort((a, b) => a.date.localeCompare(b.date));
    return { ...book, snapshots };
  }
  if (action.type === "decision") {
    const decision = { ...item, reviews: [] };
    checkDecision(decision);
    return { ...book, decisions: [...book.decisions, decision] };
  }
  if (action.type !== "review" || !Number.isInteger(action.index) || !book.decisions[action.index]) {
    throw new JournalError("未找到原判断，请重新打开手记。");
  }
  checkReview(item);
  const decisions = book.decisions.slice();
  const previous = decisions[action.index];
  if (item.status === "defer" && item.nextDate <= pendingDay(previous)) {
    throw new JournalError("延期日期需要晚于原复盘日期。");
  }
  decisions[action.index] = { ...previous, reviews: [...previous.reviews, item] };
  return { ...book, decisions };
}

function containerPath(id, folder = "") {
  if (typeof id !== "string" || !CONTAINER_ID.test(id)) throw new JournalError("手记关联无效，未访问其他文件。");
  return (folder ? folder + "/" : "") + "helm-" + id + "." + WORKSPACE_EXT;
}

// A missing legacy setting may point at an existing root file. A configured
// folder that has become unavailable must never fall back to the root.
function journalFolder(plugin) {
  const folder = plugin.moduleFolder?.("finance");
  const configured = plugin.settings?.folderBindings?.finance;
  if (configured != null && folder !== configured) return null;
  return folder ?? "";
}

function availableIds(vault, folder = "") {
  if (folder === null) return [];
  const dir = folder ? vault.getAbstractFileByPath(folder) : vault.getRoot?.();
  const prefix = folder ? folder + "/" : "";
  const ids = [];
  for (const file of dir?.children ?? vault.getFiles()) {
    if (Array.isArray(file.children) || !file.path.startsWith(prefix)) continue;
    const match = /^helm-([a-f0-9]{32})\.helm-workspace$/.exec(file.path.slice(prefix.length));
    if (match) ids.push(match[1]);
  }
  return ids;
}

async function seal(book, session, options, password) {
  const bytes = new TextEncoder().encode(JSON.stringify(book));
  const entries = [{ path: ENTRY, bytes }];
  const metadata = { name: CONTAINER_NAME };
  try {
    if (!session) return await encryptWorkspace(entries, password, { ...options, metadata });
    return await encryptWorkspaceWithKey(entries, session.key, session.metadata, options.crypto, { metadata });
  } finally {
    bytes.fill(0);
  }
}

// Serialize binding, creation and reminder updates across popouts. vault.process also
// compares the complete original envelope for changes outside this queue.
function withJournalLock(vault, operation) {
  const pending = queues.get(vault) || Promise.resolve();
  const result = pending.then(operation);
  const end = result.catch(() => {});
  queues.set(vault, end);
  end.then(() => {
    if (queues.get(vault) === end) queues.delete(vault);
  });
  return result;
}

async function publish(plugin, data, id, book) {
  const previous = data.sunJournal;
  const day = earliestReview(book);
  if (previous?.id === id && previous.nextReview === (day || undefined)) return true;
  const next = day ? { id, nextReview: day } : { id };
  data.sunJournal = next;
  try {
    await plugin.writeHostData();
    return true;
  } catch {
    if (data.sunJournal === next) {
      if (previous === undefined) delete data.sunJournal;
      else data.sunJournal = previous;
    }
    return false;
  }
}

class InvestmentSession {
  constructor(plugin, options = {}) {
    this.plugin = plugin;
    this.vault = plugin.app.vault;
    this.folder = journalFolder(plugin);
    this.options = { crypto: globalThis.crypto, ...options };
    this.closed = false;
    this.state = null;
    this.reminderSaved = true;
  }

  checkActive() {
    if (this.closed) throw new JournalError("手记已锁定。");
  }

  checkLocation(id, file) {
    if (this.folder === null || this.folder !== journalFolder(this.plugin)) {
      throw new JournalError("理财目录已变更或不可用，请核对目录后重新打开。");
    }
    if (id === undefined) return;
    const path = containerPath(id, this.folder);
    if (file?.path !== path || Array.isArray(file.children) || this.vault.getAbstractFileByPath(path) !== file) {
      throw new JournalError("手记位置有变化，请核对原密文文件后重新打开。");
    }
  }

  async readEnvelope(id, file) {
    this.checkLocation(id, file);
    const envelope = await this.vault.read(file);
    this.checkLocation(id, file);
    return envelope;
  }

  unlock(password, mode = "open", recoveryId) {
    return withJournalLock(this.vault, async () => {
      this.checkActive();
      if (this.state) throw new JournalError("手记已打开。");
      const data = await this.plugin.readHostData();
      this.checkActive();
      this.checkLocation();
      const bound = data.sunJournal;
      if (mode !== "open" && bound != null) throw new JournalError("已有投资手记，请重新打开并解锁。");
      let id = bound?.id;
      let file;
      let initial;
      if (mode === "create") {
        if (!this.folder) throw new JournalError("请先绑定理财目录，再创建投资手记。");
        if (!password || password.length < 8) throw new JournalError("请设置至少 8 个字符的密码。");
        const random = this.options.crypto.getRandomValues(new Uint8Array(16));
        id = Array.from(random, b => b.toString(16).padStart(2, "0")).join("");
        initial = await seal(emptyJournal(), null, this.options, password);
        this.checkActive();
        this.checkLocation();
        if (data.sunJournal !== bound) throw new JournalError("已有投资手记，请重新打开并解锁。");
        file = await this.vault.create(containerPath(id, this.folder), initial);
      } else {
        if (mode === "recover") id = recoveryId;
        file = this.vault.getAbstractFileByPath(containerPath(id, this.folder));
        if (!file) throw new JournalError("未找到已关联的手记，请检查同步状态或恢复原密文文件。");
      }
      const envelope = await this.readEnvelope(id, file);
      if (mode === "create" && envelope !== initial) throw new JournalError("新建手记核验失败，请检查文件后重新关联。");
      this.checkActive();
      const unlocked = await unlockWorkspace(envelope, password, this.options);
      try {
        this.checkActive();
        const book = readJournal(unlocked);
        if (await this.readEnvelope(id, file) !== envelope || data.sunJournal !== bound || (bound && bound.id !== id)) {
          throw new JournalError("手记已在其他窗口更改，请重新解锁。");
        }
        this.checkActive();
        this.checkLocation(id, file);
        this.reminderSaved = await publish(this.plugin, data, id, book);
        if (!this.reminderSaved && !bound) throw new JournalError("关联保存失败。请重新打开并选择已有手记。");
        this.checkActive();
        this.checkLocation(id, file);
        this.state = { id, file, envelope, key: unlocked.key, metadata: unlocked.metadata, book };
      } finally {
        for (const entry of unlocked.entries) entry.bytes.fill(0);
        if (!this.state) unlocked.metadata.salt.fill(0);
      }
    });
  }

  save(action) {
    return withJournalLock(this.vault, async () => {
      this.checkActive();
      const current = this.state;
      if (!current) throw new JournalError("请先解锁手记。");
      const { id, file } = current;
      const book = appendJournal(current.book, action);
      const envelope = await seal(book, current, this.options);
      const data = await this.plugin.readHostData();
      const checkTarget = () => {
        this.checkLocation(id, file);
        if (data.sunJournal?.id !== id) throw new JournalError("手记关联已更改，请重新打开。");
      };
      this.checkActive();
      checkTarget();
      await this.vault.process(file, original => {
        this.checkActive();
        checkTarget();
        if (original !== current.envelope) throw new JournalError("其他窗口已修改手记，未覆盖。请重新解锁后再试。");
        return envelope;
      });
      if (await this.readEnvelope(id, file) !== envelope) {
        throw new JournalError("保存后核验失败，请重新解锁检查内容。");
      }
      checkTarget();
      // If the modal closed during the write, finish publishing the verified
      // reminder without reopening the view or retaining any unlocked state.
      if (!this.closed) this.state = { ...current, envelope, book };
      this.reminderSaved = await publish(this.plugin, data, id, book);
    });
  }

  lock() {
    this.closed = true;
    if (this.state) this.state.metadata.salt.fill(0);
    this.state = null;
  }
}

module.exports = {
  InvestmentSession, JournalError, availableIds, containerPath, withJournalLock, isReviewDue, pendingDay,
  todayKey, earliestReview, emptyJournal, appendJournal
};
