const test = require("node:test");
const assert = require("node:assert/strict");
const { renderReportSettings } = require("../src/helm-social-report-settings.js");
const { configure, settings } = require("../src/helm-social-sync.js");
const inbox = require("../src/helm-social-inbox.js");

function fixture() {
  const account = { id: "a", brandId: "b", platform: "抖音", name: "示例账号", active: true };
  const changes = { refresh: 0, sync: 0, notices: [] };
  const local = new Map();
  const files = new Map(["报表", "报表/增长.csv", "报表/完播率.xlsx", "报表/草稿.md"].map(path =>
    [path, { path, ...(path === "报表" ? { children: [] } : { stat: { size: 10, mtime: 2 } }) }]));
  const app = {
    loadLocalStorage: key => structuredClone(local.get(key)),
    saveLocalStorage: (key, value) => local.set(key, structuredClone(value)),
    vault: {
      getAbstractFileByPath: key => files.get(key),
      getAllLoadedFiles: () => [...files.values()],
      readBinary: () => assert.fail("binding must not read report bytes")
    }
  };
  const plugin = { app, settings: {}, getPrivacyExcludedFolders: () => [] };
  const tree = node => [node, ...node.children.flatMap(tree)];
  function el(parent, tag, kind, textContent) {
    const node = {
      tag, kind, textContent, children: [], isConnected: true,
      querySelectorAll: () => tree(node).filter(item => ["input", "select"].includes(item.tag)),
      replaceChildren() {
        for (const child of tree(node).slice(1)) child.isConnected = false;
        node.children = [];
      }
    };
    if (parent) parent.children.push(node);
    return node;
  }
  const root = el(null, "div");
  let dialog, id = 0;
  const ctx = {
    app, plugin, state: { accounts: [account] }, rootPath: "运营", el,
    isFresh: async () => true, id: () => "id" + ++id,
    notice: msg => changes.notices.push(msg), refresh: () => changes.refresh++,
    confirm: async () => true,
    input: (parent, label, value) => Object.assign(el(parent, "input"), { label, value }),
    select: (parent, label, value, choices) => Object.assign(el(parent, "select"), { label, value, choices }),
    btn: (parent, label, action) => Object.assign(el(parent, "button"), { label, action }),
    dialog() {
      const node = el(null, "dialog");
      node.open = true;
      dialog = {
        node, body: el(node, "div"), footer: el(node, "footer"),
        close() { node.open = false; node.replaceChildren(); dialog = null; }
      };
      return dialog;
    }
  };
  const redraw = () => {
    root.replaceChildren();
    renderReportSettings(ctx, root, account, { redraw, sync: () => changes.sync++ });
  };
  const find = label => tree(dialog?.node || root).find(node => (node.textContent || node.label) === label);
  const click = label => {
    const button = find(label);
    assert.ok(button && !button.disabled, label);
    return button.action();
  };
  function set(label, value) {
    const field = find(label);
    assert.ok(field && !field.disabled, label);
    if (field.choices) assert.ok(field.choices.some(([id]) => value === id));
    field.value = value;
    (field.oninput || field.onchange)?.();
  }
  redraw();
  return { ctx, account, local, files, changes, find, click, set, redraw, read: () => settings(ctx, account) };
}

test("search never implicitly binds a path, and cancelling does not save the draft", async () => {
  const { local, find, click, set } = fixture();
  await click("绑定报表");
  assert.equal(find("报表来源").value, "file");
  assert.equal(find("缺少账号标识时").value, "ask");
  assert.equal(find("检查频率").value, "click");
  assert.equal(find("保存绑定").disabled, true);
  set("搜索路径", "增长");
  assert.deepEqual(find("报表文件").choices.map(row => row[0]), ["", "报表/增长.csv"]);
  assert.equal(find("保存绑定").disabled, true);
  set("报表文件", "报表/增长.csv");
  assert.equal(find("保存绑定").disabled, false);
  set("缺少账号标识时", "yes");
  set("搜索路径", "完播率");
  assert.equal(find("保存绑定").disabled, true);
  assert.equal(find("缺少账号标识时").value, "ask");
  await click("取消");
  assert.equal(local.size, 0);
});

test("bind, edit, sync and unbind keep per-source trust local and apply explicit choices only", async () => {
  const { ctx, changes, find, click, set, read } = fixture();
  await click("绑定报表");
  set("报表文件", "报表/增长.csv");
  set("检查频率", "auto");
  set("缺少账号标识时", "yes");
  set("表中缺口径时使用", "daily");
  await click("保存绑定");
  const original = read();
  assert.deepEqual(original.source, { kind: "file", path: "报表/增长.csv" });
  assert.equal(original.automatic, true);
  assert.equal(original.trust, true);
  assert.equal(original.mode, "daily");
  assert.equal(changes.refresh, 1);
  assert.equal(changes.sync, 0);
  await click("同步报表");
  assert.equal(changes.sync, 1);
  await click("修改绑定");
  assert.equal(find("报表文件").value, "报表/增长.csv");
  assert.equal(find("缺少账号标识时").value, "yes");
  set("报表来源", "folder");
  assert.equal(find("缺少账号标识时").value, "ask");
  await click("取消");
  assert.deepEqual(read(), original);
  await click("修改绑定");
  set("报表来源", "folder");
  set("报表文件夹", "报表");
  await click("保存绑定");
  assert.deepEqual(read().source, { kind: "folder", path: "报表" });
  assert.equal(read().trust, false);
  ctx.confirm = async () => false;
  await click("解除绑定");
  assert.equal(read().enabled, true);
  ctx.confirm = async () => true;
  await click("解除绑定");
  assert.equal(read().enabled, false);
  assert.ok(find("绑定报表"));
});

test("a stale dialog and a disappeared source cannot silently change accounts or locations", async () => {
  const { ctx, account, files, find, click, set, redraw, read } = fixture();
  await click("绑定报表");
  set("报表文件", "报表/增长.csv");
  const other = { kind: "file", path: "报表/完播率.xlsx" };
  await configure(ctx, account, { enabled: true, source: other });
  await assert.rejects(click("保存绑定"), /设置已变化/);
  assert.deepEqual(read().source, other);
  await click("取消");
  files.delete(other.path);
  redraw();
  assert.ok(!find("同步报表"));
  await click("修改绑定");
  assert.equal(find("保存绑定").disabled, true);
  set("报表文件", "报表/增长.csv");
  ctx.isFresh = async () => false;
  await assert.rejects(click("保存绑定"), /设置已变化/);
  assert.deepEqual(read().source, other);
});

test("legacy account inbox remains opt-in and saving blocks concurrent actions", async t => {
  const { ctx, click, set, read, find } = fixture();
  let opened = 0;
  t.mock.method(inbox, "ensureInbox", async () => {});
  t.mock.method(inbox, "openInbox", async () => { opened++; });
  await click("绑定报表");
  set("报表来源", "inbox");
  await click("启用并打开目录");
  assert.equal(opened, 1);
  assert.deepEqual(read().source, { kind: "inbox", path: "" });
  let release;
  ctx.isFresh = () => new Promise(resolve => { release = resolve; });
  const pending = click("同步报表");
  await assert.rejects(click("解除绑定"), /正在处理/);
  assert.ok(find("打开目录"));
  release(true);
  await pending;
  assert.equal(read().enabled, true);
});
