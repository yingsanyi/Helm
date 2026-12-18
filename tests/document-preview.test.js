const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { zipSync, strToU8 } = require("fflate");
const { DOMParser } = require("@xmldom/xmldom");

const originalLoad = Module._load;
Module._load = function (request) {
  if (request === "obsidian") {
    return {
      Modal: class Modal {},
      Notice: class Notice {}
    };
  }
  return originalLoad.apply(this, arguments);
};
let preview;
try {
  preview = require("../src/document-preview.js");
} finally {
  Module._load = originalLoad;
}

global.DOMParser = DOMParser;

function createXlsx() {
  return zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Other" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>'),
    "xl/sharedStrings.xml": strToU8('<sst><si><t>Name</t></si><si><r><t>Annual </t></r><r><t>report</t></r></si></sst>'),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><f>40+2</f><v>42</v></c></row></sheetData></worksheet>'),
    "xl/worksheets/sheet2.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="b"><v>1</v></c></row></sheetData></worksheet>')
  });
}

function createDocx() {
  return zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello Word preview</w:t></w:r></w:p></w:body></w:document>')
  });
}

class PreviewElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = {};
    this.isConnected = true;
    this.hidden = false;
    this._textContent = "";
    this.classList = {
      add: (name) => {
        const names = new Set(String(this.className || "").split(/\s+/).filter(Boolean));
        names.add(name);
        this.className = Array.from(names).join(" ");
      }
    };
  }
  get childNodes() { return this.children; }
  get textContent() { return this.children.length ? this.children.map((child) => child.textContent || "").join("") : this._textContent; }
  set textContent(value) { this.children = []; this._textContent = String(value); }
  appendChild(child) {
    this.children.push(child);
    child.isConnected = this.isConnected;
    return child;
  }
  replaceChildren(...children) {
    this.children = [];
    children.forEach((child) => this.appendChild(child));
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  querySelectorAll(selector) {
    const tags = new Set(selector.split(",").map((tag) => tag.trim().toUpperCase()));
    const found = [];
    const visit = (node) => node.children.forEach((child) => {
      if (tags.has(String(child.tagName).toUpperCase())) found.push(child);
      visit(child);
    });
    visit(this);
    return found;
  }
  scrollIntoView(options) { this.scrollOptions = options; }
}

class PreviewDocument {
  createElement(tagName) { return new PreviewElement(tagName, this); }
  createDocumentFragment() { return new PreviewElement("#document-fragment", this); }
  createTextNode(value) {
    const node = new PreviewElement("#text", this);
    node.nodeType = 3;
    node.nodeValue = String(value);
    node.textContent = String(value);
    return node;
  }
}

function createPreviewHost() {
  const documentRef = new PreviewDocument();
  const host = new PreviewElement("host", documentRef);
  return { host, documentRef };
}

test("classifies Word and spreadsheet extensions for Helm module listings", () => {
  assert.equal(preview.isOfficeDocumentFile({ path: "Projects/report.DOC" }), true);
  assert.equal(preview.isOfficeDocumentFile("Projects/table.tsv"), true);
  assert.equal(preview.isOfficePreviewableFile("Projects/report.docx"), true);
  assert.equal(preview.isOfficePreviewableFile("Projects/report.doc"), false);
  assert.equal(preview.isOfficePreviewableFile("Projects/deck.pptx"), false);
});

test("parses CSV quoting, embedded newlines, delimiters, and column limits", () => {
  const parsed = preview.parseCsv('Name;Note;Value\r\nAlice;"line 1\nline 2";42\r\nBob;"say ""hi""";7', { maxColumns: 2 });
  assert.equal(parsed.delimiter, ";");
  assert.deepEqual(parsed.rows, [
    ["Name", "Note"],
    ["Alice", "line 1\nline 2"],
    ["Bob", 'say "hi"']
  ]);
  assert.equal(parsed.totalRows, 3);
  assert.equal(parsed.truncated, true);
});

test("continues parsing past row limits and avoids counting a trailing newline", () => {
  const parsed = preview.parseCsv("a,b\n1,2\n3,4\n", { maxRows: 2 });
  assert.deepEqual(parsed.rows, [["a", "b"], ["1", "2"]]);
  assert.equal(parsed.totalRows, 3);
  assert.equal(parsed.truncated, true);
});

test("parses XLSX shared strings, inline text, formulas, sheets, and original row numbers", () => {
  const workbook = preview.parseXlsx(createXlsx());
  assert.equal(workbook.kind, "spreadsheet");
  assert.equal(workbook.sheets.length, 2);
  assert.equal(workbook.sheets[0].name, "Data");
  assert.deepEqual(workbook.sheets[0].rows, [["Name", "Value"], ["Annual report", "42"]]);
  assert.deepEqual(workbook.sheets[0].rowNumbers, [1, 3]);
  assert.deepEqual(workbook.sheets[1].rows, [["TRUE"]]);
});

test("limits XLSX preview rows and flags truncation", () => {
  const workbook = preview.parseXlsx(createXlsx(), { maxRows: 1 });
  assert.deepEqual(workbook.sheets[0].rows, [["Name", "Value"]]);
  assert.equal(workbook.sheets[0].truncated, true);
});

test("converts a DOCX buffer to previewable HTML without modifying the source", async () => {
  const bytes = createDocx();
  const before = Buffer.from(bytes).toString("hex");
  const data = await preview.loadOfficeDocument("Notes/letter.docx", bytes);
  assert.equal(data.kind, "word");
  assert.match(data.html, /Hello Word preview/);
  assert.equal(Buffer.from(bytes).toString("hex"), before);
});

test("renders a collapsible Word outline with working heading navigation", () => {
  const { host, documentRef } = createPreviewHost();
  preview.renderOfficeDocumentContent(host, {
    kind: "word",
    html: "<div><h1>Overview</h1><p>Intro</p><h2>Technical Details</h2></div>"
  }, documentRef);

  const content = host.children[0];
  const outline = content.children[0];
  const article = content.children[1];
  const buttons = outline.children[1].children.map((item) => item.children[0]);
  const headings = article.querySelectorAll("h1, h2, h3, h4, h5, h6");

  assert.equal(content.className.includes("has-outline"), true);
  assert.equal(outline.tagName, "details");
  assert.equal(outline.open, true);
  assert.deepEqual(buttons.map((button) => button.textContent), ["Overview", "Technical Details"]);
  assert.equal(headings[0].attributes.tabindex, "-1");
  buttons[1].onclick();
  assert.deepEqual(headings[1].scrollOptions, { behavior: "smooth", block: "start" });
});

test("office preview styles keep status text inside the panel and collapse the outline on narrow panes", () => {
  const styles = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8");
  assert.match(styles, /\.helm-office-preview-status\s*\{[^}]*display:\s*block;[^}]*width:\s*100%;/s);
  assert.match(styles, /\.helm-office-preview-content\.has-outline\s*\{[^}]*grid-template-columns:\s*minmax\(180px,\s*230px\)\s+minmax\(0,\s*1fr\)/s);
  assert.match(styles, /@container\s*\(max-width:\s*820px\)/);
  assert.match(styles, /\.helm-office-preview-outline\s*\{[^}]*max-height:/s);
});

test("rejects unsupported legacy Word preview and oversized input", async () => {
  await assert.rejects(() => preview.loadOfficeDocument("letter.doc", new Uint8Array([1, 2])), /不支持/);
  await assert.rejects(() => preview.loadOfficeDocument("table.csv", new Uint8Array(25 * 1024 * 1024 + 1)), /25 MB/);
});

test("mounts spreadsheet preview inline and exposes close and native-open actions", async () => {
  const { host, documentRef } = createPreviewHost();
  const source = new TextEncoder().encode("Name,Value\nAlice,42");
  let closed = false;
  let openedNative = false;
  const mounted = preview.mountOfficeDocumentPreview(host, {
    vault: { readBinary: async () => source }
  }, { path: "Reports/data.csv", basename: "data" }, {
    documentRef,
    onClose: () => { closed = true; },
    onOpenNative: () => { openedNative = true; }
  });

  await mounted.loadPromise;

  assert.equal(host.children[0], mounted.panel);
  assert.notEqual(mounted.statusEl.textContent, "正在读取文档…");
  assert.equal(mounted.bodyEl.children.length, 1);
  assert.equal(source[0], "N".charCodeAt(0));
  mounted.panel.children[0].children[3].onclick();
  mounted.panel.children[0].children[4].onclick();
  assert.equal(openedNative, true);
  assert.equal(closed, true);
});

test("does not render a pending preview after its host becomes inactive", async () => {
  const { host, documentRef } = createPreviewHost();
  let finishRead;
  let active = true;
  const mounted = preview.mountOfficeDocumentPreview(host, {
    vault: { readBinary: () => new Promise((resolve) => { finishRead = resolve; }) }
  }, { path: "Reports/data.csv", basename: "data" }, {
    documentRef,
    isActive: () => active
  });

  await Promise.resolve();
  active = false;
  finishRead(new TextEncoder().encode("Name,Value\nAlice,42"));
  await mounted.loadPromise;

  assert.equal(mounted.statusEl.textContent, "正在读取文档…");
  assert.equal(mounted.bodyEl.children.length, 0);
});
