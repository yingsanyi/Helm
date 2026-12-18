const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function (request) {
  if (request === "obsidian") {
    return {
      FileView: class FileView {},
      Modal: class Modal {},
      Notice: class Notice {}
    };
  }
  return originalLoad.apply(this, arguments);
};
let SecureWorkspaceView;
try {
  ({ SecureWorkspaceView } = require("../src/secure-workspace-view.js"));
} finally {
  Module._load = originalLoad;
}

test("a clean lock clears its promise so a later unlock can be locked too", async () => {
  const previousWindow = global.window;
  global.window = { clearTimeout() {} };
  try {
    const lockedMessages = [];
    const view = Object.create(SecureWorkspaceView.prototype);
    Object.assign(view, {
      lockPromise: null,
      saveTimer: null,
      lockTimer: null,
      editorEl: null,
      dirty: false,
      selectedPath: "first.md",
      entries: [{ bytes: Uint8Array.from([1, 2, 3]) }],
      sessionKey: { id: "first session" },
      sessionMetadata: { id: "first metadata" },
      plugin: { untrackSensitiveSession() {} },
      renderLocked(message) { lockedMessages.push(message); },
      setStatus(message) { lockedMessages.push(message); }
    });
    const firstBytes = view.entries[0].bytes;

    await view.lock("first lock", false);

    assert.equal(view.sessionKey, null);
    assert.equal(view.lockPromise, null);
    assert.deepEqual(Array.from(firstBytes), [0, 0, 0]);

    const secondBytes = Uint8Array.from([4, 5, 6]);
    view.sessionKey = { id: "second session" };
    view.sessionMetadata = { id: "second metadata" };
    view.selectedPath = "second.md";
    view.entries = [{ bytes: secondBytes }];

    await view.lock("second lock", false);

    assert.equal(view.sessionKey, null);
    assert.equal(view.sessionMetadata, null);
    assert.equal(view.lockPromise, null);
    assert.deepEqual(view.entries, []);
    assert.deepEqual(Array.from(secondBytes), [0, 0, 0]);
    assert.deepEqual(lockedMessages, ["first lock", "second lock"]);
  } finally {
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});
