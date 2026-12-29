// Authentication belongs to the platform. A deliberate read uses only the
// fixed, visible-metric extractor on a supported creator dashboard.
const browser = require("./helm-social-browser.js");
const { setInlineStyles } = require("./dom-utils.js");

function canEmbed(doc) {
  if (!doc?.createElement) return false;
  try {
    if (require("obsidian").Platform?.isDesktopApp !== true) return false;
    const tag = doc.createElement("webview");
    return typeof tag.getURL === "function" && typeof tag.reload === "function";
  } catch {
    return false;
  }
}

function partitionFor(ctx, account) {
  const { Platform } = require("obsidian");
  if (!Platform || !Platform.isDesktopApp) {
    throw new Error("无法建立账号专属的登录窗口。");
  }
  const base = ctx.app.vault.adapter?.getBasePath?.();
  if (!base || !account?.active || !account.id || !account.brandId || !browser.creatorUrl(account.platform)) {
    throw new Error("无法建立账号专属的登录窗口。");
  }
  // Same stable slot before and after assigning a brand. The partition is
  // device-local and distinct from the default Obsidian browsing session.
  const scope = browser.profileScope(account, base);
  return "persist:helm-social-" + require("crypto").createHash("sha256").update(scope).digest("hex");
}

function officialHost(platform, address) {
  try {
    const expected = new URL(browser.creatorUrl(platform));
    const url = new URL(address);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return "";
    if (url.hostname === expected.hostname) return url.hostname;
    if (platform === "B站" && url.hostname === "passport.bilibili.com") return url.hostname;
  } catch {
    // Unsupported platforms and invalid top-level URLs are not rendered.
  }
  return "";
}

function browserKey(account) {
  return "helm-social-browser-v1:" + JSON.stringify([account.platform, account.id]);
}

function preferredBrowser(ctx, account) {
  try {
    return ctx.app.loadLocalStorage(browserKey(account)) === "external" ? "external" : "helm";
  } catch {
    return "helm";
  }
}

function rememberBrowser(ctx, account, mode) {
  try { ctx.app.saveLocalStorage(browserKey(account), mode); } catch { /* Per-device hint only. */ }
}

function attachSite(ctx, dialog, account, onExternal) {
  const platform = account.platform;
  const home = browser.creatorUrl(platform);
  const doc = dialog.node.ownerDocument;
  const shell = ctx.el(dialog.body, "div", "hs-web-shell");
  dialog.node.classList.add("hs-web-dialog");
  const toolbar = ctx.el(shell, "div", "hs-web-toolbar");
  const origin = ctx.el(toolbar, "strong", "hs-web-origin");
  const controls = ctx.el(toolbar, "div", "hs-row");
  const area = ctx.el(shell, "div", "hs-web-viewport");
  const progress = ctx.el(area, "div", "hs-web-progress");
  progress.setAttribute("role", "status");
  ctx.el(shell, "div", "hs-muted hs-web-tip",
    "请核对官方域名，优先扫码。仅在信任已启用插件时使用内嵌登录。Chrome 与 Helm 的登录状态相互独立。");
  let guest = null;
  let timeout;
  let mode = "helm";
  let ready = false;
  let disposed = false;
  let version = 0;
  let onReady, wait;
  function changed() {
    version++;
    clearTimeout(wait);
  }

  function unload() {
    changed();
    clearTimeout(timeout);
    const current = guest;
    guest = null;
    ready = false;
    current?.remove();
  }

  function fail(message) {
    unload();
    origin.textContent = platform + " · 页面未加载";
    progress.hidden = false;
    progress.textContent = message;
  }

  function mount() {
    unload();
    if (disposed || ctx.closed) return;
    mode = "helm";
    progress.hidden = false;
    progress.textContent = "正在打开" + platform + "官方页面…";
    origin.textContent = officialHost(platform, home);
    try {
      const tag = doc.createElement("webview");
      if (!home || typeof tag.getURL !== "function" || typeof tag.reload !== "function") {
        fail("当前 Obsidian 不支持内嵌浏览。可在外部浏览器中继续。");
        return;
      }
      tag.setAttribute("partition", partitionFor(ctx, account));
      tag.setAttribute("webpreferences",
        "sandbox=yes,contextIsolation=yes,nodeIntegration=no,nodeIntegrationInSubFrames=no,webSecurity=yes,allowRunningInsecureContent=no");
      tag.setAttribute("aria-label", platform + "官方创作后台");
      tag.className = "hs-web-page";
      setInlineStyles(tag, { visibility: "hidden" });
      guest = tag;
      function active() {
        return !disposed && guest === tag && !ctx.closed;
      }
      function checkURL(address) {
        if (!active()) return false;
        const host = officialHost(platform, address);
        if (!host) {
          fail("页面已离开允许的官方域名，内嵌窗口已关闭。请重试或在外部浏览器中继续。");
          return false;
        }
        origin.textContent = host;
        return true;
      }
      function loaded() {
        if (!active()) return;
        let address;
        try { address = tag.getURL(); } catch { return; }
        if (!address || address === "about:blank" || !checkURL(address)) return;
        clearTimeout(timeout);
        progress.hidden = true;
        setInlineStyles(tag, { visibility: "visible" });
        // A loaded page is not proof of identity. Only the owner can
        // confirm which account the site actually displays.
        ready = true;
        if (onReady && readable()) {
          clearTimeout(wait);
          wait = setTimeout(() => {
            if (!active() || !readable() || !onReady) return;
            const run = onReady;
            onReady = null;
            run();
          }, 1300);
        }
      }
      function loading() {
        if (!active()) return;
        ready = false;
        setInlineStyles(tag, { visibility: "hidden" });
        progress.hidden = false;
        progress.textContent = "正在加载" + platform + "官方页面…";
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          if (active() && !ready) fail("加载超时。请检查网络，或在 Chrome 中打开官方页面。");
        }, 30000);
      }
      // Webview navigation events are notifications, not a cancellable
      // firewall. Detach the guest if it navigates away from official hosts.
      for (const name of ["will-navigate", "did-start-navigation", "did-redirect-navigation", "did-navigate", "did-navigate-in-page"]) {
        tag.addEventListener(name, event => {
          if (!active() || event.isMainFrame === false) return;
          changed();
          if (!checkURL(event.url)) return;
          if (name === "did-start-navigation" && !event.isInPlace && !event.isSameDocument) loading();
          if (name === "did-navigate-in-page") loaded();
        });
      }
      for (const name of ["dom-ready", "did-finish-load"]) tag.addEventListener(name, loaded);
      tag.addEventListener("did-fail-load", event => {
        if (active() && event.isMainFrame !== false && event.errorCode !== -3) {
          fail("官方页面加载失败。请重试，或在 Chrome 中打开。");
        }
      });
      tag.addEventListener("render-process-gone", () => {
        if (active()) fail("平台窗口已关闭，请点击重新加载。");
      });
      loading();
      tag.setAttribute("src", home);
      area.appendChild(tag);
    } catch {
      fail("当前环境无法加载内嵌页面。可以改用 Chrome 登录。");
    }
  }

  ctx.btn(controls, "重新加载", mount, "quiet");
  ctx.btn(controls, "在 Chrome 中打开", async () => {
    if (disposed || ctx.closed || !await onExternal()) return;
    if (disposed || ctx.closed) return;
    unload();
    mode = "external";
    origin.textContent = platform + " · 外部浏览器";
    progress.textContent = "请在浏览器里完成登录并核对账号，再回到 Helm 确认。";
    progress.hidden = false;
  });
  function destroy() {
    onReady = null;
    disposed = true;
    unload();
  }
  function readable() {
    if (disposed || ctx.closed || !ready || !guest || mode !== "helm" || guest.isConnected === false ||
        dialog.node.open === false || doc.visibilityState === "hidden") return false;
    try {
      const url = guest.getURL();
      return !!officialHost(platform, url) && require("./helm-social-page.js").pagePlatform(url) === platform;
    } catch { return false; }
  }
  async function readPage() {
    onReady = null;
    clearTimeout(wait);
    if (!readable()) throw new Error("请先在 Helm 内登录，打开创作者首页、数据分析或作品管理页，等待加载完成。");
    const tag = guest, at = version, address = tag.getURL();
    if (typeof tag.executeJavaScript !== "function") throw new Error("当前窗口不支持读取，仍可在数据中心粘贴报表。");
    const guard = () => {
      if (tag !== guest || at !== version || !readable() || tag.getURL() !== address) {
        throw new Error("后台页面已切换或关闭，请重新读取。");
      }
    };
    let timer, snapshot;
    try {
      const fixed = require("./helm-social-page.js").readerScript();
      snapshot = await Promise.race([
        tag.executeJavaScript(fixed, false),
        new Promise((_, reject) => { timer = setTimeout(reject, 5000); })
      ]);
    } catch {
      throw new Error("未能读取当前页，请确认页面已加载，或改用报表导入。");
    } finally {
      clearTimeout(timer);
    }
    guard();
    return { snapshot, guard };
  }
  mount();
  return {
    destroy, readPage, readable,
    readWhenReady(callback) { onReady = callback; },
    get mode() { return mode; },
    canConfirm() {
      if (disposed || ctx.closed) return false;
      if (mode === "external") return true;
      try { return ready && !!guest && !!officialHost(platform, guest.getURL()); } catch { return false; }
    }
  };
}

module.exports = { browserKey, canEmbed, partitionFor, officialHost, attachSite, preferredBrowser, rememberBrowser };
