function appendInline(parent, source) {
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]+\))/g;
  let offset = 0;
  for (const match of String(source || "").matchAll(pattern)) {
    if (match.index > offset) parent.appendText(source.slice(offset, match.index));
    const token = match[0];
    if (token[0] === "`") {
      parent.createEl("code", { text: token.slice(1, -1) });
    } else if (token.startsWith("**") || token.startsWith("__")) {
      parent.createEl("strong", { text: token.slice(2, -2) });
    } else if (token.startsWith("~~")) {
      parent.createEl("del", { text: token.slice(2, -2) });
    } else if (token.startsWith("*") || token.startsWith("_")) {
      parent.createEl("em", { text: token.slice(1, -1) });
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      let url = null;
      try {
        const parsed = new URL(link[2]);
        if (["https:", "http:", "mailto:"].includes(parsed.protocol)) url = parsed.href;
      } catch (error) {
        /* ignore */
      }
      if (!url) parent.appendText(link[1]);
      else {
        const anchor = parent.createEl("a", { text: link[1], attr: { href: url, target: "_blank", rel: "noopener noreferrer" } });
      }
    }
    offset = match.index + token.length;
  }
  if (offset < source.length) parent.appendText(source.slice(offset));
}

function renderMarkdownPreview(container, markdown) {
  container.empty();
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = /^\s*```([^`]*)$/.exec(line);
    if (fence) {
      const content = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) content.push(lines[index++]);
      if (index < lines.length) index += 1;
      const pre = container.createEl("pre");
      pre.createEl("code", { text: content.join("\n") });
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const element = container.createEl("h" + heading[1].length);
      appendInline(element, heading[2]);
      index += 1;
      continue;
    }
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      container.createEl("hr");
      index += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quote = container.createEl("blockquote");
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        const paragraph = quote.createEl("p");
        appendInline(paragraph, lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      continue;
    }
    const listMatch = /^\s*(?:([-+*])\s+|\d+[.)]\s+)(.*)$/.exec(line);
    if (listMatch) {
      const ordered = /^\s*\d/.test(line);
      const list = container.createEl(ordered ? "ol" : "ul");
      while (index < lines.length) {
        const item = /^\s*(?:([-+*])\s+|\d+[.)]\s+)(.*)$/.exec(lines[index]);
        if (!item || /^\s*\d/.test(lines[index]) !== ordered) break;
        const li = list.createEl("li");
        const task = /^\[([ xX])\]\s+(.*)$/.exec(item[2]);
        if (task) {
          li.createSpan({ cls: "helm-markdown-task-mark", text: task[1].toLowerCase() === "x" ? "☑ " : "☐ " });
          appendInline(li, task[2]);
        } else appendInline(li, item[2]);
        index += 1;
      }
      continue;
    }
    if (index + 1 < lines.length && line.includes("|") && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) {
      const cells = (value) => value.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      const headings = cells(line);
      index += 2;
      const table = container.createEl("table");
      const thead = table.createEl("thead").createEl("tr");
      headings.forEach((value) => appendInline(thead.createEl("th"), value));
      const tbody = table.createEl("tbody");
      while (index < lines.length && lines[index].includes("|")) {
        const values = cells(lines[index++]);
        const row = tbody.createEl("tr");
        headings.forEach((_, column) => appendInline(row.createEl("td"), values[column] || ""));
      }
      continue;
    }
    const paragraphLines = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() &&
      !/^(?:#{1,6}\s|\s*```|\s*>\s?|\s*(?:[-+*]|\d+[.)])\s+|\s*(?:---+|___+|\*\*\*+)\s*$)/.test(lines[index])) {
      paragraphLines.push(lines[index++]);
    }
    const paragraph = container.createEl("p");
    paragraphLines.forEach((value, lineIndex) => {
      if (lineIndex) paragraph.createEl("br");
      appendInline(paragraph, value);
    });
  }
}

module.exports = { renderMarkdownPreview };
