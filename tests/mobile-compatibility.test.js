const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const vm = require("node:vm");
const { zipSync, strToU8 } = require("fflate");
const { DOMParser } = require("@xmldom/xmldom");

const jszipShim = require("../src/shims/jszip.js");
const secureWorkspace = require("../src/secure-workspace.js");
const { localReading } = require("../src/helm-low-brief.js");
const { parseFriendlyInline } = require("../src/helm-markdown-syntax.js");
const { sourceDay, ensureInbox } = require("../src/helm-social-inbox.js");
const { launchIsolated, openDefault } = require("../src/helm-social-browser.js");
const { canEmbed, partitionFor } = require("../src/helm-social-webview.js");
const socialOfficial = require("../src/helm-social-official.js");
const { readVault } = require("../src/helm-social-vault-reports.js");
const { archiveTrend } = require("../src/helm-trend-archive.js");

const root = path.join(__dirname, "..");

function createDocxBytes(text = "移动端 Word 预览测试") {
  return zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + text + "</w:t></w:r></w:p></w:body></w:document>")
  });
}

function createXlsxBytes() {
  return zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/sharedStrings.xml": strToU8("<sst><si><t>项目</t></si><si><t>数值</t></si></sst>"),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Mobile</t></is></c><c r="B2"><v>99</v></c></row></sheetData></worksheet>')
  });
}

function createMobileObsidianStub() {
  const mobilePlatform = {
    isMobile: true,
    isMobileApp: true,
    isDesktop: false,
    isDesktopApp: false,
    isIosApp: true,
    isAndroidApp: false
  };
  const stub = new Proxy(
    {
      Platform: mobilePlatform,
      normalizePath: (value) => String(value || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, ""),
      setIcon: () => {},
      debounce: (fn) => fn
    },
    {
      get(target, prop) {
        if (prop === "default") return stub;
        if (!(prop in target)) target[prop] = class Stub {};
        return target[prop];
      }
    }
  );
  return stub;
}

test("manifest and bundled dist/main.js satisfy Obsidian Mobile requirements", () => {
  const rootManifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const distManifest = JSON.parse(fs.readFileSync(path.join(root, "dist/manifest.json"), "utf8"));
  assert.equal(rootManifest.isDesktopOnly, false);
  assert.equal(distManifest.isDesktopOnly, false);

  const bundle = fs.readFileSync(path.join(root, "dist/main.js"), "utf8");
  assert.equal(bundle, fs.readFileSync(path.join(root, "main.js"), "utf8"));
  assert.equal((bundle.match(/createElement\s*\(\s*["']script["']\s*\)/g) || []).length, 0);
  assert.equal((bundle.match(/\(\?<[=!]/g) || []).length, 0);
});

test("dist/main.js loads cleanly in a strict zero-Node mobile VM sandbox", () => {
  const bundle = fs.readFileSync(path.join(root, "dist/main.js"), "utf8");
  const blockedRequires = [];
  const obsidianStub = createMobileObsidianStub();
  const cmStub = new Proxy({}, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = function Stub() {};
      return target[prop];
    }
  });
  const strictRequire = (id) => {
    if (id === "obsidian") return obsidianStub;
    if (id === "@codemirror/view" || id === "@codemirror/state" || id === "@codemirror/commands") return cmStub;
    blockedRequires.push(id);
    const err = new Error("NODE_UNAVAILABLE_ON_MOBILE: " + id);
    err.code = "MODULE_NOT_FOUND";
    throw err;
  };
  const win = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    cancelAnimationFrame: clearTimeout,
    crypto: globalThis.crypto,
    DOMParser
  };
  const doc = {
    documentElement: { classList: { add() {}, remove() {}, contains: () => false }, style: {} },
    body: { classList: { add() {}, remove() {}, contains: () => false }, appendChild() {} },
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} })
  };
  const sandbox = {
    window: win,
    self: win,
    document: doc,
    navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    btoa,
    atob,
    DOMParser,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    structuredClone,
    Buffer: undefined,
    process: undefined,
    module: { exports: {} },
    require: strictRequire
  };
  sandbox.exports = sandbox.module.exports;
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(bundle, context, { filename: "dist/main.js" });

  assert.deepEqual(blockedRequires, []);
  const HelmPlugin = sandbox.module.exports;
  assert.equal(typeof HelmPlugin, "function");
  assert.equal(HelmPlugin.name, "HelmPlugin");

  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const instance = new HelmPlugin({ vault: {}, workspace: {} }, manifest);
  assert.ok(instance instanceof HelmPlugin);
  assert.deepEqual(blockedRequires, []);
});

test("pure-browser JSZip shim handles unzip, missing entries, and zip round-trip", async () => {
  const bytes = createDocxBytes("JSZip Shim OK");
  const zip = await jszipShim.loadAsync(bytes);
  assert.equal(zip.file("missing.xml"), null);
  const xml = await zip.file("word/document.xml").async("string");
  assert.match(xml, /JSZip Shim OK/);
  const u8 = await zip.file("word/document.xml").async("uint8array");
  assert.ok(u8 instanceof Uint8Array);
  assert.ok(u8.byteLength > 20);
  const ab = await zip.file("word/document.xml").async("arraybuffer");
  assert.ok(ab instanceof ArrayBuffer);

  zip.file("extra.txt", "手机端写回测试");
  const rebuilt = await zip.generateAsync({ type: "arraybuffer" });
  const reloaded = await jszipShim.loadAsync(rebuilt);
  assert.equal(await reloaded.file("extra.txt").async("string"), "手机端写回测试");
});

test("document-preview parses .docx, .xlsx, and .csv in browser mode without Buffer", async (t) => {
  const origBuffer = globalThis.Buffer;
  const origDOMParser = globalThis.DOMParser;
  const origLoad = Module._load;
  globalThis.DOMParser = DOMParser;
  t.after(() => {
    globalThis.Buffer = origBuffer;
    globalThis.DOMParser = origDOMParser;
    Module._load = origLoad;
  });

  // Load document-preview with mammoth's browser unzip path + jszip shim.
  for (const key of Object.keys(require.cache)) {
    if (key.includes("document-preview") || key.includes("mammoth")) delete require.cache[key];
  }
  Module._load = function (request, parent, isMain) {
    if (request === "obsidian") return createMobileObsidianStub();
    if (request === "jszip") return jszipShim;
    if (request === "./unzip" && parent?.filename?.includes("mammoth")) {
      return origLoad.call(this, "mammoth/browser/unzip", parent, isMain);
    }
    return origLoad.call(this, request, parent, isMain);
  };
  const browserPreview = require("../src/document-preview.js");
  Module._load = origLoad;

  const docxBytes = createDocxBytes("移动版 Word 正常解析");
  const xlsxBytes = createXlsxBytes();
  const csvBytes = new TextEncoder().encode("列A,列B\n手机,123");

  globalThis.Buffer = undefined;
  const doc = await browserPreview.loadOfficeDocument("notes/demo.docx", docxBytes);
  assert.equal(doc.kind, "word");
  assert.match(doc.html, /移动版 Word 正常解析/);

  const xlsx = await browserPreview.loadOfficeDocument("notes/demo.xlsx", xlsxBytes);
  assert.equal(xlsx.kind, "spreadsheet");
  assert.deepEqual(xlsx.sheets[0].rows, [["项目", "数值"], ["Mobile", "99"]]);

  const csv = await browserPreview.loadOfficeDocument("notes/demo.csv", csvBytes);
  assert.equal(csv.kind, "spreadsheet");
  assert.deepEqual(csv.sheets[0].rows, [["列A", "列B"], ["手机", "123"]]);
});

test("secure-workspace packs, encrypts, and decrypts large binary payloads without Buffer", async (t) => {
  const origBuffer = globalThis.Buffer;
  t.after(() => { globalThis.Buffer = origBuffer; });
  globalThis.Buffer = undefined;

  const largeBinary = new Uint8Array(96 * 1024);
  for (let i = 0; i < largeBinary.length; i++) largeBinary[i] = (i * 31) & 255;

  const entries = [
    { path: "日记/2026-04-01.md", bytes: new TextEncoder().encode("# 手机端加密测试\n中文正文") },
    { path: "附件/photo.bin", bytes: largeBinary }
  ];
  const envelope = await secureWorkspace.encryptWorkspace(entries, "mobile-pass-2026", {
    iterations: 100000,
    metadata: { name: "私密空间" }
  });
  const unlocked = await secureWorkspace.unlockWorkspace(envelope, "mobile-pass-2026");
  assert.equal(unlocked.name, "私密空间");
  assert.equal(unlocked.entries.length, 2);
  const restoredNote = unlocked.entries.find((f) => f.path === "日记/2026-04-01.md");
  assert.equal(new TextDecoder().decode(restoredNote.bytes), "# 手机端加密测试\n中文正文");
  const restoredBin = unlocked.entries.find((f) => f.path === "附件/photo.bin");
  assert.deepEqual(restoredBin.bytes, largeBinary);
});

test("desktop-only social helpers degrade cleanly on mobile without invoking Node built-ins", async (t) => {
  const blocked = [];
  const origLoad = Module._load;
  const mobileObsidian = createMobileObsidianStub();
  const nodeModules = new Set(["fs", "path", "os", "crypto", "child_process", "electron", "https", "buffer"]);
  t.mock.method(Module, "_load", function (request, ...args) {
    if (request === "obsidian") return mobileObsidian;
    if (nodeModules.has(request)) {
      blocked.push(request);
      throw new Error("blocked on mobile: " + request);
    }
    return origLoad.call(this, request, ...args);
  });

  const account = { id: "acc-1", brandId: "b-1", active: true, platform: "小红书", name: "测试", identity: "id1" };
  assert.equal(canEmbed({ createElement: () => ({ getURL() {}, reload() {} }) }), false);
  assert.throws(() => partitionFor({ app: { vault: { adapter: { getBasePath: () => "/vault" } } } }, account), /登录窗口/);
  await assert.rejects(launchIsolated(account, "/vault"), /桌面版/);
  await assert.rejects(ensureInbox({ state: { accounts: [account] }, brandId: "b-1", app: { vault: { adapter: {} } } }, account), /桌面版/);

  // openDefault falls back to window.open on mobile
  const opened = [];
  const prevWin = globalThis.window;
  globalThis.window = { open: (url, target, features) => opened.push({ url, target, features }) };
  try {
    await openDefault(account);
  } finally {
    globalThis.window = prevWin;
  }
  assert.equal(opened.length, 1);
  assert.equal(opened[0].url, "https://creator.xiaohongshu.com/");

  // socialOfficial.post fails closed on mobile without requiring https/buffer
  await assert.rejects(socialOfficial.post("https://gateway.example", "start", { provider: "douyin" }), /unavailable/);

  // readVault skips desktop diskStamp fs/path checks on mobile even if getBasePath exists
  const csvBytes = new TextEncoder().encode("粉丝数\n88");
  const fileNode = { path: "报表/2026-04-01.csv", name: "2026-04-01.csv", stat: { size: csvBytes.byteLength, mtime: 100 } };
  const vault = {
    configDir: ".obsidian",
    adapter: { getBasePath: () => "/ignored-on-mobile" },
    getAbstractFileByPath: (p) => (p === fileNode.path ? fileNode : null),
    readBinary: async () => csvBytes.buffer
  };
  const app = { vault, metadataCache: { getFileCache: () => null } };
  const ctx = {
    app,
    plugin: { app, settings: {}, getPrivacyExcludedFolders: () => [] },
    state: { accounts: [account] }
  };
  const reports = [];
  for await (const item of readVault(ctx, account, { kind: "file", path: fileNode.path })) reports.push(item);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].name, "2026-04-01.csv");
  assert.deepEqual(reports[0].bytes, csvBytes);

  assert.deepEqual(blocked, []);
});

test("lookbehind-free helpers preserve exact edge-case behavior for iOS WebKit compatibility", async () => {
  // 1. helm-low-brief sentence split
  const reading = localReading({
    title: "关于印发低空标准体系的通知",
    summary: "短句。本标准体系明确了城市低空运行安全、适航审定与空域管理等核心要求。",
    channel: "policy",
    kind: "政策"
  });
  assert.equal(reading.point, "本标准体系明确了城市低空运行安全、适航审定与空域管理等核心要求。");

  // 2. helm-markdown-syntax inline skip & sup/sub guards
  const segs = parseFriendlyInline("参见[^1]^2^，保留 $a + b$ 与 `~x~`，拒绝 ~~a~b~ 但允许 H~2~O 与 $x$");
  const nonText = segs.filter((s) => s.type !== "text").map((s) => [s.type, s.content]);
  assert.deepEqual(nonText, [["sup", "2"], ["sub", "b"], ["sub", "2"]]);

  // 3. helm-social-inbox sourceDay edge cases
  assert.equal(sourceDay("2026-03-10.csv"), "2026-03-10");
  assert.equal(sourceDay("copy-20260310.csv"), "2026-03-10");
  assert.equal(sourceDay("20260310-20260311.csv"), "");
  assert.equal(sourceDay("920260310.csv"), "");
  assert.equal(sourceDay("202603109.csv"), "");

  // 4. helm-trend-archive underscore escaping keeps intra-word underscores and escapes boundary underscores
  const files = new Map([["", { children: [], path: "" }]]);
  const put = (p, text) => {
    const parts = p.split("/");
    const name = parts.pop();
    const parent = files.get(parts.join("/")) || put(parts.join("/"));
    const node = text == null ? { path: p, name, children: [] } : { path: p, name, text, extension: "md" };
    files.set(p, node);
    parent.children.push(node);
    return node;
  };
  const plugin = {
    app: {
      vault: {
        configDir: ".obsidian",
        getAbstractFileByPath: (k) => files.get(k),
        createFolder: async (p) => put(p),
        create: async (p, text) => put(p, text),
        read: async (n) => n.text,
        process: async (n, fn) => { n.text = fn(n.text); return n.text; }
      },
      workspace: { iterateAllLeaves() {} },
      metadataCache: { getFileCache: () => ({}) }
    },
    settings: { privacy: { excludedFolders: [] } },
    getPrivacyExcludedFolders: () => []
  };
  const item = {
    id: "org/tool_name",
    title: "tool_name _italic_ 中文_词 __bold__",
    url: "https://github.com/org/tool_name",
    summary: "keep foo_bar and escape _edge_ and foo__bar",
    meta: "10 stars"
  };
  const res = await archiveTrend(plugin, "资料/每日趋势", "github", "2026-12-19", [item], Date.now());
  const content = files.get(res.path).text;
  assert.match(content, /tool_name &#95;italic&#95; 中文_词 &#95;&#95;bold&#95;&#95;/);
  assert.match(content, /keep foo_bar and escape &#95;edge&#95; and foo&#95;&#95;bar/);
});
