function normalizePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function stripEncryptedBlocks(markdown) {
  const source = String(markdown == null ? "" : markdown);
  const lines = source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g).filter(Boolean);
  const output = [];
  let fence = null;
  for (const line of lines) {
    const content = line.replace(/[\r\n]+$/, "");
    if (!fence) {
      const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(content);
      if (opening) {
        const info = opening[2].trim().split(/[ \t]+/, 1)[0].toLowerCase();
        const isPrivate = info === "helm-encrypted";
        if (isPrivate) {
          const eol = /(\r\n|\r|\n)$/.exec(line);
          output.push("[加密内容已从 AI 上下文中排除]" + (eol ? eol[1] : ""));
        } else {
          output.push(line);
        }
        fence = { char: opening[1][0], length: opening[1].length, private: isPrivate };
      } else {
        output.push(line);
      }
      continue;
    }
    const closing = /^ {0,3}(`+|~+)[ \t]*$/.exec(content);
    if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) {
      if (!fence.private) output.push(line);
      fence = null;
    } else if (!fence.private) {
      output.push(line);
    }
  }
  return output.join("");
}

function stripFrontmatter(markdown) {
  const source = String(markdown == null ? "" : markdown);
  const start = /^\uFEFF?---[ \t]*(?:\r\n|\r|\n)/.exec(source);
  if (!start) return source;
  const rest = source.slice(start[0].length);
  const closing = /(?:^|\r\n|\r|\n)---[ \t]*(?:(?:\r\n|\r|\n)|$)/.exec(rest);
  return closing ? rest.slice(closing.index + closing[0].length) : source;
}

function isAiExcludedPath(filePath, frontmatter, excludedFolders = []) {
  const path = normalizePath(filePath);
  if (!path) return false;
  if (path.toLowerCase().endsWith(".helm-enc") || path.toLowerCase().endsWith(".helm-file-enc") || path.toLowerCase().endsWith(".helm-workspace")) return true;
  if (frontmatter && (frontmatter.helm_private === true || frontmatter.helm_ai === false)) return true;
  return excludedFolders.some((folder) => {
    const root = normalizePath(folder);
    return root && (path.toLowerCase() === root.toLowerCase() || path.toLowerCase().startsWith(root.toLowerCase() + "/"));
  });
}

function isAiExcludedSource(filePath, frontmatter, excludedFolders = [], metadataReady = true) {
  return !metadataReady || isAiExcludedPath(filePath, frontmatter, excludedFolders);
}

module.exports = { isAiExcludedPath, isAiExcludedSource, normalizePath, stripEncryptedBlocks, stripFrontmatter };
