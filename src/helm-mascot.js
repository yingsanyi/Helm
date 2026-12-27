/* =====================================================================
   Helm 舵轮 · AI 伙伴 / 桌宠「舵豆 (Helmie)」交互与 AI 对话控制器
   - 纯函数工具：配置归一化、隐私安全的笔记上下文提取、本地历史会话管理、
     完整 Markdown 回退渲染、窗口尺寸与停靠坐标裁剪
   - HelmMascotController：右下角可拖拽/可收纳悬浮桌宠 + 可调大小 AI 伴侣浮窗
   - 优先使用 Obsidian 原生 MarkdownRenderer 完整渲染（标题/公式/代码块/表格）
   - 对话历史自动保存在本地插件目录 mascot-history.json，不污染 Vault 笔记
   ===================================================================== */

const { DEFAULT_THEME } = require("./helm-themes.js");
const { setHtml } = require("./dom-utils.js");
const BoardBundle = require("../vendor/helm-board-core.js");
const { isAiExcludedPath, stripEncryptedBlocks, stripFrontmatter } = require("./privacy-boundary.js");
const {
  DEFAULT_MASCOT_NAME,
  DEFAULT_MASCOT_SIZE,
  MASCOT_STATES,
  normalizeMascotState,
  normalizeMascotSize,
  getMascotStateMeta,
  getMascotSizeMeta,
  renderMascotSvg,
  renderMascotAvatarSvg
} = require("./helm-mascot-svg.js");

const BOARD_ID = "helm-board";
const NOTES_ID = "helm-notes";
const MAX_ACTIVE_NOTE_CHARS = 8000;
const MAX_CONTEXT_MESSAGES = 16;
const MAX_SAVED_CONVERSATIONS = 60;
const MAX_MESSAGES_PER_CONVERSATION = 80;
const IDLE_SLEEP_MS = 120 * 1000;
const HISTORY_FILE_NAME = "mascot-history.json";

const DEFAULT_PANEL_SIZE = { width: 400, height: 540 };
const MIN_PANEL_WIDTH = 310;
const MIN_PANEL_HEIGHT = 360;

const DEFAULT_MASCOT_SETTINGS = {
  enabled: true,
  name: DEFAULT_MASCOT_NAME,
  size: DEFAULT_MASCOT_SIZE,
  autoMood: true,
  minimized: false,
  position: null,
  panelSize: null
};

const PET_LINES = [
  "嘿嘿，头顶嫩芽又长高了一点点！",
  "稳住舵轮，一条一条慢慢来~",
  "今天也有好好沉淀想法呢！",
  "摸摸头充电完成，随时听你差遣！",
  "埋在本地踏实成长，灵感总会发芽的~"
];

const GREETING_LINES = [
  "嗨，舵豆在岗！今天想整理哪篇笔记？",
  "工作台风平浪静，有灵感随时记下来哦~",
  "需要我帮你总结当前笔记或提炼待办吗？"
];

/* ---------------- 配置与几何尺寸纯函数 ---------------- */

function normalizeMascotSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const cleanName = String(src.name == null ? DEFAULT_MASCOT_NAME : src.name).trim().slice(0, 20) || DEFAULT_MASCOT_NAME;
  let position = null;
  if (src.position && typeof src.position === "object") {
    const right = Number(src.position.right);
    const bottom = Number(src.position.bottom);
    if (Number.isFinite(right) && Number.isFinite(bottom)) {
      position = { right: Math.round(right), bottom: Math.round(bottom) };
    }
  }
  let panelSize = null;
  if (src.panelSize && typeof src.panelSize === "object") {
    const width = Number(src.panelSize.width);
    const height = Number(src.panelSize.height);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      panelSize = { width: Math.round(width), height: Math.round(height) };
    }
  }
  return {
    enabled: src.enabled !== false,
    name: cleanName,
    size: normalizeMascotSize(src.size),
    autoMood: src.autoMood !== false,
    minimized: !!src.minimized,
    position,
    panelSize
  };
}

function clampDockPosition(pos, viewportW, viewportH, dockSize) {
  const vw = Math.max(320, Number(viewportW) || 1280);
  const vh = Math.max(240, Number(viewportH) || 720);
  const size = Math.max(40, Number(dockSize) || 74);
  const minRight = 14;
  const maxRight = Math.max(minRight, vw - size - 14);
  const minBottom = 34;
  const maxBottom = Math.max(minBottom, vh - size - 48);
  const right = Math.min(maxRight, Math.max(minRight, Number(pos && pos.right) || 22));
  const bottom = Math.min(maxBottom, Math.max(minBottom, Number(pos && pos.bottom) || 44));
  return { right: Math.round(right), bottom: Math.round(bottom) };
}

function clampPanelSize(size, viewportW, viewportH) {
  const vw = Math.max(340, Number(viewportW) || 1280);
  const vh = Math.max(400, Number(viewportH) || 720);
  const maxW = Math.min(820, Math.max(MIN_PANEL_WIDTH, vw - 28));
  const maxH = Math.min(860, Math.max(MIN_PANEL_HEIGHT, vh - 56));
  const rawW = Number(size && size.width);
  const rawH = Number(size && size.height);
  const width = Math.min(maxW, Math.max(MIN_PANEL_WIDTH, Number.isFinite(rawW) && rawW > 0 ? rawW : DEFAULT_PANEL_SIZE.width));
  const height = Math.min(maxH, Math.max(MIN_PANEL_HEIGHT, Number.isFinite(rawH) && rawH > 0 ? rawH : DEFAULT_PANEL_SIZE.height));
  return { width: Math.round(width), height: Math.round(height) };
}

/* ---------------- 本地历史对话纯函数引擎 ---------------- */

function generateConversationId() {
  return "conv_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

function deriveConversationTitle(messages, fallbackNote) {
  const list = Array.isArray(messages) ? messages : [];
  const firstUser = list.find((m) => m && m.role === "user" && String(m.content || "").trim());
  const source = firstUser ? String(firstUser.content) : String(fallbackNote || "");
  const clean = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "新对话";
  return clean.length > 24 ? clean.slice(0, 24) + "…" : clean;
}

function normalizeMessageRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const role = raw.role === "user" ? "user" : (raw.role === "assistant" ? "assistant" : "");
  const content = String(raw.content == null ? "" : raw.content);
  if (!role || !content.trim()) return null;
  const item = {
    role,
    content,
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : Date.now()
  };
  if (raw.noteNotice) item.noteNotice = String(raw.noteNotice);
  if (raw.error) item.error = true;
  if (raw.needsSetup) item.needsSetup = true;
  return item;
}

function normalizeConversationRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim() || generateConversationId();
  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .map(normalizeMessageRecord)
    .filter(Boolean)
    .slice(-MAX_MESSAGES_PER_CONVERSATION);
  if (!messages.length) return null;
  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  const notePath = String(raw.notePath || "").trim();
  const title = String(raw.title || "").trim().slice(0, 40) || deriveConversationTitle(messages, notePath);
  return { id, title, createdAt, updatedAt, notePath, messages };
}

function normalizeHistoryStore(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const seen = new Set();
  const conversations = [];
  for (const item of Array.isArray(src.conversations) ? src.conversations : []) {
    const conv = normalizeConversationRecord(item);
    if (!conv || seen.has(conv.id)) continue;
    seen.add(conv.id);
    conversations.push(conv);
  }
  conversations.sort((a, b) => b.updatedAt - a.updatedAt);
  const trimmed = conversations.slice(0, MAX_SAVED_CONVERSATIONS);
  const activeId = trimmed.some((c) => c.id === src.activeId)
    ? src.activeId
    : (trimmed[0] ? trimmed[0].id : "");
  return { version: 1, activeId, conversations: trimmed };
}

function upsertConversation(store, convInput) {
  const base = normalizeHistoryStore(store);
  const conv = normalizeConversationRecord(convInput);
  if (!conv) return base;
  const rest = base.conversations.filter((c) => c.id !== conv.id);
  const next = [conv, ...rest]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SAVED_CONVERSATIONS);
  return { version: 1, activeId: conv.id, conversations: next };
}

function deleteConversation(store, convId) {
  const base = normalizeHistoryStore(store);
  const next = base.conversations.filter((c) => c.id !== convId);
  const activeId = base.activeId === convId ? (next[0] ? next[0].id : "") : base.activeId;
  return { version: 1, activeId, conversations: next };
}

function formatHistoryTime(ts, nowTs) {
  const now = Number(nowTs) || Date.now();
  const t = Number(ts) || now;
  const diffSec = Math.max(0, Math.floor((now - t) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return Math.floor(diffSec / 60) + " 分钟前";
  const d = new Date(t);
  const ref = new Date(now);
  const pad = (n) => String(n).padStart(2, "0");
  const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
  if (d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth() && d.getDate() === ref.getDate()) {
    return "今天 " + hm;
  }
  const yest = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1);
  if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) {
    return "昨天 " + hm;
  }
  return (d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + hm;
}

/* ---------------- 隐私安全上下文提取 ---------------- */

async function collectSafeActiveNoteContext(app, excludedFolders, options) {
  const opts = options || {};
  const maxChars = Math.max(500, Number(opts.maxChars) || MAX_ACTIVE_NOTE_CHARS);
  const file = (opts.file) || (app && app.workspace && typeof app.workspace.getActiveFile === "function"
    ? app.workspace.getActiveFile()
    : null);
  if (!file) {
    return { status: "none", path: "", basename: "", text: "", truncated: false, reason: "" };
  }
  const filePath = String(file.path || "");
  const ext = String(file.extension || "").toLowerCase();
  if (ext === "helm-enc" || ext === "helm-file-enc" || ext === "helm-workspace") {
    return {
      status: "blocked",
      path: filePath,
      basename: file.basename || file.name || filePath,
      text: "",
      truncated: false,
      reason: "当前文件为 Helm 加密文件，已自动隔离，不会发送给 AI。"
    };
  }
  if (ext !== "md") {
    return {
      status: "unsupported",
      path: filePath,
      basename: file.basename || file.name || filePath,
      text: "",
      truncated: false,
      reason: "当前打开的文件不是 Markdown 笔记。"
    };
  }
  const cache = app && app.metadataCache && typeof app.metadataCache.getFileCache === "function"
    ? app.metadataCache.getFileCache(file)
    : null;
  if (!cache) {
    return {
      status: "blocked",
      path: filePath,
      basename: file.basename || filePath,
      text: "",
      truncated: false,
      reason: "当前笔记元数据尚未就绪，为避免隐私泄漏暂不读取正文。"
    };
  }
  if (isAiExcludedPath(filePath, cache.frontmatter || null, excludedFolders || [])) {
    return {
      status: "blocked",
      path: filePath,
      basename: file.basename || filePath,
      text: "",
      truncated: false,
      reason: "当前笔记受隐私保护（拾光 / 私密标记 / 排除目录），舵豆已自动拦截。"
    };
  }
  let raw = "";
  try {
    raw = await app.vault.cachedRead(file);
  } catch (error) {
    return {
      status: "blocked",
      path: filePath,
      basename: file.basename || filePath,
      text: "",
      truncated: false,
      reason: "读取当前笔记失败，未附带正文。"
    };
  }
  const strippedFm = stripFrontmatter(raw);
  const safeText = stripEncryptedBlocks(strippedFm).trim();
  const truncated = safeText.length > maxChars;
  const text = truncated ? safeText.slice(0, maxChars) : safeText;
  return {
    status: "ready",
    path: filePath,
    basename: file.basename || filePath,
    text,
    truncated,
    hadEncryptedBlocks: safeText.includes("[加密内容已从 AI 上下文中排除]"),
    reason: ""
  };
}

function buildMascotSystemPrompt(mascotName, noteContext) {
  const name = String(mascotName || DEFAULT_MASCOT_NAME).trim() || DEFAULT_MASCOT_NAME;
  const lines = [
    `你是「${name}」，Obsidian 插件 Helm（舵轮）内置的土豆原型 AI 伙伴兼桌面宠物。`,
    "性格：温和、机敏、务实、略带一点可爱的发芽土豆比喻（克制不油腻，不抢正文重点）。",
    "回答原则：",
    "1. 默认使用清晰简洁的中文（若用户用英文提问则用英文回答）。",
    "2. 结构清晰、直奔重点，使用规范 Markdown 排版，适合直接沉淀为笔记或速记卡片。",
    "3. 绝不编造未提供的笔记内容；若上下文显示部分加密内容已排除，尊重隐私不猜测。",
    "4. 提炼待办时，优先使用标准的 `- [ ] 任务内容` 清单格式，便于一键加入今日待办。"
  ];
  if (noteContext && noteContext.status === "ready" && noteContext.text) {
    lines.push(
      "",
      `【当前打开的笔记：${noteContext.path}${noteContext.truncated ? "（已截断）" : ""}】`,
      noteContext.text
    );
  }
  return lines.join("\n");
}

function resolveMascotAiProfile(plugin) {
  const board = plugin && plugin.childPlugins && plugin.childPlugins[BOARD_ID];
  const ai = board && board.settings && board.settings.ai;
  if (!ai) {
    return { error: "画布 AI 模块尚未就绪，请先在设置中检查 AI 配置。", needsSetup: true };
  }
  if (!ai.enabled) {
    return { error: "尚未开启 AI 总开关：请前往「设置 → Helm → 画布 → AI」启用 AI。", needsSetup: true };
  }
  const profile = BoardBundle && typeof BoardBundle.activeProfile === "function"
    ? BoardBundle.activeProfile(ai)
    : null;
  if (!profile || !profile.apiKey || !profile.model || !String(profile.baseUrl || "").trim()) {
    return {
      error: "还没有配置可用模型：前往「设置 → Helm → 画布 → AI」填写地址、API Key 并选择模型后即可对话。",
      needsSetup: true
    };
  }
  return { profile, needsSetup: false };
}

function extractTodoItemsFromReply(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const tasks = [];
  const seen = new Set();
  for (const raw of lines) {
    const m = /^\s*[-*]\s+\[\s\]\s+(.+)$/.exec(raw);
    if (!m) continue;
    const item = m[1].trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    tasks.push(item);
  }
  return tasks;
}

function friendlyMascotAiError(err) {
  const msg = String((err && err.message) || err || "");
  if (/abort/i.test(msg)) return "思考超时啦，请稍后再试一次~";
  if (/401|invalid.*key|api key|unauthorized/i.test(msg)) return "API 密钥无效或已过期，请在 Helm AI 设置里检查一下。";
  if (/402|insufficient|balance|quota|payment/i.test(msg)) return "模型账户额度不足，请检查服务商余额。";
  if (/404|model/i.test(msg)) return "上游未找到该模型，请在 Helm AI 设置里重新检测模型列表。";
  if (/429/i.test(msg)) return "请求太频繁触发限流啦，稍微歇两秒再试~";
  return msg.slice(0, 140) || "请求失败，请检查网络连接或模型配置。";
}

/* ---------------- 完整标准 DOM Markdown 回退渲染器 ---------------- */

function appendInlineMarkdown(parent, text, doc) {
  const source = String(text || "");
  const pattern = /(`[^`]+`|\$\$[^$]+\$\$|\$[^$\n]+\$|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > last) {
      parent.appendChild(doc.createTextNode(source.slice(last, match.index)));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const code = doc.createElement("code");
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if ((token.startsWith("$$") && token.endsWith("$$")) || (token.startsWith("$") && token.endsWith("$"))) {
      const span = doc.createElement("span");
      span.className = "helm-mascot-math";
      span.textContent = token.startsWith("$$") ? token.slice(2, -2).trim() : token.slice(1, -1).trim();
      parent.appendChild(span);
    } else if ((token.startsWith("**") && token.endsWith("**")) || (token.startsWith("__") && token.endsWith("__"))) {
      const strong = doc.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      const del = doc.createElement("del");
      del.textContent = token.slice(2, -2);
      parent.appendChild(del);
    } else if ((token.startsWith("*") && token.endsWith("*")) || (token.startsWith("_") && token.endsWith("_"))) {
      const em = doc.createElement("em");
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      let safeUrl = "";
      if (link) {
        try {
          const parsed = new URL(link[2].trim());
          if (["https:", "http:", "mailto:"].includes(parsed.protocol)) safeUrl = parsed.href;
        } catch (e) { /* ignore */ }
      }
      if (safeUrl) {
        const a = doc.createElement("a");
        a.textContent = link[1];
        a.href = safeUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        parent.appendChild(a);
      } else {
        parent.appendChild(doc.createTextNode(link ? link[1] : token));
      }
    }
    last = match.index + token.length;
  }
  if (last < source.length) {
    parent.appendChild(doc.createTextNode(source.slice(last)));
  }
}

function renderMarkdownFallback(container, markdown) {
  const doc = (container && container.ownerDocument) || document;
  container.textContent = "";
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  const isBlockStart = (l) => (
    /^\s*```/.test(l) ||
    /^\s*#{1,6}\s+/.test(l) ||
    /^\s*(?:---+|___+|\*\*\*+)\s*$/.test(l) ||
    /^\s*>\s?/.test(l) ||
    /^\s*(?:[-+*]|\d+[.)])\s+/.test(l) ||
    /^\s*\$\$\s*$/.test(l)
  );

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    // 代码围栏
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      const lang = fence[1].trim();
      const buf = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i += 1;
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      if (lang) code.className = "language-" + lang.replace(/[^a-zA-Z0-9_-]/g, "");
      code.textContent = buf.join("\n");
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    // 块级公式 $$ ... $$
    if (/^\s*\$\$\s*$/.test(line)) {
      const buf = [];
      i += 1;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i += 1;
      const box = doc.createElement("div");
      box.className = "helm-mascot-math-block";
      box.textContent = buf.join("\n").trim();
      container.appendChild(box);
      continue;
    }

    // 标题 # ~ ######
    const heading = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const h = doc.createElement("h" + heading[1].length);
      appendInlineMarkdown(h, heading[2], doc);
      container.appendChild(h);
      i += 1;
      continue;
    }

    // 分隔线
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      container.appendChild(doc.createElement("hr"));
      i += 1;
      continue;
    }

    // 引用块
    if (/^\s*>\s?/.test(line)) {
      const bq = doc.createElement("blockquote");
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        const p = doc.createElement("p");
        appendInlineMarkdown(p, lines[i].replace(/^\s*>\s?/, ""), doc);
        bq.appendChild(p);
        i += 1;
      }
      container.appendChild(bq);
      continue;
    }

    // GFM 表格
    if (i + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const splitCells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const headers = splitCells(line);
      i += 2;
      const tableWrap = doc.createElement("div");
      tableWrap.className = "helm-mascot-table-wrap";
      const table = doc.createElement("table");
      const thead = doc.createElement("thead");
      const hr = doc.createElement("tr");
      headers.forEach((cell) => {
        const th = doc.createElement("th");
        appendInlineMarkdown(th, cell, doc);
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      table.appendChild(thead);
      const tbody = doc.createElement("tbody");
      while (i < lines.length && lines[i].includes("|")) {
        const vals = splitCells(lines[i++]);
        const tr = doc.createElement("tr");
        headers.forEach((_, idx) => {
          const td = doc.createElement("td");
          appendInlineMarkdown(td, vals[idx] || "", doc);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      container.appendChild(tableWrap);
      continue;
    }

    // 有序 / 无序 / 任务列表
    const listStart = /^\s*(?:([-+*])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (listStart) {
      const ordered = !!listStart[2];
      const list = doc.createElement(ordered ? "ol" : "ul");
      while (i < lines.length) {
        const item = /^\s*(?:([-+*])|(\d+)[.)])\s+(.*)$/.exec(lines[i]);
        if (!item || Boolean(item[2]) !== ordered) break;
        const li = doc.createElement("li");
        const task = /^\[([ xX])\]\s+(.*)$/.exec(item[3]);
        if (task) {
          const mark = doc.createElement("span");
          mark.className = "helm-mascot-task-mark";
          mark.textContent = task[1].toLowerCase() === "x" ? "☑ " : "☐ ";
          li.appendChild(mark);
          appendInlineMarkdown(li, task[2], doc);
        } else {
          appendInlineMarkdown(li, item[3], doc);
        }
        list.appendChild(li);
        i += 1;
      }
      container.appendChild(list);
      continue;
    }

    // 段落
    const pLines = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      pLines.push(lines[i++]);
    }
    const p = doc.createElement("p");
    pLines.forEach((seg, idx) => {
      if (idx > 0) p.appendChild(doc.createElement("br"));
      appendInlineMarkdown(p, seg, doc);
    });
    container.appendChild(p);
  }
}

/* ---------------- 桌宠与 AI 伴侣控制器 ---------------- */

class HelmMascotController {
  constructor(plugin, deps) {
    this.plugin = plugin;
    this.Notice = (deps && deps.Notice) || function () {};
    this.setIcon = (deps && deps.setIcon) || function () {};
    this.MarkdownRenderer = (deps && deps.MarkdownRenderer) || null;
    this.Component = (deps && deps.Component) || null;

    this.state = "idle";
    this.lockedManualState = null;
    this.panelOpen = false;
    this.historyOpen = false;
    this.historyQuery = "";
    this.confirmClearAll = false;
    this.attachNoteContext = true;
    this.busy = false;
    this.petCount = 0;

    // 本地历史状态
    this.historyStore = { version: 1, activeId: "", conversations: [] };
    this.historyLoaded = false;
    this.activeConvId = "";
    this.activeConvCreatedAt = Date.now();
    this.activeConvNotePath = "";
    this.messages = [];

    this._renderSeq = 0;
    this._mdComponent = null;
    this._panelRect = null;

    this.rootEl = null;
    this.dockEl = null;
    this.avatarBtn = null;
    this.bubbleEl = null;
    this.panelEl = null;
    this.messagesEl = null;
    this.inputEl = null;
    this.contextChipEl = null;
    this.contextTextEl = null;
    this.contextBadgeEl = null;
    this.headerAvatarEl = null;
    this.headerStateEl = null;
    this.headerNameEl = null;
    this.historyBtnEl = null;
    this.historyDrawerEl = null;
    this.historyListEl = null;
    this.historySearchEl = null;
    this.historyClearBtnEl = null;
    this.moodBarEl = null;
    this.hoverSleepBtnEl = null;
    this.hoverToolsEl = null;

    this._bubbleTimer = null;
    this._moodTimer = null;
    this._idleTimer = null;
    this._toolsHideTimer = null;
    this._resizeHandler = null;
    this._outsideClickHandler = null;
    this._doc = typeof document !== "undefined" ? document : null;
  }

  getConfig() {
    return normalizeMascotSettings(this.plugin && this.plugin.settings && this.plugin.settings.mascot);
  }

  getTheme() {
    return this.plugin && typeof this.plugin.currentTheme === "function"
      ? this.plugin.currentTheme()
      : DEFAULT_THEME;
  }

  getHistoryFilePath() {
    const manifestDir = this.plugin && this.plugin.manifest && this.plugin.manifest.dir;
    if (manifestDir) return String(manifestDir).replace(/\\/g, "/").replace(/\/+$/, "") + "/" + HISTORY_FILE_NAME;
    const configDir = this.plugin && this.plugin.app && this.plugin.app.vault && this.plugin.app.vault.configDir;
    const base = String(configDir || ".obsidian").replace(/\\/g, "/").replace(/\/+$/, "");
    return base + "/plugins/helm/" + HISTORY_FILE_NAME;
  }

  async ensureHistoryLoaded() {
    if (this.historyLoaded) return;
    this.historyLoaded = true;
    let raw = null;
    const adapter = this.plugin && this.plugin.app && this.plugin.app.vault && this.plugin.app.vault.adapter;
    const filePath = this.getHistoryFilePath();
    if (adapter && typeof adapter.read === "function") {
      try {
        const exists = typeof adapter.exists === "function" ? await adapter.exists(filePath) : true;
        if (exists) {
          const text = await adapter.read(filePath);
          if (text) raw = JSON.parse(text);
        }
      } catch (error) {
        raw = null;
      }
    }
    if (!raw && this.plugin && typeof this.plugin.readHostData === "function") {
      try {
        const hostData = await this.plugin.readHostData();
        if (hostData && hostData.mascotHistory) raw = hostData.mascotHistory;
      } catch (error) { /* ignore */ }
    }
    this.historyStore = normalizeHistoryStore(raw);
    if (!this.messages.length && this.historyStore.activeId) {
      const active = this.historyStore.conversations.find((c) => c.id === this.historyStore.activeId);
      if (active) {
        this.activeConvId = active.id;
        this.activeConvCreatedAt = active.createdAt;
        this.activeConvNotePath = active.notePath || "";
        this.messages = active.messages.map((m) => Object.assign({}, m));
      }
    }
    this.syncHistoryButton();
    if (this.panelOpen) {
      this.renderMessages();
      if (this.historyOpen) this.renderHistoryList();
    }
  }

  async saveHistoryStore() {
    const payload = JSON.stringify(this.historyStore, null, 2);
    const adapter = this.plugin && this.plugin.app && this.plugin.app.vault && this.plugin.app.vault.adapter;
    const filePath = this.getHistoryFilePath();
    if (adapter && typeof adapter.write === "function") {
      try {
        await adapter.write(filePath, payload);
        return;
      } catch (error) {
        // 回退到插件宿主数据
      }
    }
    if (this.plugin && typeof this.plugin.readHostData === "function" && typeof this.plugin.writeHostData === "function") {
      try {
        const hostData = await this.plugin.readHostData();
        hostData.mascotHistory = this.historyStore;
        await this.plugin.writeHostData();
      } catch (error) { /* ignore */ }
    }
  }

  async persistCurrentConversation() {
    const validMessages = this.messages.filter((m) => m && m.content && !m.needsSetup);
    if (!validMessages.length) return;
    if (!this.activeConvId) {
      this.activeConvId = generateConversationId();
      this.activeConvCreatedAt = Date.now();
    }
    const existing = this.historyStore.conversations.find((c) => c.id === this.activeConvId);
    const now = Date.now();
    const conv = {
      id: this.activeConvId,
      title: (existing && existing.title) || deriveConversationTitle(validMessages, this.activeConvNotePath),
      createdAt: existing ? existing.createdAt : this.activeConvCreatedAt,
      updatedAt: now,
      notePath: this.activeConvNotePath || (existing && existing.notePath) || "",
      messages: validMessages.slice(-MAX_MESSAGES_PER_CONVERSATION)
    };
    this.historyStore = upsertConversation(this.historyStore, conv);
    this.syncHistoryButton();
    if (this.historyOpen) this.renderHistoryList();
    await this.saveHistoryStore();
  }

  openDeskChat() {
    if (!this.rootEl) this.mount(!this.getConfig().enabled);
    this.setPanelOpen(true);
  }

  mount(panelOnly = false) {
    if (!this._doc || !this._doc.body) return;
    this.unmountDomOnly();
    const cfg = this.getConfig();
    if (!cfg.enabled && !panelOnly) return;

    const root = this._doc.createElement("div");
    root.className = "helm-mascot-root" + (panelOnly ? " is-panel-only" : "");
    root.dataset.helmTheme = this.getTheme();
    root.dataset.mascotSize = cfg.size;
    this.rootEl = root;

    this.buildDock(root, cfg);
    this.buildPanel(root, cfg);

    this._doc.body.appendChild(root);
    this.applyPosition();
    this.renderCharacter();
    this.syncContextChip();
    this.resetIdleTimer();
    void this.ensureHistoryLoaded();

    this._resizeHandler = () => {
      this.applyPosition();
      if (this.panelOpen) this.positionPanel();
    };
    window.addEventListener("resize", this._resizeHandler);

    this._outsideClickHandler = (evt) => {
      if (!this.panelOpen || !this.rootEl) return;
      if (this.rootEl.contains(evt.target)) return;
      this.setPanelOpen(false);
    };
    this._doc.addEventListener("pointerdown", this._outsideClickHandler);
  }

  unloadMarkdownComponent() {
    if (this._mdComponent) {
      try {
        if (typeof this._mdComponent.unload === "function") this._mdComponent.unload();
      } catch (e) { /* ignore */ }
      this._mdComponent = null;
    }
  }

  unmountDomOnly() {
    this.unloadMarkdownComponent();
    if (this._resizeHandler) {
      window.removeEventListener("resize", this._resizeHandler);
      this._resizeHandler = null;
    }
    if (this._outsideClickHandler && this._doc) {
      this._doc.removeEventListener("pointerdown", this._outsideClickHandler);
      this._outsideClickHandler = null;
    }
    if (this.rootEl && this.rootEl.parentNode) {
      this.rootEl.parentNode.removeChild(this.rootEl);
    }
    this.rootEl = null;
    this.dockEl = null;
    this.avatarBtn = null;
    this.bubbleEl = null;
    this.panelEl = null;
    this.messagesEl = null;
    this.inputEl = null;
    this.contextChipEl = null;
    this.contextTextEl = null;
    this.contextBadgeEl = null;
    this.headerAvatarEl = null;
    this.headerStateEl = null;
    this.headerNameEl = null;
    this.historyBtnEl = null;
    this.historyDrawerEl = null;
    this.historyListEl = null;
    this.historySearchEl = null;
    this.historyClearBtnEl = null;
    this.moodBarEl = null;
    this.hoverSleepBtnEl = null;
    this.hoverToolsEl = null;
  }

  destroy() {
    this.clearTimers();
    this.unmountDomOnly();
  }

  clearTimers() {
    if (this._bubbleTimer) { window.clearTimeout(this._bubbleTimer); this._bubbleTimer = null; }
    if (this._moodTimer) { window.clearTimeout(this._moodTimer); this._moodTimer = null; }
    if (this._idleTimer) { window.clearTimeout(this._idleTimer); this._idleTimer = null; }
    if (this._toolsHideTimer) { window.clearTimeout(this._toolsHideTimer); this._toolsHideTimer = null; }
  }

  syncSettings() {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      this.panelOpen = false;
      this.clearTimers();
      this.unmountDomOnly();
      return;
    }
    if (!this.rootEl) {
      this.mount();
      return;
    }
    // Re-enabling the pet while its standalone chat is open keeps the draft
    // and promotes the existing panel to a normal, persistent dock.
    this.rootEl.classList.remove("is-panel-only");
    this.rootEl.dataset.helmTheme = this.getTheme();
    this.rootEl.dataset.mascotSize = cfg.size;
    if (this.dockEl) {
      this.dockEl.classList.toggle("is-minimized", !!cfg.minimized);
    }
    if (this.headerNameEl) {
      this.headerNameEl.textContent = cfg.name;
    }
    this.applyPosition();
    this.renderCharacter();
    if (this.panelOpen) this.positionPanel();
  }

  syncTheme() {
    if (!this.rootEl) return;
    this.rootEl.dataset.helmTheme = this.getTheme();
    this.renderCharacter();
  }

  buildDock(root, cfg) {
    const dock = this._doc.createElement("div");
    dock.className = "helm-mascot-dock" + (cfg.minimized ? " is-minimized" : "");
    this.dockEl = dock;

    const bubble = this._doc.createElement("div");
    bubble.className = "helm-mascot-bubble";
    bubble.setAttribute("role", "status");
    bubble.setAttribute("aria-live", "polite");
    dock.appendChild(bubble);
    this.bubbleEl = bubble;

    const quickTools = this._doc.createElement("div");
    quickTools.className = "helm-mascot-hovertools";
    this.hoverToolsEl = quickTools;
    const mkTool = (label, title, onClick) => {
      const btn = this._doc.createElement("button");
      btn.type = "button";
      btn.className = "helm-mascot-hovertool";
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener("pointerdown", (evt) => {
        evt.stopPropagation();
      });
      btn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.openHoverTools();
        onClick();
      });
      quickTools.appendChild(btn);
      return btn;
    };
    mkTool("摸摸", "摸摸头互动", () => this.pet());
    this.hoverSleepBtnEl = mkTool("休眠", "切换打盹 / 唤醒", () => this.toggleSleep());
    mkTool("收纳", "收起为角落迷你芽球", () => {
      this.closeHoverTools(true);
      void this.setMinimized(true);
    });
    dock.appendChild(quickTools);

    const btn = this._doc.createElement("button");
    btn.type = "button";
    btn.className = "helm-mascot-trigger";
    btn.setAttribute("aria-label", cfg.name + " · 点击唤出 AI 伙伴，右键显示快捷操作，拖拽可移动位置");
    dock.appendChild(btn);
    this.avatarBtn = btn;

    // 悬停宽容机制：鼠标从舵豆斜向移动到左侧「摸摸」按钮时不会瞬间消失（420ms 延迟）
    const keepOpen = () => this.openHoverTools();
    const scheduleClose = () => this.closeHoverTools(false);
    dock.addEventListener("pointerenter", keepOpen);
    dock.addEventListener("pointerleave", scheduleClose);
    quickTools.addEventListener("pointerenter", keepOpen);
    quickTools.addEventListener("pointerleave", scheduleClose);
    btn.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      if (this.dockEl && this.dockEl.classList.contains("is-tools-open")) {
        this.closeHoverTools(true);
      } else {
        this.openHoverTools();
      }
    });

    this.bindDockInteractions(btn);
    root.appendChild(dock);
  }

  openHoverTools() {
    if (this._toolsHideTimer) {
      window.clearTimeout(this._toolsHideTimer);
      this._toolsHideTimer = null;
    }
    if (!this.dockEl || this.panelOpen) return;
    const cfg = this.getConfig();
    if (cfg.minimized) return;
    this.dockEl.classList.add("is-tools-open");
  }

  closeHoverTools(immediate) {
    if (this._toolsHideTimer) {
      window.clearTimeout(this._toolsHideTimer);
      this._toolsHideTimer = null;
    }
    if (!this.dockEl) return;
    if (immediate) {
      this.dockEl.classList.remove("is-tools-open");
      return;
    }
    this._toolsHideTimer = window.setTimeout(() => {
      this._toolsHideTimer = null;
      if (this.dockEl) this.dockEl.classList.remove("is-tools-open");
    }, 420);
  }

  bindDockInteractions(btn) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startRight = 22;
    let startBottom = 44;

    const onPointerDown = (evt) => {
      if (evt.button !== 0) return;
      dragging = true;
      moved = false;
      startX = evt.clientX;
      startY = evt.clientY;
      const cfg = this.getConfig();
      const sizePx = cfg.minimized ? 44 : getMascotSizeMeta(cfg.size).px;
      const cur = clampDockPosition(cfg.position || { right: 22, bottom: 44 }, window.innerWidth, window.innerHeight, sizePx);
      startRight = cur.right;
      startBottom = cur.bottom;
      if (typeof btn.setPointerCapture === "function") {
        try { btn.setPointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
      }
    };

    const onPointerMove = (evt) => {
      if (!dragging || !this.dockEl) return;
      const dx = evt.clientX - startX;
      const dy = evt.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      this.closeHoverTools(true);
      this.dockEl.classList.add("is-dragging");
      const cfg = this.getConfig();
      const sizePx = cfg.minimized ? 44 : getMascotSizeMeta(cfg.size).px;
      const next = clampDockPosition(
        { right: startRight - dx, bottom: startBottom - dy },
        window.innerWidth,
        window.innerHeight,
        sizePx
      );
      this.dockEl.style.right = next.right + "px";
      this.dockEl.style.bottom = next.bottom + "px";
      this.syncDockSide(next.right, sizePx);
      if (this.panelOpen) this.positionPanel();
    };

    const finishDrag = async (evt) => {
      if (!dragging) return;
      dragging = false;
      if (this.dockEl) this.dockEl.classList.remove("is-dragging");
      if (typeof btn.releasePointerCapture === "function") {
        try { btn.releasePointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
      }
      if (moved) {
        const right = parseInt(this.dockEl.style.right || "22", 10) || 22;
        const bottom = parseInt(this.dockEl.style.bottom || "44", 10) || 44;
        await this.plugin.updateMascotSettings({ position: { right, bottom } });
        this.resetIdleTimer();
        return;
      }
      const cfg = this.getConfig();
      if (cfg.minimized) {
        await this.setMinimized(false);
        this.showBubble("回来啦！随时叫我~", 2200);
        return;
      }
      this.togglePanel();
    };

    btn.addEventListener("pointerdown", onPointerDown);
    btn.addEventListener("pointermove", onPointerMove);
    btn.addEventListener("pointerup", (evt) => { void finishDrag(evt); });
    btn.addEventListener("pointercancel", (evt) => { void finishDrag(evt); });
    btn.addEventListener("dblclick", (evt) => {
      evt.preventDefault();
      this.pet();
    });
  }

  buildPanel(root, cfg) {
    const panel = this._doc.createElement("section");
    panel.className = "helm-mascot-panel";
    panel.setAttribute("aria-label", cfg.name + " AI 助手浮窗");
    this.panelEl = panel;

    // 8 向窗口边缘与四角缩放手柄（支持拖拽调节宽高，双击角手柄重置默认尺寸）
    const dirs = ["n", "s", "w", "e", "nw", "ne", "sw", "se"];
    dirs.forEach((dir) => {
      const handle = this._doc.createElement("div");
      handle.className = "helm-mascot-resize is-" + dir;
      handle.dataset.resizeDir = dir;
      if (dir === "nw" || dir === "se") {
        handle.title = "拖拽调整窗口大小（双击恢复默认尺寸）";
      }
      this.bindResizeHandle(handle, dir);
      panel.appendChild(handle);
    });

    // 1. 顶部栏（名称状态 + 新对话 / 历史 / 摸头 / 收纳 / 关闭）
    const header = this._doc.createElement("div");
    header.className = "helm-mascot-panel-hd";

    const idWrap = this._doc.createElement("div");
    idWrap.className = "helm-mascot-panel-id";
    const hAvatar = this._doc.createElement("div");
    hAvatar.className = "helm-mascot-panel-avatar";
    idWrap.appendChild(hAvatar);
    this.headerAvatarEl = hAvatar;

    const titleMeta = this._doc.createElement("div");
    titleMeta.className = "helm-mascot-panel-titles";
    const hName = this._doc.createElement("div");
    hName.className = "helm-mascot-panel-name";
    hName.textContent = cfg.name;
    this.headerNameEl = hName;
    const hState = this._doc.createElement("div");
    hState.className = "helm-mascot-panel-state";
    this.headerStateEl = hState;
    titleMeta.appendChild(hName);
    titleMeta.appendChild(hState);
    idWrap.appendChild(titleMeta);
    header.appendChild(idWrap);

    const actions = this._doc.createElement("div");
    actions.className = "helm-mascot-panel-actions";
    const mkHeadBtn = (text, title, fn, extraCls) => {
      const b = this._doc.createElement("button");
      b.type = "button";
      b.className = "helm-mascot-iconbtn" + (extraCls ? " " + extraCls : "");
      b.textContent = text;
      b.title = title;
      b.addEventListener("click", fn);
      actions.appendChild(b);
      return b;
    };
    mkHeadBtn("新对话", "开启一段新对话（当前记录已保存在本地）", () => this.startNewConversation());
    this.historyBtnEl = mkHeadBtn("历史", "查看本地保存的历史对话", () => this.toggleHistoryDrawer());
    mkHeadBtn("摸头", "摸摸舵豆", () => this.pet());
    mkHeadBtn("收纳", "收起为角落迷你芽球", () => void this.setMinimized(true));
    mkHeadBtn("×", "收起面板", () => this.setPanelOpen(false), "is-close");
    header.appendChild(actions);
    panel.appendChild(header);

    // 2. 面板主体区（聊天内容 + 可覆盖展开的本地历史对话抽屉）
    const bodyWrap = this._doc.createElement("div");
    bodyWrap.className = "helm-mascot-body";

    const controls = this._doc.createElement("div");
    controls.className = "helm-mascot-controls";

    const moodBar = this._doc.createElement("div");
    moodBar.className = "helm-mascot-moodbar";
    MASCOT_STATES.forEach((st) => {
      const chip = this._doc.createElement("button");
      chip.type = "button";
      chip.className = "helm-mascot-moodchip";
      chip.dataset.stateId = st.id;
      chip.textContent = st.shortLabel;
      chip.title = st.label + "：" + st.desc;
      chip.addEventListener("click", () => {
        this.lockedManualState = st.id === "idle" ? null : st.id;
        this.setState(st.id, { manual: true });
        this.showBubble(st.label + "：" + st.desc, 2600);
      });
      moodBar.appendChild(chip);
    });
    controls.appendChild(moodBar);
    this.moodBarEl = moodBar;

    const ctxChip = this._doc.createElement("button");
    ctxChip.type = "button";
    ctxChip.className = "helm-mascot-ctxchip";
    const ctxMain = this._doc.createElement("span");
    ctxMain.className = "helm-mascot-ctx-main";
    const ctxDot = this._doc.createElement("span");
    ctxDot.className = "helm-mascot-ctx-dot";
    const ctxText = this._doc.createElement("span");
    ctxText.className = "helm-mascot-ctx-text";
    ctxMain.appendChild(ctxDot);
    ctxMain.appendChild(ctxText);
    const ctxBadge = this._doc.createElement("span");
    ctxBadge.className = "helm-mascot-ctx-badge";
    ctxChip.appendChild(ctxMain);
    ctxChip.appendChild(ctxBadge);
    ctxChip.addEventListener("click", () => {
      this.attachNoteContext = !this.attachNoteContext;
      this.syncContextChip();
    });
    controls.appendChild(ctxChip);
    this.contextChipEl = ctxChip;
    this.contextTextEl = ctxText;
    this.contextBadgeEl = ctxBadge;

    const quickBar = this._doc.createElement("div");
    quickBar.className = "helm-mascot-quickbar";
    const quickActions = [
      { label: "总结笔记", prompt: "请用 3-5 条要点简明总结当前笔记的核心结论与脉络。" },
      { label: "提炼待办", prompt: "请从当前笔记中提炼出可执行的具体待办，严格使用 `- [ ] 任务内容` 清单格式列出。" },
      { label: "灵感发散", prompt: "基于当前笔记，请给我 3 个有启发性的延伸问题或新角度，帮我打开思路。" },
      { label: "存速记卡", action: "card" }
    ];
    quickActions.forEach((qa) => {
      const b = this._doc.createElement("button");
      b.type = "button";
      b.className = "helm-mascot-quickchip";
      b.textContent = qa.label;
      b.addEventListener("click", () => {
        if (qa.action === "card") {
          void this.saveDraftAsCard();
          return;
        }
        void this.sendUserPrompt(qa.prompt);
      });
      quickBar.appendChild(b);
    });
    controls.appendChild(quickBar);
    bodyWrap.appendChild(controls);

    // 对话消息流
    const msgList = this._doc.createElement("div");
    msgList.className = "helm-mascot-messages";
    bodyWrap.appendChild(msgList);
    this.messagesEl = msgList;

    // 一体化底部输入栏
    const composer = this._doc.createElement("div");
    composer.className = "helm-mascot-composer";
    const composerBox = this._doc.createElement("div");
    composerBox.className = "helm-mascot-composer-box";
    const input = this._doc.createElement("textarea");
    input.className = "helm-mascot-input";
    input.rows = 1;
    input.placeholder = "问问舵豆，或记一条灵感…";
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" && !evt.shiftKey && !evt.isComposing) {
        evt.preventDefault();
        const text = String(input.value || "").trim();
        if (text) {
          input.value = "";
          void this.sendUserPrompt(text);
        }
      }
    });
    this.inputEl = input;
    composerBox.appendChild(input);

    const sendBtn = this._doc.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "helm-mascot-sendbtn";
    sendBtn.textContent = "发送";
    sendBtn.addEventListener("click", () => {
      const text = String(input.value || "").trim();
      if (!text) {
        input.focus();
        return;
      }
      input.value = "";
      void this.sendUserPrompt(text);
    });
    composerBox.appendChild(sendBtn);
    composer.appendChild(composerBox);
    bodyWrap.appendChild(composer);

    // 本地历史对话抽屉
    this.buildHistoryDrawer(bodyWrap);

    panel.appendChild(bodyWrap);
    root.appendChild(panel);
    this.renderMessages();
  }

  buildHistoryDrawer(parent) {
    const drawer = this._doc.createElement("div");
    drawer.className = "helm-mascot-history";
    this.historyDrawerEl = drawer;

    const topBar = this._doc.createElement("div");
    topBar.className = "helm-mascot-history-top";

    const search = this._doc.createElement("input");
    search.type = "text";
    search.className = "helm-mascot-history-search";
    search.placeholder = "搜索本地历史对话…";
    search.addEventListener("input", () => {
      this.historyQuery = String(search.value || "").trim().toLowerCase();
      this.renderHistoryList();
    });
    this.historySearchEl = search;
    topBar.appendChild(search);

    const newBtn = this._doc.createElement("button");
    newBtn.type = "button";
    newBtn.className = "helm-mascot-history-new";
    newBtn.textContent = "+ 新对话";
    newBtn.addEventListener("click", () => this.startNewConversation());
    topBar.appendChild(newBtn);

    drawer.appendChild(topBar);

    const list = this._doc.createElement("div");
    list.className = "helm-mascot-history-list";
    this.historyListEl = list;
    drawer.appendChild(list);

    const foot = this._doc.createElement("div");
    foot.className = "helm-mascot-history-foot";
    const footNote = this._doc.createElement("span");
    footNote.className = "helm-mascot-history-note";
    footNote.textContent = "仅保存在本地 · mascot-history.json";
    foot.appendChild(footNote);

    const clearBtn = this._doc.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "helm-mascot-history-clear";
    clearBtn.textContent = "清空历史";
    clearBtn.addEventListener("click", () => {
      if (!this.historyStore.conversations.length) return;
      if (!this.confirmClearAll) {
        this.confirmClearAll = true;
        clearBtn.textContent = "确认清空？";
        clearBtn.classList.add("is-confirm");
        return;
      }
      this.confirmClearAll = false;
      clearBtn.textContent = "清空历史";
      clearBtn.classList.remove("is-confirm");
      void this.clearAllHistory();
    });
    this.historyClearBtnEl = clearBtn;
    foot.appendChild(clearBtn);

    drawer.appendChild(foot);
    parent.appendChild(drawer);
  }

  bindResizeHandle(handle, dir) {
    let resizing = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let startW = 0;
    let startH = 0;

    handle.addEventListener("dblclick", async (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      await this.plugin.updateMascotSettings({ panelSize: null });
      this.positionPanel();
      new this.Notice("已恢复舵豆对话窗口默认尺寸。");
    });

    handle.addEventListener("pointerdown", (evt) => {
      if (evt.button !== 0 || !this.panelEl) return;
      evt.preventDefault();
      evt.stopPropagation();
      resizing = true;
      startX = evt.clientX;
      startY = evt.clientY;
      const rect = this.panelEl.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;
      startW = rect.width;
      startH = rect.height;
      this.panelEl.classList.add("is-resizing");
      if (typeof handle.setPointerCapture === "function") {
        try { handle.setPointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
      }
    });

    handle.addEventListener("pointermove", (evt) => {
      if (!resizing || !this.panelEl) return;
      const dx = evt.clientX - startX;
      const dy = evt.clientY - startY;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const maxW = Math.min(820, Math.max(MIN_PANEL_WIDTH, vw - 28));
      const maxH = Math.min(860, Math.max(MIN_PANEL_HEIGHT, vh - 56));

      let nextW = startW;
      let nextH = startH;
      let nextLeft = startLeft;
      let nextTop = startTop;

      if (dir.includes("e")) {
        nextW = Math.min(maxW, Math.max(MIN_PANEL_WIDTH, startW + dx));
        if (nextLeft + nextW > vw - 14) nextW = Math.max(MIN_PANEL_WIDTH, vw - 14 - nextLeft);
      }
      if (dir.includes("w")) {
        const rightEdge = startLeft + startW;
        nextW = Math.min(maxW, Math.max(MIN_PANEL_WIDTH, startW - dx));
        nextLeft = rightEdge - nextW;
        if (nextLeft < 14) {
          nextLeft = 14;
          nextW = Math.max(MIN_PANEL_WIDTH, rightEdge - 14);
        }
      }
      if (dir.includes("s")) {
        nextH = Math.min(maxH, Math.max(MIN_PANEL_HEIGHT, startH + dy));
        if (nextTop + nextH > vh - 14) nextH = Math.max(MIN_PANEL_HEIGHT, vh - 14 - nextTop);
      }
      if (dir.includes("n")) {
        const bottomEdge = startTop + startH;
        nextH = Math.min(maxH, Math.max(MIN_PANEL_HEIGHT, startH - dy));
        nextTop = bottomEdge - nextH;
        if (nextTop < 14) {
          nextTop = 14;
          nextH = Math.max(MIN_PANEL_HEIGHT, bottomEdge - 14);
        }
      }

      this.panelEl.style.width = Math.round(nextW) + "px";
      this.panelEl.style.height = Math.round(nextH) + "px";
      this.panelEl.style.left = Math.round(nextLeft) + "px";
      this.panelEl.style.top = Math.round(nextTop) + "px";
      this._panelRect = { width: Math.round(nextW), height: Math.round(nextH) };
    });

    const finishResize = async (evt) => {
      if (!resizing) return;
      resizing = false;
      if (this.panelEl) this.panelEl.classList.remove("is-resizing");
      if (typeof handle.releasePointerCapture === "function") {
        try { handle.releasePointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
      }
      if (this._panelRect) {
        const savedSize = clampPanelSize(this._panelRect, window.innerWidth, window.innerHeight);
        await this.plugin.updateMascotSettings({ panelSize: savedSize });
      }
    };

    handle.addEventListener("pointerup", (evt) => { void finishResize(evt); });
    handle.addEventListener("pointercancel", (evt) => { void finishResize(evt); });
  }

  syncDockSide(rightPx, sizePx) {
    if (!this.dockEl) return;
    const leftSpace = (window.innerWidth || 1280) - (Number(rightPx) || 22) - (Number(sizePx) || 74);
    this.dockEl.classList.toggle("is-flip-left", leftSpace < 240);
  }

  applyPosition() {
    if (!this.dockEl) return;
    const cfg = this.getConfig();
    const sizePx = cfg.minimized ? 44 : getMascotSizeMeta(cfg.size).px;
    const pos = clampDockPosition(cfg.position || { right: 22, bottom: 44 }, window.innerWidth, window.innerHeight, sizePx);
    this.dockEl.style.right = pos.right + "px";
    this.dockEl.style.bottom = pos.bottom + "px";
    this.syncDockSide(pos.right, sizePx);
  }

  positionPanel() {
    if (!this.panelEl || !this.dockEl) return;
    const cfg = this.getConfig();
    const dockRect = this.dockEl.getBoundingClientRect();
    const rect = dockRect.width ? dockRect : { right: window.innerWidth - 24, top: window.innerHeight - 24 };
    const { width: panelW, height: panelH } = clampPanelSize(cfg.panelSize, window.innerWidth, window.innerHeight);
    this.panelEl.style.width = panelW + "px";
    this.panelEl.style.height = panelH + "px";

    let left = rect.right - panelW;
    if (left < 14) left = Math.min(window.innerWidth - panelW - 14, Math.max(14, rect.left));
    let top = rect.top - panelH - 12;
    if (top < 14) {
      const below = rect.bottom + 12;
      if (below + panelH <= window.innerHeight - 14) {
        top = below;
      } else {
        top = Math.max(14, window.innerHeight - panelH - 14);
      }
    }
    this.panelEl.style.left = Math.round(Math.max(14, left)) + "px";
    this.panelEl.style.top = Math.round(Math.max(14, top)) + "px";
  }

  renderCharacter() {
    const cfg = this.getConfig();
    const theme = this.getTheme();
    const meta = getMascotStateMeta(this.state);
    if (this.avatarBtn) {
      setHtml(
        this.avatarBtn,
        cfg.minimized
          ? renderMascotAvatarSvg({ theme, state: this.state })
          : renderMascotSvg(this.state, { theme, ariaLabel: cfg.name + " · " + meta.label })
      );
    }
    if (this.headerAvatarEl) {
      setHtml(this.headerAvatarEl, renderMascotAvatarSvg({ theme, state: this.state }));
    }
    if (this.headerStateEl) {
      this.headerStateEl.textContent = meta.label;
    }
    if (this.hoverSleepBtnEl) {
      this.hoverSleepBtnEl.textContent = this.state === "sleep" ? "唤醒" : "休眠";
    }
    if (this.moodBarEl) {
      this.moodBarEl.querySelectorAll(".helm-mascot-moodchip").forEach((el) => {
        el.classList.toggle("is-active", el.dataset.stateId === this.state);
      });
    }
  }

  syncHistoryButton() {
    if (!this.historyBtnEl) return;
    const count = this.historyStore.conversations.length;
    this.historyBtnEl.textContent = count > 0 ? "历史(" + count + ")" : "历史";
    this.historyBtnEl.classList.toggle("is-active", !!this.historyOpen);
  }

  toggleHistoryDrawer(forceState) {
    const next = forceState != null ? !!forceState : !this.historyOpen;
    this.historyOpen = next;
    this.confirmClearAll = false;
    if (this.historyClearBtnEl) {
      this.historyClearBtnEl.textContent = "清空历史";
      this.historyClearBtnEl.classList.remove("is-confirm");
    }
    if (this.historyDrawerEl) {
      this.historyDrawerEl.classList.toggle("is-open", next);
    }
    this.syncHistoryButton();
    if (next) {
      void this.ensureHistoryLoaded().then(() => {
        this.renderHistoryList();
        if (this.historySearchEl) this.historySearchEl.focus();
      });
    }
  }

  renderHistoryList() {
    if (!this.historyListEl) return;
    this.historyListEl.textContent = "";
    const q = this.historyQuery;
    const items = this.historyStore.conversations.filter((conv) => {
      if (!q) return true;
      if (conv.title.toLowerCase().includes(q)) return true;
      if (conv.notePath && conv.notePath.toLowerCase().includes(q)) return true;
      return conv.messages.some((m) => String(m.content || "").toLowerCase().includes(q));
    });

    if (!items.length) {
      const empty = this._doc.createElement("div");
      empty.className = "helm-mascot-history-empty";
      empty.textContent = q
        ? "没有找到匹配「" + q + "」的历史对话。"
        : "还没有本地历史对话，发送一条消息后会自动保存在本地~";
      this.historyListEl.appendChild(empty);
      return;
    }

    const now = Date.now();
    items.forEach((conv) => {
      const row = this._doc.createElement("div");
      row.className = "helm-mascot-history-item" + (conv.id === this.activeConvId ? " is-active" : "");

      const main = this._doc.createElement("button");
      main.type = "button";
      main.className = "helm-mascot-history-main";
      main.addEventListener("click", () => void this.openConversation(conv.id));

      const title = this._doc.createElement("div");
      title.className = "helm-mascot-history-title";
      title.textContent = conv.title;
      main.appendChild(title);

      const meta = this._doc.createElement("div");
      meta.className = "helm-mascot-history-meta";
      const timeSpan = this._doc.createElement("span");
      timeSpan.textContent = formatHistoryTime(conv.updatedAt, now) + " · " + conv.messages.length + " 条";
      meta.appendChild(timeSpan);
      if (conv.notePath) {
        const noteBase = conv.notePath.split("/").pop().replace(/\.md$/i, "");
        const noteSpan = this._doc.createElement("span");
        noteSpan.className = "helm-mascot-history-notechip";
        noteSpan.textContent = noteBase;
        meta.appendChild(noteSpan);
      }
      main.appendChild(meta);
      row.appendChild(main);

      const delBtn = this._doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "helm-mascot-history-del";
      delBtn.textContent = "×";
      delBtn.title = "删除该条本地对话";
      delBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        void this.removeConversation(conv.id);
      });
      row.appendChild(delBtn);

      this.historyListEl.appendChild(row);
    });
  }

  startNewConversation() {
    if (this.busy) {
      new this.Notice("舵豆正在回复中，请稍候再新建对话。");
      return;
    }
    this.activeConvId = "";
    this.activeConvCreatedAt = Date.now();
    this.activeConvNotePath = "";
    this.messages = [];
    this.historyStore = Object.assign({}, this.historyStore, { activeId: "" });
    this.toggleHistoryDrawer(false);
    this.renderMessages();
    this.syncHistoryButton();
    if (this.inputEl) this.inputEl.focus();
  }

  async openConversation(convId) {
    if (this.busy) return;
    const conv = this.historyStore.conversations.find((c) => c.id === convId);
    if (!conv) return;
    this.activeConvId = conv.id;
    this.activeConvCreatedAt = conv.createdAt;
    this.activeConvNotePath = conv.notePath || "";
    this.messages = conv.messages.map((m) => Object.assign({}, m));
    this.historyStore = Object.assign({}, this.historyStore, { activeId: conv.id });
    this.toggleHistoryDrawer(false);
    this.renderMessages();
    await this.saveHistoryStore();
  }

  async removeConversation(convId) {
    const wasActive = convId === this.activeConvId;
    this.historyStore = deleteConversation(this.historyStore, convId);
    if (wasActive) {
      const next = this.historyStore.conversations.find((c) => c.id === this.historyStore.activeId);
      if (next) {
        this.activeConvId = next.id;
        this.activeConvCreatedAt = next.createdAt;
        this.activeConvNotePath = next.notePath || "";
        this.messages = next.messages.map((m) => Object.assign({}, m));
      } else {
        this.activeConvId = "";
        this.activeConvCreatedAt = Date.now();
        this.activeConvNotePath = "";
        this.messages = [];
      }
      this.renderMessages();
    }
    this.syncHistoryButton();
    this.renderHistoryList();
    await this.saveHistoryStore();
  }

  async clearAllHistory() {
    this.historyStore = { version: 1, activeId: "", conversations: [] };
    this.activeConvId = "";
    this.activeConvCreatedAt = Date.now();
    this.activeConvNotePath = "";
    this.messages = [];
    this.syncHistoryButton();
    this.renderHistoryList();
    this.renderMessages();
    await this.saveHistoryStore();
    new this.Notice("已清空舵豆的本地历史对话。");
  }

  setState(nextState, options) {
    const opts = options || {};
    const target = normalizeMascotState(nextState);
    if (this._moodTimer) {
      window.clearTimeout(this._moodTimer);
      this._moodTimer = null;
    }
    this.state = target;
    this.renderCharacter();
    if (opts.durationMs > 0) {
      const fallback = this.lockedManualState || "idle";
      this._moodTimer = window.setTimeout(() => {
        this._moodTimer = null;
        if (!this.busy && this.state === target) {
          this.state = fallback;
          this.renderCharacter();
        }
      }, opts.durationMs);
    }
    if (target !== "sleep") this.resetIdleTimer();
  }

  notifyEvent(stateId, bubbleText, options) {
    const cfg = this.getConfig();
    if (!cfg.enabled) return;
    if (this.busy && stateId !== "spark" && stateId !== "guard") return;
    const opts = options || {};
    if (cfg.autoMood && !this.lockedManualState) {
      this.setState(stateId, { durationMs: opts.durationMs != null ? opts.durationMs : 4200 });
    }
    if (bubbleText && !cfg.minimized) {
      this.showBubble(bubbleText, opts.bubbleMs || 3200);
    }
  }

  showBubble(text, durationMs) {
    if (!this.bubbleEl || !text) return;
    if (this._bubbleTimer) window.clearTimeout(this._bubbleTimer);
    this.bubbleEl.textContent = String(text);
    this.bubbleEl.classList.add("is-show");
    this._bubbleTimer = window.setTimeout(() => {
      if (this.bubbleEl) this.bubbleEl.classList.remove("is-show");
      this._bubbleTimer = null;
    }, durationMs || 3200);
  }

  resetIdleTimer() {
    if (this._idleTimer) window.clearTimeout(this._idleTimer);
    const cfg = this.getConfig();
    if (!cfg.enabled || !cfg.autoMood) return;
    this._idleTimer = window.setTimeout(() => {
      if (!this.busy && !this.panelOpen && !this.lockedManualState && this.state === "idle") {
        this.setState("sleep");
      }
    }, IDLE_SLEEP_MS);
  }

  pet() {
    this.petCount += 1;
    if (this.dockEl) {
      this.dockEl.classList.remove("is-squish");
      void this.dockEl.offsetWidth;
      this.dockEl.classList.add("is-squish");
    }
    const line = PET_LINES[(this.petCount - 1) % PET_LINES.length];
    this.setState("spark", { durationMs: 3600 });
    this.showBubble(line, 3200);
  }

  toggleSleep() {
    if (this.state === "sleep") {
      this.lockedManualState = null;
      this.setState("idle");
      this.showBubble("伸个懒腰，舵豆醒来啦！", 2400);
    } else {
      this.lockedManualState = "sleep";
      this.setState("sleep");
      this.showBubble("先打个小盹，随时戳我醒来~", 2400);
    }
  }

  async setMinimized(flag) {
    if (flag) this.setPanelOpen(false);
    await this.plugin.updateMascotSettings({ minimized: !!flag });
  }

  togglePanel() {
    this.setPanelOpen(!this.panelOpen);
  }

  setPanelOpen(open) {
    this.panelOpen = !!open;
    if (this.dockEl) this.dockEl.classList.toggle("is-panel-open", this.panelOpen);
    if (this.panelOpen) this.closeHoverTools(true);
    if (!this.panelEl) return;
    this.panelEl.classList.toggle("is-open", this.panelOpen);
    if (this.panelOpen && this.bubbleEl) {
      this.bubbleEl.classList.remove("is-show");
    }
    if (this.panelOpen) {
      if (this.state === "sleep" && !this.lockedManualState) {
        this.setState("idle");
      }
      this.positionPanel();
      this.syncContextChip();
      void this.ensureHistoryLoaded().then(() => {
        this.renderMessages();
        this.syncHistoryButton();
      });
      if (this.inputEl && !this.historyOpen) {
        window.setTimeout(() => {
          if (this.inputEl && this.panelOpen && !this.historyOpen) this.inputEl.focus();
        }, 40);
      }
    } else {
      this.toggleHistoryDrawer(false);
      if (this.rootEl?.classList.contains("is-panel-only")) this.unmountDomOnly();
      else this.resetIdleTimer();
    }
  }

  syncContextChip() {
    if (!this.contextChipEl) return;
    const app = this.plugin && this.plugin.app;
    const file = (this.plugin && typeof this.plugin.getActiveWorkspaceFile === "function"
      ? this.plugin.getActiveWorkspaceFile()
      : null) || (app && app.workspace && typeof app.workspace.getActiveFile === "function"
      ? app.workspace.getActiveFile()
      : null);
    this.contextChipEl.classList.remove("is-active", "is-blocked", "is-off");
    const setCtx = (cls, text, badge) => {
      this.contextChipEl.classList.add(cls);
      if (this.contextTextEl) this.contextTextEl.textContent = text;
      if (this.contextBadgeEl) this.contextBadgeEl.textContent = badge;
    };
    if (!file) {
      setCtx("is-off", "当前未打开笔记", "自由对话");
      return;
    }
    const excluded = typeof this.plugin.getPrivacyExcludedFolders === "function"
      ? this.plugin.getPrivacyExcludedFolders()
      : [];
    const ext = String(file.extension || "").toLowerCase();
    const cache = app && app.metadataCache && app.metadataCache.getFileCache(file);
    const blocked =
      ext === "helm-enc" || ext === "helm-file-enc" || ext === "helm-workspace" ||
      (ext === "md" && (!cache || isAiExcludedPath(file.path, cache.frontmatter || null, excluded)));
    if (blocked) {
      setCtx("is-blocked", "私密笔记已自动隔离", "已保护");
      return;
    }
    if (ext !== "md") {
      setCtx("is-off", file.name || "非 Markdown 文件", "自由对话");
      return;
    }
    if (this.attachNoteContext) {
      setCtx("is-active", file.basename || file.name, "已附带");
    } else {
      setCtx("is-off", file.basename || file.name, "点击附带");
    }
  }

  renderAssistantMarkdown(targetEl, content, seq) {
    const renderer = this.MarkdownRenderer;
    const app = this.plugin && this.plugin.app;
    const activeFile = app && app.workspace && typeof app.workspace.getActiveFile === "function"
      ? app.workspace.getActiveFile()
      : null;
    const sourcePath = (activeFile && activeFile.path) || this.activeConvNotePath || "";

    if (renderer && typeof renderer.render === "function" && app && this._mdComponent) {
      try {
        const res = renderer.render(app, String(content || ""), targetEl, sourcePath, this._mdComponent);
        if (res && typeof res.then === "function") {
          res.then(() => {
            if (seq === this._renderSeq && this.messagesEl) {
              this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
            }
          }).catch(() => {
            if (seq === this._renderSeq) renderMarkdownFallback(targetEl, content);
          });
        }
        return;
      } catch (error) {
        // 回退到内置 Markdown 解析器
      }
    }
    renderMarkdownFallback(targetEl, content);
  }

  renderMessages() {
    if (!this.messagesEl) return;
    const seq = ++this._renderSeq;
    this.unloadMarkdownComponent();
    if (typeof this.Component === "function") {
      try {
        this._mdComponent = new this.Component();
        if (typeof this._mdComponent.load === "function") this._mdComponent.load();
      } catch (e) {
        this._mdComponent = null;
      }
    }

    this.messagesEl.textContent = "";
    const cfg = this.getConfig();
    const theme = this.getTheme();

    if (!this.messages.length) {
      const empty = this._doc.createElement("div");
      empty.className = "helm-mascot-empty";
      const greeting = GREETING_LINES[this.petCount % GREETING_LINES.length];
      empty.textContent = greeting;
      this.messagesEl.appendChild(empty);

      const resolved = resolveMascotAiProfile(this.plugin);
      if (resolved.needsSetup) {
        const hint = this._doc.createElement("div");
        hint.className = "helm-mascot-setup-hint";
        const span = this._doc.createElement("span");
        span.textContent = resolved.error;
        hint.appendChild(span);
        const btn = this._doc.createElement("button");
        btn.type = "button";
        btn.className = "helm-mascot-linkbtn";
        btn.textContent = "打开 Helm AI 设置";
        btn.addEventListener("click", () => this.openPluginSettings());
        hint.appendChild(btn);
        this.messagesEl.appendChild(hint);
      }
      return;
    }

    this.messages.forEach((msg) => {
      const row = this._doc.createElement("div");
      row.className = "helm-mascot-msg is-" + msg.role + (msg.error ? " is-error" : "");
      if (msg.role === "assistant") {
        const av = this._doc.createElement("div");
        av.className = "helm-mascot-msg-av";
        setHtml(av, renderMascotAvatarSvg({ theme, state: msg.error ? "guard" : "idle" }));
        row.appendChild(av);
      }
      const body = this._doc.createElement("div");
      body.className = "helm-mascot-msg-body";
      if (msg.role === "assistant") {
        const mdHost = this._doc.createElement("div");
        mdHost.className = "helm-mascot-md markdown-rendered";
        this.renderAssistantMarkdown(mdHost, msg.content, seq);
        body.appendChild(mdHost);

        if (msg.noteNotice) {
          const notice = this._doc.createElement("div");
          notice.className = "helm-mascot-msg-notice";
          notice.textContent = msg.noteNotice;
          body.appendChild(notice);
        }
        if (msg.needsSetup) {
          const setupBtn = this._doc.createElement("button");
          setupBtn.type = "button";
          setupBtn.className = "helm-mascot-linkbtn";
          setupBtn.textContent = "前往设置模型";
          setupBtn.addEventListener("click", () => this.openPluginSettings());
          body.appendChild(setupBtn);
        } else if (!msg.error && msg.content) {
          const footer = this._doc.createElement("div");
          footer.className = "helm-mascot-msg-foot";
          const mkAct = (label, fn) => {
            const b = this._doc.createElement("button");
            b.type = "button";
            b.className = "helm-mascot-msg-act";
            b.textContent = label;
            b.addEventListener("click", fn);
            footer.appendChild(b);
          };
          mkAct("复制", () => {
            if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
              void navigator.clipboard.writeText(msg.content);
              new this.Notice(cfg.name + " 的回复已复制。");
            }
          });
          mkAct("存为速记卡", () => void this.appendToQuickCards(msg.content));
          const todos = extractTodoItemsFromReply(msg.content);
          if (todos.length) {
            mkAct("加入今日待办 (" + todos.length + ")", () => void this.appendTodos(todos));
          }
          body.appendChild(footer);
        }
      } else {
        body.textContent = msg.content;
      }
      row.appendChild(body);
      this.messagesEl.appendChild(row);
    });

    if (this.busy) {
      const loading = this._doc.createElement("div");
      loading.className = "helm-mascot-msg is-assistant is-loading";
      const av = this._doc.createElement("div");
      av.className = "helm-mascot-msg-av";
      setHtml(av, renderMascotAvatarSvg({ theme, state: "thinking" }));
      loading.appendChild(av);
      const body = this._doc.createElement("div");
      body.className = "helm-mascot-msg-body";
      body.textContent = cfg.name + " 正在转动全息舵轮思考中…";
      loading.appendChild(body);
      this.messagesEl.appendChild(loading);
    }

    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  openPluginSettings() {
    const app = this.plugin && this.plugin.app;
    if (app && app.setting) {
      try {
        app.setting.open();
        if (typeof app.setting.openTabById === "function") {
          app.setting.openTabById("helm");
        }
      } catch (error) { /* ignore */ }
    }
  }

  async saveDraftAsCard() {
    const draft = this.inputEl ? String(this.inputEl.value || "").trim() : "";
    if (!draft) {
      if (this.inputEl) this.inputEl.focus();
      this.showBubble("先在输入框写一句灵感，再点「存速记卡」哦~", 2600);
      return;
    }
    const ok = await this.appendToQuickCards(draft);
    if (ok && this.inputEl) this.inputEl.value = "";
  }

  async appendToQuickCards(text) {
    const clean = String(text || "").trim();
    if (!clean) return false;
    const notesPlugin = this.plugin && this.plugin.childPlugins && this.plugin.childPlugins[NOTES_ID];
    if (notesPlugin && typeof notesPlugin.appendCard === "function") {
      if (this.plugin.ensureModuleFolder && !await this.plugin.ensureModuleFolder("cards")) return false;
      const ok = await notesPlugin.appendCard(clean);
      if (ok) {
        this.setState("writing", { durationMs: 3200 });
        this.showBubble("写好啦，已存进 Helm 速记卡片库！", 2600);
        new this.Notice("已由「" + this.getConfig().name + "」存为速记卡片。");
        return true;
      }
    }
    new this.Notice("速记卡片模块尚未就绪，未能写入卡片。");
    return false;
  }

  async appendTodos(items) {
    if (!Array.isArray(items) || !items.length) return;
    if (this.plugin && typeof this.plugin.appendMascotTodos === "function") {
      const count = await this.plugin.appendMascotTodos(items);
      if (count > 0) {
        this.setState("spark", { durationMs: 3200 });
        this.showBubble("已帮你把 " + count + " 条待办加入今日清单！", 2800);
        new this.Notice("已添加 " + count + " 条待办到 Helm 今日待办。");
      } else {
        new this.Notice("未能保存待办，请检查待办笔记后重试。");
      }
      return;
    }
    await this.appendToQuickCards(items.map((t) => "- [ ] " + t).join("\n"));
  }

  async sendUserPrompt(userText) {
    const clean = String(userText || "").trim();
    if (!clean || this.busy) return;
    await this.ensureHistoryLoaded();
    if (this.historyOpen) this.toggleHistoryDrawer(false);
    const cfg = this.getConfig();

    const now = Date.now();
    this.messages.push({ role: "user", content: clean, at: now });
    if (this.messages.length > MAX_MESSAGES_PER_CONVERSATION) {
      this.messages = this.messages.slice(-MAX_MESSAGES_PER_CONVERSATION);
    }

    const resolved = resolveMascotAiProfile(this.plugin);
    if (resolved.error) {
      this.messages.push({
        role: "assistant",
        content: resolved.error,
        error: true,
        needsSetup: !!resolved.needsSetup,
        at: Date.now()
      });
      this.setState("guard", { durationMs: 3600 });
      this.renderMessages();
      return;
    }

    let noteContext = { status: "none", text: "" };
    let noteNotice = "";
    if (this.attachNoteContext) {
      const excluded = typeof this.plugin.getPrivacyExcludedFolders === "function"
        ? this.plugin.getPrivacyExcludedFolders()
        : [];
      const activeFile = typeof this.plugin.getActiveWorkspaceFile === "function"
        ? this.plugin.getActiveWorkspaceFile()
        : null;
      noteContext = await collectSafeActiveNoteContext(this.plugin.app, excluded, { file: activeFile });
      if (noteContext.status === "blocked") {
        noteNotice = noteContext.reason;
        this.setState("guard", { durationMs: 3600 });
        this.showBubble("私密内容已拦截，不发给 AI 哦！", 3200);
      } else if (noteContext.status === "ready") {
        if (!this.activeConvNotePath && noteContext.path) {
          this.activeConvNotePath = noteContext.path;
        }
        if (noteContext.hadEncryptedBlocks) {
          noteNotice = "已自动过滤正文中的加密段落。";
        }
      }
    }

    this.busy = true;
    this.setState("thinking");
    this.renderMessages();
    await this.persistCurrentConversation();

    try {
      const provider = BoardBundle.createProvider(resolved.profile);
      const history = this.messages
        .filter((m) => !m.error)
        .slice(-MAX_CONTEXT_MESSAGES)
        .map((m) => ({ role: m.role, content: m.content }));
      const res = await provider.complete(history, {
        system: buildMascotSystemPrompt(cfg.name, noteContext),
        maxTokens: 2048,
        cache: false,
        thinking: false
      });
      const replyText = String((res && res.text) || "").trim() || "（模型返回了空内容，可以换个问法再试试哦~）";
      this.messages.push({ role: "assistant", content: replyText, noteNotice, at: Date.now() });
      this.busy = false;
      this.setState("spark", { durationMs: 4200 });
      this.renderMessages();
      await this.persistCurrentConversation();
      if (!this.panelOpen) this.showBubble("想好啦！点我看看回复~", 3000);
    } catch (error) {
      this.busy = false;
      this.messages.push({
        role: "assistant",
        content: friendlyMascotAiError(error),
        error: true,
        at: Date.now()
      });
      this.setState("idle");
      this.renderMessages();
      await this.persistCurrentConversation();
    }
  }
}

module.exports = {
  DEFAULT_MASCOT_SETTINGS,
  DEFAULT_PANEL_SIZE,
  MIN_PANEL_WIDTH,
  MIN_PANEL_HEIGHT,
  MAX_ACTIVE_NOTE_CHARS,
  MAX_SAVED_CONVERSATIONS,
  HISTORY_FILE_NAME,
  normalizeMascotSettings,
  clampDockPosition,
  clampPanelSize,
  deriveConversationTitle,
  normalizeHistoryStore,
  upsertConversation,
  deleteConversation,
  formatHistoryTime,
  collectSafeActiveNoteContext,
  buildMascotSystemPrompt,
  resolveMascotAiProfile,
  extractTodoItemsFromReply,
  friendlyMascotAiError,
  renderMarkdownFallback,
  HelmMascotController
};
