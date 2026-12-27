const test = require("node:test");
const assert = require("node:assert/strict");
const { platformIcon } = require("../src/helm-social-icons.js");

function fixture() {
  function setAttribute(name, value) { this.attrs[name] = String(value); }
  function appendChild(child) { this.children.push(child); }
  const doc = {
    createElementNS(ns, tag) {
      return { ownerDocument: doc, ns, tag, attrs: {}, children: [], setAttribute, appendChild };
    }
  };
  return doc.createElementNS("", "div");
}

test("platform marks render as self-contained decorative SVGs in the caller's document", () => {
  const parent = fixture();
  const icons = ["小红书", "抖音", "B站", "其他"].map((p) => platformIcon(parent, p));
  assert.deepEqual(icons, parent.children);
  assert.deepEqual(icons.map((svg) => svg.children[0].attrs.fill), ["#FF2442", "#090909", "#FB7299", "#536F79"]);
  for (const svg of icons) {
    assert.equal(svg.attrs.class, "hs-platform-icon");
    assert.equal(svg.attrs.viewBox, "0 0 32 32");
    assert.equal(svg.attrs["aria-hidden"], "true");
    assert.equal(svg.attrs.focusable, "false");
    assert.equal(svg.tag, "svg");
    for (const node of [svg, ...svg.children]) {
      assert.equal(node.ownerDocument, parent.ownerDocument);
      assert.equal(node.ns, "http://www.w3.org/2000/svg");
      assert.ok(["svg", "rect", "path"].includes(node.tag));
      assert.doesNotMatch(JSON.stringify(node.attrs), /href|https?:|data:|url\(|"on[a-z]+"|style|font-family/i);
    }
  }
  assert.equal(icons[0].children[1].attrs["fill-rule"], "evenodd");
  assert.deepEqual(icons[1].children.slice(1).map((s) => s.attrs.fill), ["#25F4EE", "#FE2C55", "#FFFFFF"]);
  assert.equal(icons[1].children[1].attrs.d, icons[1].children[2].attrs.d);
  assert.equal(icons[2].children.filter((s) => s.tag === "rect" && s.attrs.fill === "#FFFFFF").length, 2);
});

test("custom names never become markup, classes, colors, identifiers or URLs", () => {
  const parent = fixture();
  for (const value of [null, undefined, "__proto__", "constructor", '<image href="https://invalid.example/" />']) {
    assert.deepEqual(platformIcon(parent, value), platformIcon(parent, "其他"));
  }
  for (const name of ["B 站", "哔哩哔哩", "bilibili"]) {
    assert.deepEqual(platformIcon(parent, name), platformIcon(parent, "B站"));
  }
});
