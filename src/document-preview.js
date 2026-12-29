const mammoth = require("mammoth");
const { unzipSync } = require("fflate");
const { cellToString, readXls } = require("xls-reader");

const MODULE_DOCUMENT_EXTENSIONS = new Set(["doc", "docx", "xls", "xlsx", "csv", "tsv"]);
const OFFICE_PREVIEW_EXTENSIONS = new Set(["docx", "xls", "xlsx", "csv", "tsv"]);
const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 72 * 1024 * 1024;
const MAX_ARCHIVE_ENTRY_BYTES = 28 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 2500;
const MAX_ROWS = 400;
const MAX_COLUMNS = 60;
const MAX_SHEETS = 24;
const WORD_HTML_LIMIT = 6 * 1024 * 1024;

function extensionOf(path) {
  const name = String(path || "").split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function isOfficeDocumentFile(file) {
  return MODULE_DOCUMENT_EXTENSIONS.has(extensionOf(typeof file === "string" ? file : file && file.path));
}

function isOfficePreviewableFile(file) {
  return OFFICE_PREVIEW_EXTENSIONS.has(extensionOf(typeof file === "string" ? file : file && file.path));
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error("无法读取该文件的二进制内容。");
}

function checkInputSize(bytes) {
  if (!bytes.length) throw new Error("文件为空，无法生成预览。");
  if (bytes.length > MAX_INPUT_BYTES) throw new Error("文件超过 25 MB，暂不生成预览。");
}

function boundedUnzip(bytes, shouldExtract) {
  checkInputSize(bytes);
  let entryCount = 0;
  let totalSize = 0;
  return unzipSync(bytes, {
    filter(entry) {
      entryCount += 1;
      totalSize += Number(entry.originalSize || 0);
      if (entryCount > MAX_ARCHIVE_ENTRIES) throw new Error("文档包含过多压缩条目，已停止预览。");
      if (Number(entry.originalSize || 0) > MAX_ARCHIVE_ENTRY_BYTES || totalSize > MAX_ARCHIVE_BYTES) {
        throw new Error("文档解压后的内容过大，已停止预览。");
      }
      return shouldExtract ? shouldExtract(String(entry.name || "")) : false;
    }
  });
}

function decodeXml(bytes) {
  return new TextDecoder("utf-8").decode(bytes);
}

function parseXml(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(String(xml || ""))) throw new Error("表格文档包含不支持的 XML 声明。");
  const Parser = typeof DOMParser === "function" ? DOMParser : require("@xmldom/xmldom").DOMParser;
  const errors = [];
  const parser = new Parser({
    errorHandler: {
      warning() {},
      error(message) { errors.push(message); },
      fatalError(message) { errors.push(message); }
    }
  });
  const doc = parser.parseFromString(String(xml || ""), "application/xml");
  if (!doc || !doc.documentElement || errors.length || doc.getElementsByTagName("parsererror").length) {
    throw new Error("表格文档中的 XML 结构无效。");
  }
  return doc;
}

function localName(node) {
  return String(node && (node.localName || node.nodeName) || "").split(":").pop();
}

function descendantsByName(node, name) {
  return Array.from(node && node.getElementsByTagName ? node.getElementsByTagName("*") : []).filter((item) => localName(item) === name);
}

function textRuns(node) {
  return descendantsByName(node, "t").filter((item) => {
    let parent = item.parentNode;
    while (parent && parent !== node) {
      if (localName(parent) === "rPh") return false;
      parent = parent.parentNode;
    }
    return true;
  }).map((item) => item.textContent || "").join("");
}

function normalizeZipPath(base, target) {
  const raw = String(target || "").replace(/\\/g, "/");
  if (!raw || /^[a-z]+:/i.test(raw) || raw.startsWith("//")) throw new Error("工作簿包含不支持的外部工作表路径。");
  const segments = (raw.startsWith("/") ? raw.slice(1) : base + "/" + raw).split("/");
  const stack = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!stack.length) throw new Error("工作簿包含越界的工作表路径。");
      stack.pop();
    } else {
      stack.push(segment);
    }
  }
  return stack.join("/");
}

function columnIndex(reference) {
  const match = String(reference || "").match(/^([A-Z]+)/i);
  if (!match) return -1;
  let value = 0;
  for (const char of match[1].toUpperCase()) value = value * 26 + char.charCodeAt(0) - 64;
  return value - 1;
}

function parseXlsx(input, options = {}) {
  const bytes = toBytes(input);
  const maxRows = Math.max(1, Number(options.maxRows) || MAX_ROWS);
  const maxColumns = Math.max(1, Number(options.maxColumns) || MAX_COLUMNS);
  const files = boundedUnzip(bytes, (name) =>
    name === "xl/workbook.xml" ||
    name === "xl/_rels/workbook.xml.rels" ||
    name === "xl/sharedStrings.xml" ||
    /^xl\/worksheets\/[^/]+\.xml$/i.test(name)
  );
  if (!files["xl/workbook.xml"] || !files["xl/_rels/workbook.xml.rels"]) {
    throw new Error("文件不是可读取的 XLSX 工作簿，或工作簿结构不完整。");
  }
  const workbook = parseXml(decodeXml(files["xl/workbook.xml"]));
  if (options.strict && /^(1|true)$/i.test(descendantsByName(workbook, "workbookPr")[0]?.getAttribute("date1904"))) {
    throw new Error("工作簿采用 1904 日期系统，请先另存为带完整日期的 CSV。");
  }
  const relationships = parseXml(decodeXml(files["xl/_rels/workbook.xml.rels"]));
  const relationshipMap = new Map();
  descendantsByName(relationships, "Relationship").forEach((item) => {
    relationshipMap.set(item.getAttribute("Id"), item.getAttribute("Target"));
  });
  let sharedStrings = [];
  if (files["xl/sharedStrings.xml"]) {
    const sharedDoc = parseXml(decodeXml(files["xl/sharedStrings.xml"]));
    sharedStrings = descendantsByName(sharedDoc, "si").map(textRuns);
  }
  const sheetNodes = descendantsByName(workbook, "sheet");
  if (!sheetNodes.length) throw new Error("工作簿中没有可显示的工作表。");
  const sheets = [];
  const sheetLimit = Math.min(sheetNodes.length, Math.min(MAX_SHEETS, Number(options.maxSheets) || MAX_SHEETS));
  for (let sheetIndex = 0; sheetIndex < sheetLimit; sheetIndex += 1) {
    const sheetNode = sheetNodes[sheetIndex];
    const relationshipId = sheetNode.getAttribute("r:id") || sheetNode.getAttribute("id");
    const target = relationshipMap.get(relationshipId);
    if (!target && options.strict) throw new Error("工作表引用不完整，请检查原文件。");
    if (!target) continue;
    const path = normalizeZipPath("xl", target);
    const content = files[path];
    if (!content && options.strict) throw new Error("缺少工作表内容，请检查原文件。");
    if (!content) continue;
    const sheetDoc = parseXml(decodeXml(content));
    const rowMap = new Map();
    let observedRows = 0;
    let observedColumns = 0;
    let truncated = false;
    const rowNodes = descendantsByName(sheetDoc, "row");
    for (let rowOrder = 0; rowOrder < rowNodes.length; rowOrder += 1) {
      const rowNode = rowNodes[rowOrder];
      const rowNumber = Number(rowNode.getAttribute("r")) || rowOrder + 1;
      if (options.strict && (!Number.isSafeInteger(rowNumber) || rowNumber < 1 || rowMap.has(rowNumber))) {
        throw new Error("工作表包含无效或重复的行号。");
      }
      observedRows = Math.max(observedRows, rowNumber);
      if (rowNumber > maxRows) {
        truncated = true;
        continue;
      }
      const row = new Array(maxColumns).fill("");
      descendantsByName(rowNode, "c").forEach((cell) => {
        const col = columnIndex(cell.getAttribute("r"));
        if (col < 0 || col >= maxColumns) {
          if (col >= maxColumns || options.strict) truncated = true;
          return;
        }
        observedColumns = Math.max(observedColumns, col + 1);
        const type = cell.getAttribute("t");
        const valueNode = descendantsByName(cell, "v")[0];
        let value = valueNode ? valueNode.textContent || "" : "";
        if (options.strict && (!type || type === "n") && /^\d{16,}$/.test(value)) {
          throw new Error("表格含超长数值，作品编号可能已丢失精度。请用文本格式的编号或作品链接。");
        }
        if (type === "s") value = sharedStrings[Number(value)] || "";
        else if (type === "inlineStr") value = textRuns(cell);
        else if (type === "b") value = value === "1" ? "TRUE" : "FALSE";
        row[col] = value;
      });
      rowMap.set(rowNumber - 1, row);
    }
    const rowEntries = Array.from(rowMap.entries()).sort((a, b) => a[0] - b[0]);
    const rows = rowEntries.map((entry) => entry[1].slice(0, Math.max(1, observedColumns)));
    const rowNumbers = rowEntries.map((entry) => entry[0] + 1);
    sheets.push({ name: sheetNode.getAttribute("name") || "工作表 " + (sheetIndex + 1), rows, rowNumbers, truncated, totalRows: observedRows });
  }
  if (!sheets.length) throw new Error("无法读取工作簿中的工作表内容。");
  return { kind: "spreadsheet", sheets, truncatedSheets: sheetNodes.length > sheetLimit };
}

function detectDelimiter(text) {
  const candidates = [",", "\t", ";"];
  const counts = new Map(candidates.map((candidate) => [candidate, 0]));
  let quoted = false;
  let lines = 0;
  for (let index = 0; index < text.length && lines < 12; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && counts.has(char)) counts.set(char, counts.get(char) + 1);
    else if (!quoted && (char === "\n" || char === "\r")) lines += 1;
  }
  return candidates.reduce((best, candidate) => counts.get(candidate) > counts.get(best) ? candidate : best, candidates[0]);
}

function parseCsv(input, options = {}) {
  const source = String(input || "").replace(/^\uFEFF/, "");
  if (!source) return { rows: [], totalRows: 0, truncated: false, delimiter: options.delimiter || "," };
  const delimiter = options.delimiter || detectDelimiter(source);
  const maxRows = Math.max(1, Number(options.maxRows) || MAX_ROWS);
  const maxColumns = Math.max(1, Number(options.maxColumns) || MAX_COLUMNS);
  const rows = [];
  let row = [];
  let field = "";
  let rowIndex = 0;
  let column = 0;
  let quoted = false;
  let truncated = false;
  const saveField = () => {
    if (rowIndex < maxRows && column < maxColumns) row.push(field);
    else if (rowIndex >= maxRows || column >= maxColumns) truncated = true;
    field = "";
    column += 1;
  };
  const saveRow = () => {
    saveField();
    if (rowIndex < maxRows) rows.push(row);
    else truncated = true;
    row = [];
    rowIndex += 1;
    column = 0;
  };
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      saveField();
    } else if (char === "\n" || char === "\r") {
      saveRow();
      if (char === "\r" && source[index + 1] === "\n") index += 1;
    } else {
      field += char;
    }
  }
  if (quoted && options.strict) throw new Error("CSV 含未闭合的引号，请检查原文件。");
  if (field.length || row.length || column || !/[\r\n]$/.test(source)) saveRow();
  return { rows, totalRows: rowIndex, truncated, delimiter };
}

function parseLegacyXls(input, options = {}) {
  const bytes = toBytes(input);
  checkInputSize(bytes);
  const workbook = readXls(bytes);
  const maxRows = Math.max(1, Number(options.maxRows) || MAX_ROWS);
  const maxColumns = Math.max(1, Number(options.maxColumns) || MAX_COLUMNS);
  const sheets = workbook.sheets.slice(0, MAX_SHEETS).map((sheet) => ({
    name: sheet.name || "工作表",
    totalRows: sheet.rows.length,
    truncated: sheet.rows.length > maxRows || sheet.rows.some((row) => row.length > maxColumns),
    rows: sheet.rows.slice(0, maxRows).map((row) => row.slice(0, maxColumns).map((cell) => {
      if (options.strict && typeof cell === "number" && Math.abs(cell) >= 1e15) {
        throw new Error("表格含超长数值，请用文本格式的编号或作品链接。");
      }
      return cellToString(cell);
    }))
  }));
  if (!sheets.length) throw new Error("工作簿中没有可显示的工作表。");
  return { kind: "spreadsheet", sheets, truncatedSheets: workbook.sheets.length > MAX_SHEETS };
}

async function loadOfficeDocument(path, input) {
  const ext = extensionOf(path);
  const bytes = toBytes(input);
  if (!OFFICE_PREVIEW_EXTENSIONS.has(ext)) throw new Error("当前不支持该文件格式的 Helm 预览。");
  if (ext === "csv" || ext === "tsv") {
    checkInputSize(bytes);
    const content = new TextDecoder("utf-8").decode(bytes);
    return { kind: "spreadsheet", sheets: [{ name: "数据", ...parseCsv(content, { delimiter: ext === "tsv" ? "\t" : undefined }) }], truncatedSheets: false };
  }
  if (ext === "xls") return parseLegacyXls(bytes);
  if (ext === "xlsx") return parseXlsx(bytes);
  boundedUnzip(bytes, null);
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const converted = await mammoth.convertToHtml({ arrayBuffer, buffer: bytes }, {
    externalFileAccess: false,
    convertImage: mammoth.images.imgElement((image) => Promise.resolve({ alt: image.altText || "文档图片" }))
  });
  if (String(converted.value || "").length > WORD_HTML_LIMIT) throw new Error("Word 文档内容过长，暂不生成预览。");
  return { kind: "word", html: converted.value || "", warnings: (converted.messages || []).length };
}

const SAFE_WORD_TAGS = new Set([
  "a", "blockquote", "br", "del", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img",
  "li", "ol", "p", "s", "span", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul"
]);
const DROP_WORD_TAGS = new Set(["iframe", "object", "script", "style", "svg", "video", "audio", "form", "input"]);

function safeWordFragment(html, doc) {
  const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
  const output = doc.createDocumentFragment();
  const copyChildren = (source, target) => {
    Array.from(source.childNodes || []).forEach((node) => {
      if (node.nodeType === 3) {
        target.appendChild(doc.createTextNode(node.nodeValue || ""));
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = String(node.tagName || "").toLowerCase();
      if (DROP_WORD_TAGS.has(tag)) return;
      if (!SAFE_WORD_TAGS.has(tag)) {
        copyChildren(node, target);
        return;
      }
      if (tag === "img") {
        const alt = String(node.getAttribute("alt") || "").trim();
        if (alt) {
          const imageLabel = doc.createElement("span");
          imageLabel.className = "helm-office-preview-image-label";
          imageLabel.textContent = "[" + alt + "]";
          target.appendChild(imageLabel);
        }
        return;
      }
      const safe = doc.createElement(tag);
      if (tag === "a") {
        const href = String(node.getAttribute("href") || "").trim();
        if (/^(https?:|mailto:|#)/i.test(href)) {
          safe.setAttribute("href", href);
          if (/^https?:/i.test(href)) {
            safe.setAttribute("target", "_blank");
            safe.setAttribute("rel", "noopener noreferrer");
          }
        }
      }
      if (tag === "td" || tag === "th") {
        for (const key of ["colspan", "rowspan"]) {
          const value = Number(node.getAttribute(key));
          if (Number.isInteger(value) && value >= 1 && value <= 20) safe.setAttribute(key, String(value));
        }
      }
      copyChildren(node, safe);
      target.appendChild(safe);
    });
  };
  copyChildren(parsed.body || parsed.documentElement, output);
  return output;
}

function createSpreadsheetTable(host, sheet, doc) {
  const scroll = doc.createElement("div");
  scroll.className = "helm-office-preview-table-wrap";
  const table = doc.createElement("table");
  table.className = "helm-office-preview-table";
  const tbody = doc.createElement("tbody");
  sheet.rows.forEach((row, rowIndex) => {
    const tr = doc.createElement("tr");
    if (rowIndex === 0) tr.className = "helm-office-preview-first-row";
    const rowNumber = doc.createElement("th");
    rowNumber.scope = "row";
    rowNumber.className = "helm-office-preview-row-number";
    rowNumber.textContent = String(sheet.rowNumbers && sheet.rowNumbers[rowIndex] || rowIndex + 1);
    tr.appendChild(rowNumber);
    row.forEach((value, columnIndex) => {
      const cell = doc.createElement(rowIndex === 0 ? "th" : "td");
      if (rowIndex === 0) cell.scope = "col";
      cell.dataset.column = String(columnIndex + 1);
      cell.textContent = String(value == null ? "" : value);
      tr.appendChild(cell);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  scroll.appendChild(table);
  host.appendChild(scroll);
}

function renderOfficeDocumentContent(host, data, documentRef = globalThis.document) {
  if (!host || !host.isConnected || !documentRef) return;
  host.replaceChildren();
  const content = documentRef.createElement("div");
  content.className = "helm-office-preview-content";
  if (data.kind === "word") {
    const article = documentRef.createElement("article");
    article.className = "helm-office-preview-word markdown-rendered";
    article.appendChild(safeWordFragment(data.html, documentRef));
    if (!article.childNodes.length) article.textContent = "文档中没有可预览的正文。";
    const headings = Array.from(article.querySelectorAll("h1, h2, h3, h4, h5, h6"))
      .filter((heading) => String(heading.textContent || "").trim());
    if (headings.length) {
      content.classList.add("has-outline");
      const outline = documentRef.createElement("details");
      outline.className = "helm-office-preview-outline";
      outline.open = true;
      const summary = documentRef.createElement("summary");
      summary.className = "helm-office-preview-outline-summary";
      summary.textContent = "文档目录";
      summary.setAttribute("aria-label", "折叠或展开文档目录");
      outline.appendChild(summary);
      const list = documentRef.createElement("ol");
      list.className = "helm-office-preview-outline-list";
      headings.forEach((heading) => {
        const level = Number(String(heading.tagName || "h1").slice(1)) || 1;
        heading.setAttribute("tabindex", "-1");
        heading.classList.add("helm-office-preview-heading");
        const item = documentRef.createElement("li");
        item.className = "helm-office-preview-outline-item";
        item.setAttribute("data-level", String(level));
        const button = documentRef.createElement("button");
        button.type = "button";
        button.className = "helm-office-preview-outline-link";
        button.textContent = String(heading.textContent).trim();
        button.setAttribute("aria-label", "跳转到 " + button.textContent);
        button.onclick = () => heading.scrollIntoView({ behavior: "smooth", block: "start" });
        item.appendChild(button);
        list.appendChild(item);
      });
      outline.appendChild(list);
      content.appendChild(outline);
    }
    content.appendChild(article);
    if (data.warnings) {
      const note = documentRef.createElement("p");
      note.className = "helm-office-preview-note";
      note.textContent = "部分复杂排版或嵌入内容未能转换，已尽量保留正文与表格。";
      content.appendChild(note);
    }
  } else {
    const sheets = Array.isArray(data.sheets) ? data.sheets : [];
    if (!sheets.length) {
      content.textContent = "工作簿中没有可显示的单元格。";
      host.appendChild(content);
      return;
    }
    const tabs = documentRef.createElement("div");
    tabs.className = "helm-office-preview-sheets";
    const tableHost = documentRef.createElement("div");
    tableHost.className = "helm-office-preview-active-sheet";
    const renderSheet = (index) => {
      tabs.replaceChildren();
      sheets.forEach((sheet, sheetIndex) => {
        const button = documentRef.createElement("button");
        button.type = "button";
        button.className = "helm-office-preview-sheet-tab" + (sheetIndex === index ? " is-active" : "");
        button.textContent = sheet.name;
        button.setAttribute("aria-pressed", String(sheetIndex === index));
        button.onclick = () => renderSheet(sheetIndex);
        tabs.appendChild(button);
      });
      tableHost.replaceChildren();
      const sheet = sheets[index];
      createSpreadsheetTable(tableHost, sheet, documentRef);
      if (sheet.truncated || data.truncatedSheets) {
        const note = documentRef.createElement("p");
        note.className = "helm-office-preview-note";
        note.textContent = "预览已限制为每张工作表最多 " + MAX_ROWS + " 行、" + MAX_COLUMNS + " 列。文件本身没有被修改。";
        tableHost.appendChild(note);
      }
    };
    content.appendChild(tabs);
    content.appendChild(tableHost);
    renderSheet(0);
  }
  host.appendChild(content);
}

function mountOfficeDocumentPreview(host, app, file, options = {}) {
  if (!host || !app || !file) return null;
  const documentRef = options.documentRef || host.ownerDocument || globalThis.document;
  if (!documentRef) return null;
  host.replaceChildren();
  host.hidden = false;

  const panel = documentRef.createElement("section");
  panel.className = "helm-office-preview-panel";
  const toolbar = documentRef.createElement("div");
  toolbar.className = "helm-office-preview-toolbar";
  const title = documentRef.createElement("div");
  title.className = "helm-office-preview-title";
  title.textContent = file.basename || file.name || file.path || "文档预览";
  toolbar.appendChild(title);
  const label = documentRef.createElement("span");
  label.className = "helm-office-preview-filetype";
  label.textContent = extensionOf(file.path).toUpperCase();
  label.setAttribute("aria-label", "文件格式");
  toolbar.appendChild(label);
  const spacer = documentRef.createElement("div");
  spacer.className = "helm-office-preview-toolbar-spacer";
  toolbar.appendChild(spacer);
  const nativeButton = documentRef.createElement("button");
  nativeButton.type = "button";
  nativeButton.textContent = "在 Obsidian 中打开";
  nativeButton.onclick = () => {
    if (options.onOpenNative) options.onOpenNative();
  };
  toolbar.appendChild(nativeButton);
  const closeButton = documentRef.createElement("button");
  closeButton.type = "button";
  closeButton.className = "helm-office-preview-close";
  closeButton.textContent = "关闭";
  closeButton.setAttribute("aria-label", "关闭文档预览");
  closeButton.onclick = () => {
    if (options.onClose) options.onClose();
  };
  toolbar.appendChild(closeButton);
  panel.appendChild(toolbar);

  const statusEl = documentRef.createElement("div");
  statusEl.className = "helm-office-preview-status";
  statusEl.textContent = "正在读取文档…";
  panel.appendChild(statusEl);
  const bodyEl = documentRef.createElement("div");
  bodyEl.className = "helm-office-preview-body";
  panel.appendChild(bodyEl);
  host.appendChild(panel);

  const isCurrent = () => host.isConnected && (!options.isActive || options.isActive());
  const loadPromise = (async () => {
    try {
      const source = toBytes(await app.vault.readBinary(file));
      if (!isCurrent()) return;
      const bytes = new Uint8Array(source);
      let data;
      try {
        data = await loadOfficeDocument(file.path, bytes);
      } finally {
        bytes.fill(0);
      }
      if (!isCurrent()) return;
      renderOfficeDocumentContent(bodyEl, data, documentRef);
      statusEl.textContent = data.kind === "word"
        ? "Word 文档 · 文件未修改"
        : "表格文档 · " + data.sheets.length + " 张工作表 · 文件未修改";
    } catch (error) {
      if (!isCurrent()) return;
      bodyEl.replaceChildren();
      const message = documentRef.createElement("div");
      message.className = "helm-office-preview-error";
      message.textContent = error && error.message ? error.message : String(error);
      bodyEl.appendChild(message);
      statusEl.textContent = "无法预览";
    }
  })();
  return { panel, statusEl, bodyEl, loadPromise };
}

module.exports = {
  MODULE_DOCUMENT_EXTENSIONS,
  OFFICE_PREVIEW_EXTENSIONS,
  isOfficeDocumentFile,
  isOfficePreviewableFile,
  loadOfficeDocument,
  mountOfficeDocumentPreview,
  parseCsv,
  parseLegacyXls,
  parseXlsx,
  renderOfficeDocumentContent
};
