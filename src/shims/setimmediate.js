// Minimal replacement for the legacy IE6-8 `setimmediate` polyfill pulled in
// transitively by mammoth -> jszip. Obsidian desktop (Electron/Node) already
// provides native setImmediate; fall back to setTimeout without eval/script tags.
if (typeof setImmediate === "undefined" && typeof window !== "undefined") {
  window.setImmediate = function setImmediateFallback(fn, ...args) {
    if (typeof fn !== "function") return 0;
    return window.setTimeout(() => fn(...args), 0);
  };
  window.clearImmediate = function clearImmediateFallback(id) {
    window.clearTimeout(id);
  };
}
