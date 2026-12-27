const test = require("node:test");
const assert = require("node:assert/strict");
const { createPhotoDisplay, cropPrint } = require("../src/helm-photo-display.js");

class Element extends EventTarget {
  constructor(document, tag) {
    super();
    this.ownerDocument = document;
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.classList = new Set();
    this.classList.contains = this.classList.has;
    this.style = {
      setProperty(key, value) { this[key] = String(value); },
      removeProperty(key) { delete this[key]; },
      get cssText() { return this.raw; },
      set cssText(value) {
        this.raw = value;
        for (const part of value.split(";").filter(Boolean)) {
          const [key, item] = part.split(":");
          this[key] = item;
        }
      }
    };
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node.parent) node.parent.children = node.parent.children.filter((c) => c !== node);
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    const raw = nodes.filter((n) => n && typeof n.rawHtml === "string").map((n) => n.rawHtml).join("");
    if (raw) this.innerHTML = raw;
    this.append(...nodes.filter((n) => n && typeof n.rawHtml !== "string"));
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  querySelector(selector) {
    if (selector === "." + this.className) return this;
    for (const child of this.children) {
      const match = child.querySelector(selector);
      if (match) return match;
    }
  }
  cloneNode(deep) {
    const copy = new Element(this.ownerDocument, this.tag);
    copy.className = this.className;
    copy.src = this.src;
    if (this.style.raw) copy.style.cssText = this.style.raw;
    if (deep) copy.append(...this.children.map((child) => child.cloneNode(true)));
    return copy;
  }
}

const prints24 = Array.from({ length: 24 }, (_, frame) =>
  ({ id: "print-" + frame, name: "Photo " + frame, frame, favorite: frame === 1 }));

function scene(t) {
  const document = new EventTarget();
  const frames = new Map();
  let now = 0, count = 0;
  const observers = [];
  class Observer {
    constructor(fn) { this.notify = fn; this.targets = new Set(); observers.push(this); }
    observe(node) { this.targets.add(node); }
    disconnect() { this.targets.clear(); }
  }
  document.createElement = (tag) => new Element(document, tag);
  document.defaultView = {
    DOMParser: class {
      parseFromString(markup) { return { body: { childNodes: [{ rawHtml: String(markup || "") }] } }; }
    },
    ResizeObserver: Observer,
    IntersectionObserver: Observer,
    requestAnimationFrame(fn) { frames.set(++count, fn); return count; },
    cancelAnimationFrame(id) { frames.delete(id); }
  };
  const room = document.createElement("div");
  const wall = document.createElement("main");
  const ropes = document.createElement("svg");
  const prints = document.createElement("div");
  const display = createPhotoDisplay({ room, wall, ropes, prints, icon: () => "<svg/>", wind: true });
  const resize = (width, height) => {
    wall.clientWidth = room.clientWidth = width;
    room.clientHeight = height;
    display.layout();
  };
  const advance = (n) => {
    for (let i = 0; i < n; i++) {
      const pending = [...frames.values()];
      frames.clear();
      now += 16;
      pending.forEach((fn) => fn(now));
    }
  };
  resize(1672, 941);
  display.draw(prints24);
  t.after(() => display.destroy());
  return { display, resize, room, wall, prints, ropes, advance, frames, observers };
}

// Evaluate the actual SVG curve independently of the renderer's pin formula.
function heightAt(points, x) {
  const cubic = (t, axis) => (1-t)**3 * points[axis] + 3*(1-t)**2*t * points[axis+2] +
    3*(1-t)*t**2 * points[axis+4] + t**3 * points[axis+6];
  let min = 0, max = 1;
  for (let i = 0; i < 25; i++) {
    const mid = (min + max) / 2;
    if (cubic(mid, 0) < x) min = mid;
    else max = mid;
  }
  return cubic((min + max) / 2, 1);
}

test("all 24 pegs meet their own strand on wide, portrait, compact and immersive walls", (t) => {
  const { room, wall, ropes, prints, resize } = scene(t);
  for (const [w, h, cols, full] of [
    [1672, 941, 6, false], [900, 660, 6, false], [900, 1024, 4, false],
    [719, 640, 3, false], [510, 700, 3, false], [509, 700, 2, false], [390, 820, 2, true]
  ]) {
    if (full) room.classList.add("immersive");
    resize(w, h);
    const curves = Array.from(ropes.innerHTML.matchAll(/<path d="([^"]+)" stroke="url\(#jute\)"/g),
      (match) => match[1].match(/-?\d+(?:\.\d+)?/g).map(Number));
    assert.equal(Number(prints.dataset.cols), cols);
    assert.equal(prints.children.length, 24);
    assert.equal(curves.length, 24 / cols);
    assert.equal(ropes.innerHTML.match(/<circle /g).length, curves.length * 2);
    assert.ok(parseFloat(wall.style.height) >= h);
    assert.equal(ropes.attrs.viewBox, "0 0 " + w + " " + parseFloat(wall.style.height));
    prints.children.forEach((item, i) => {
      const x = parseFloat(item.style.left), y = parseFloat(item.style.top);
      const zoom = Number(item.style["--scale"]);
      assert.ok(zoom > 0);
      assert.ok(Math.abs(y - heightAt(curves[Math.floor(i / cols)], x)) < 0.5, "anchor follows rope at width " + w);
      assert.ok(y + zoom * Number(item.dataset.depth) <= parseFloat(wall.style.height));
      assert.equal(item.dataset.photo, prints24[i].id);
      assert.equal(item.querySelector(".paper").dataset.action, "open");
      assert.equal(item.querySelector(".heart").dataset.action, "star");
      assert.equal(item.querySelector(".heart").attrs["aria-pressed"], String(i === 1));
      const peg = item.querySelector(".peg");
      assert.ok(parseFloat(peg.style.top) < 0 && parseFloat(peg.style.top) + parseFloat(peg.style.height) > 0);
    });
  }
  assert.ok(parseFloat(prints.children[0].style.top) < 100);
});

test("all atlas crops use integer scanlines, with special framing for the three curled prints", () => {
  let rows = 0, draws = 0;
  const ctx = {
    save() {}, restore() {}, beginPath() {}, clip() {}, translate() {},
    transform(...args) { assert.ok(args.every(Number.isFinite)); },
    rect(x, y, w, h) { assert.equal(y, rows++); assert.equal(h, 1); },
    drawImage(img, ...args) { draws++; assert.equal(img, image); assert.deepEqual(args, [0, 0, 1672, 941]); }
  };
  const image = { ownerDocument: { createElement: () => ({ getContext: () => ctx }) } };
  const sizes = prints24.map(({ frame }) => {
    rows = draws = 0;
    const canvas = cropPrint(image, frame);
    assert.equal(rows, canvas.height);
    assert.equal(draws, canvas.height);
    return canvas.width + "x" + canvas.height;
  });
  assert.deepEqual(sizes, [
    "165x85", "145x102", "110x112", "116x87", "120x93", "118x89",
    "127x143", "199x76", "157x86", "146x95", "110x102", "131x94",
    "165x108", "136x93", "149x102", "133x87", "145x87", "128x93",
    "99x54", "135x118", "146x94", "125x108", "141x95", "127x97"
  ]);
  assert.throws(() => cropPrint(image, 24), RangeError);
});

test("the six strips keep a continuous edge as real spring forces curl each print", (t) => {
  const { display, prints, frames } = scene(t);
  const item = prints.children[0];
  const sheet = item.querySelector(".paper"), swing = item.querySelector(".swing");
  display.seek(.75);
  assert.equal(frames.size, 0);
  const capture = () => [swing.style.transform, ...sheet.children.map((s) => s.style.transform)];
  const saved = capture();
  assert.equal(sheet.children.length, 6);
  const cuts = [0, .49, .64, .76, .86, .94, 1];
  const h = parseFloat(sheet.style.height);
  let last = [1, 0, 0, 1, 0, 0];
  for (let i = 1; i < sheet.children.length; i++) {
    const strip = sheet.children[i];
    const matrix = strip.style.transform.slice(7, -1).split(",").map(Number);
    const top = cuts[i] * h;
    assert.ok(Math.abs((matrix[2] - last[2]) * top + matrix[4] - last[4]) < .005);
    assert.ok(Math.abs((matrix[3] - last[3]) * top + matrix[5] - last[5]) < .005);
    last = matrix;
  }
  assert.ok(last[3] < 1);
  assert.equal(item.querySelector(".peg").style.transform, undefined);
  assert.ok(Number(item.querySelector(".shadow").style.opacity) < .36);
  display.seek(1.4);
  assert.notDeepEqual(capture(), saved);
  display.seek(.75);
  assert.deepEqual(capture(), saved);
});

test("imported portrait and landscape photos wrap onto new ropes, pause on hover and release resources", (t) => {
  const { display, prints, ropes, advance, frames, observers } = scene(t);
  const extras = [.7, 1, 1.65].map((ratio, i) => ({ id: "local-" + i, name: "Local", ratio, url: "blob:photo-" + i }));
  display.draw([...prints24, ...extras]);
  assert.equal(ropes.innerHTML.match(/<circle /g).length, 10);
  assert.deepEqual(prints.children.slice(24).map((p) => parseFloat(p.querySelector(".paper").style.width)), [134, 164, 190]);
  const item = prints.children[24];
  assert.equal(item.querySelector(".texture").children[0].src, extras[0].url);
  const swing = item.querySelector(".swing");
  advance(30);
  assert.ok(swing.style.transform);
  item.dispatchEvent(Object.assign(new Event("pointerenter"), { pointerType: "mouse" }));
  advance(180);
  assert.equal(swing.style.transform, undefined);
  item.dispatchEvent(new Event("pointerleave"));
  advance(25);
  assert.ok(swing.style.transform);
  display.pause();
  assert.equal(frames.size, 0);
  display.resume();
  assert.equal(frames.size, 1);
  display.strength(0);
  advance(200);
  assert.equal(frames.size, 0);
  display.destroy();
  assert.ok(observers.every((observer) => !observer.targets.size));
  display.draw(prints24);
  assert.equal(frames.size, 0);
});
