// Minimal modern microtask replacement for the legacy IE6-8 `immediate` package
// pulled in transitively by mammoth -> jszip -> lie.
function immediate(task) {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(task);
  } else {
    Promise.resolve().then(task);
  }
}

module.exports = immediate;
