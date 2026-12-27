// Safe DOM & sanitization utilities shared across Helm views.
// Avoids direct innerHTML/outerHTML/insertAdjacentHTML and static style property
// assignments while remaining compatible with Shadow DOM, SVG, and unit tests.

function docOf(node) {
  if (node) {
    if (node.nodeType === 9) return node;
    if (node.ownerDocument) return node.ownerDocument;
    if (node.host && node.host.ownerDocument) return node.host.ownerDocument;
  }
  if (typeof activeDocument !== "undefined") return activeDocument;
  return typeof document !== "undefined" ? document : null;
}

function parseNodes(doc, markup, isSvg = false) {
  const text = String(markup == null ? "" : markup);
  if (!text) return [];
  const win = doc && doc.defaultView;
  const Parser = (win && win.DOMParser) || (typeof DOMParser !== "undefined" ? DOMParser : null);
  if (!Parser) return [];
  const parser = new Parser();
  if (isSvg) {
    const wrapped = '<svg xmlns="http://www.w3.org/2000/svg">' + text + "</svg>";
    const parsed = parser.parseFromString(wrapped, "image/svg+xml");
    const root = parsed && parsed.documentElement;
    if (!root || (typeof root.querySelector === "function" && root.querySelector("parsererror"))) return [];
    return Array.from(root.childNodes || [], (child) =>
      typeof doc.importNode === "function" ? doc.importNode(child, true) : child
    );
  }
  const parsed = parser.parseFromString(text, "text/html");
  const container = parsed && parsed.body;
  if (!container) return [];
  return Array.from(container.childNodes || [], (child) =>
    typeof doc.importNode === "function" ? doc.importNode(child, true) : child
  );
}

function parseHtmlElements(doc, markup) {
  return parseNodes(doc, markup, false).filter((node) => node && (node.nodeType === 1 || node.tag));
}

function setHtml(target, markup) {
  if (!target) return;
  const text = String(markup == null ? "" : markup);
  if (!text) {
    if (typeof target.replaceChildren === "function") target.replaceChildren();
    return;
  }
  const doc = docOf(target);
  const isSvg = target.namespaceURI === "http://www.w3.org/2000/svg";
  const nodes = parseNodes(doc, text, isSvg);
  if (typeof target.replaceChildren === "function") target.replaceChildren(...nodes);
}

function replaceWithHtml(target, markup) {
  if (!target) return;
  const doc = docOf(target);
  const isSvg = target.namespaceURI === "http://www.w3.org/2000/svg";
  const nodes = parseNodes(doc, markup, isSvg);
  target.replaceWith(...nodes);
}

function insertHtmlBefore(refNode, markup) {
  if (!refNode) return;
  const doc = docOf(refNode);
  const isSvg = refNode.namespaceURI === "http://www.w3.org/2000/svg";
  const nodes = parseNodes(doc, markup, isSvg);
  if (typeof refNode.before === "function") {
    refNode.before(...nodes);
  } else if (refNode.parentNode) {
    for (const node of nodes) refNode.parentNode.insertBefore(node, refNode);
  }
}

function adoptShadowStyle(shadow, win, cssText) {
  if (!shadow || !cssText) return;
  const Sheet = (win && win.CSSStyleSheet) || (typeof CSSStyleSheet !== "undefined" ? CSSStyleSheet : null);
  if (Sheet && "adoptedStyleSheets" in shadow) {
    const sheet = new Sheet();
    sheet.replaceSync(cssText);
    shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
  }
}

function setInlineStyles(el, props) {
  if (!el || !props) return;
  if (typeof el.setCssProps === "function") {
    el.setCssProps(props);
    return;
  }
  if (!el.style) return;
  for (const [key, value] of Object.entries(props)) {
    if (typeof el.style.setProperty === "function") el.style.setProperty(key, value);
    else el.style[key] = value;
  }
}

function stripAsciiControl(text, options = {}) {
  const keepTabsAndLines = !!options.keepTabsAndLines;
  const stripC1 = !!options.stripC1;
  const replaceWith = options.replaceWith == null ? "" : String(options.replaceWith);
  const str = String(text == null ? "" : text);
  let out = "";
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f) {
      if (keepTabsAndLines && (code === 0x09 || code === 0x0a || code === 0x0d)) {
        out += str[i];
      } else {
        out += replaceWith;
      }
      continue;
    }
    if (code === 0x7f || (stripC1 && code >= 0x80 && code <= 0x9f)) {
      out += replaceWith;
      continue;
    }
    out += str[i];
  }
  return out;
}

function hasAsciiControl(text, allowDel = false) {
  const str = String(text == null ? "" : text);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f) return true;
    if (!allowDel && code === 0x7f) return true;
  }
  return false;
}

module.exports = {
  parseNodes,
  parseHtmlElements,
  setHtml,
  replaceWithHtml,
  insertHtmlBefore,
  adoptShadowStyle,
  setInlineStyles,
  stripAsciiControl,
  hasAsciiControl
};
