const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeskWind } = require("../src/helm-desk-wind.js");

// Drive the real wind solver with deterministic frame times, measured paper
// dimensions and event targets. No wall clock, animation library or DOM package.
class Element extends EventTarget {
  constructor(name = "") {
    super();
    this.className = name;
    this.classList = new Set();
    this.classList.remove = this.classList.delete;
    this.dataset = {};
    this.style = {
      removeProperty(key) { delete this[key === "clip-path" ? "clipPath" : key]; }
    };
    this.children = [];
    this.attrs = {};
  }
  setAttribute(key, value) { this.attrs[key] = value; }
  append(child) { this.children.push(child); child.parentElement = this; }
  querySelector(selector) { return this.children.find((el) => el.className === selector.replace(/^\./, "")); }
  matches(selector) { return selector === ":focus-visible" && this.keyboardFocus; }
  fire(type, values = {}) { this.dispatchEvent(Object.assign(new Event(type), values)); }
}

function scene(t) {
  const doc = new Element();
  const board = new Element("board");
  const parts = { board, silk: new Element(), boughs: new Element(), rays: new Element(), pollen: new Element() };
  const cards = [0, 1, 2].map((col) => {
    const anchor = new Element("clipSlot");
    const pin = new Element("clothespin");
    const paper = new Element("paper");
    const footer = new Element("footer");
    anchor.dataset = { col, row: 0 };
    paper.offsetWidth = 300;
    paper.offsetHeight = 320;
    footer.offsetHeight = 40;
    paper.append(footer);
    anchor.append(paper);
    anchor.append(pin);
    board.append(anchor);
    return { anchor, pin, paper, footer };
  });
  board.dataset.cols = cards.length;
  board.querySelectorAll = (selector) => selector === ".clipSlot" ? board.children : [];
  const frames = new Map();
  let now = 0, sequence = 0;
  function advance(n, ms = 16) {
    for (let i = 0; i < n; i++) {
      now += ms;
      assert.ok(frames.size <= 1, "only one animation loop per desk");
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((fn) => fn(now));
    }
  }
  const observers = {};
  const observer = (key) => class {
    constructor(fn) { this.targets = new Set(); this.notify = fn; observers[key] = this; }
    observe(element) { this.targets.add(element); }
    disconnect() { this.targets.clear(); }
  };
  doc.createElement = doc.createElementNS = () => new Element();
  doc.defaultView = {
    IntersectionObserver: observer("intersection"),
    ResizeObserver: observer("resize"),
    getComputedStyle: () => ({ columnGap: "20px", getPropertyValue: () => "-1deg" }),
    requestAnimationFrame(fn) { frames.set(++sequence, fn); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); }
  };
  const wind = createDeskWind({ ownerDocument: doc, getElementById: (id) => parts[id] });
  wind.attach();
  t.after(() => wind.destroy());
  return { wind, cards, frames, doc, observers, advance, parts };
}

function pitch(paper) {
  return Number(paper.style.transform.match(/rotateX\(([-.\d]+)deg\)/)[1]);
}

test("wind holds the clipped edge at the peg and makes the underside meet the moving corner", (t) => {
  const { cards, wind, advance, parts } = scene(t);
  const edge = () => parts.silk.children[0].attrs.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  const rest = edge();
  wind.strength(1);
  advance(45);
  assert.deepEqual(edge().slice(0, 2), rest.slice(0, 2));
  assert.notEqual(edge()[12], rest[12], "the curtain hem billows while the top stays fixed");
  for (const { anchor, pin, paper, footer } of cards) {
    assert.equal(pin.style.transform, undefined);
    assert.equal(anchor.style.transform, undefined);
    assert.ok(anchor.classList.has("in-air"));
    assert.ok(pitch(paper) > 0 && pitch(paper) <= 26);
    const path = paper.style.clipPath.match(/-?\d+(?:\.\d+)?/g).map(Number);
    assert.deepEqual(path.slice(0, 3), [0, 0, paper.offsetWidth]);
    const fold = paper.querySelector(".roll-under");
    const [width, height] = fold.style.transform.match(/^scale\(([\d.]+),([\d.]+)\)/).slice(1).map((v) => Number(v) * 100);
    const corner = fold.classList.has("flip") ? path.at(-1) : path[3];
    assert.ok(width > 0 && width < paper.offsetWidth / 2);
    assert.ok(height > 0 && height < footer.offsetHeight);
    assert.ok(Math.abs(paper.offsetHeight - corner - height) < 0.006);
    assert.ok(Number(anchor.querySelector(".cast-paper").style.opacity) < 0.29);
  }
});

test("pointer and keyboard holds settle only the selected card, and touching does not freeze it", (t) => {
  const { cards: [first, other], wind, advance } = scene(t);
  wind.strength(1);
  advance(40);
  first.anchor.fire("pointerenter", { pointerType: "mouse" });
  advance(1);
  assert.ok(first.paper.style.transform, "the motion settles gradually");
  advance(180);
  assert.equal(first.paper.style.transform, undefined);
  assert.equal(first.paper.style.clipPath, undefined);
  assert.equal(first.footer.style.transform, undefined);
  assert.ok(pitch(other.paper) > 0);
  first.anchor.keyboardFocus = true;
  first.anchor.fire("focusin");
  first.anchor.fire("pointerleave");
  advance(30);
  assert.ok(!first.anchor.classList.has("in-air"));
  first.anchor.fire("focusout");
  first.anchor.fire("pointerenter", { pointerType: "touch" });
  advance(100);
  assert.ok(pitch(first.paper) > 0);
  first.anchor.fire("focusin");
  advance(180);
  assert.equal(first.paper.style.transform, undefined);
});

test("gusts increase lift, long frames stay bounded and zero strength lets the loop idle", (t) => {
  const low = scene(t);
  const high = scene(t);
  low.wind.strength(1);
  high.wind.strength(1.46);
  let mild = 0, gust = 0;
  for (let i = 0; i < 70; i++) {
    low.advance(1);
    high.advance(1);
    mild += pitch(low.cards[0].paper);
    gust += pitch(high.cards[0].paper);
  }
  assert.ok(gust > mild * 1.1);
  high.advance(1, 60000);
  for (const { paper } of high.cards) {
    assert.ok(pitch(paper) >= 0 && pitch(paper) <= 26);
    assert.doesNotMatch(paper.style.clipPath, /NaN|Infinity/);
  }
  high.wind.strength(0);
  high.advance(200);
  assert.equal(high.frames.size, 0);
  assert.ok(high.cards.every(({ anchor }) => !anchor.classList.has("in-air")));
  assert.equal(low.frames.size, 1);
});

test("resize, hide, pause, reattach and teardown do not leak frames or duplicate paper layers", (t) => {
  const { wind, cards, frames, doc, observers, advance } = scene(t);
  const { anchor, paper } = cards[0];
  wind.strength(1);
  advance(20);
  const original = paper.style.transform;
  observers.intersection.notify([{ target: anchor, isIntersecting: false }]);
  advance(25);
  assert.equal(paper.style.transform, original);
  observers.resize.notify([{ target: paper, borderBoxSize: [{ inlineSize: 210, blockSize: 250 }] }]);
  observers.intersection.notify([{ target: anchor, isIntersecting: true }]);
  advance(2);
  assert.match(paper.style.clipPath, /M0 0H210V/);
  doc.hidden = true;
  doc.fire("visibilitychange");
  advance(1);
  assert.equal(frames.size, 0);
  doc.hidden = false;
  doc.fire("visibilitychange");
  advance(2);
  assert.equal(frames.size, 1);
  wind.pause();
  assert.equal(frames.size, 0);
  const layers = paper.children.length;
  wind.attach();
  wind.attach();
  advance(2);
  assert.equal(paper.children.length, layers);
  assert.equal(observers.resize.targets.size, cards.length);
  assert.equal(observers.intersection.targets.size, cards.length);
  wind.destroy();
  doc.fire("visibilitychange");
  assert.equal(frames.size, 0);
  assert.equal(observers.resize.targets.size, 0);
  assert.equal(observers.intersection.targets.size, 0);
});
