const ENCRYPTED_BLOCK_LANGUAGE = "helm-encrypted";

function scanEncryptedBlocks(markdown) {
  const source = String(markdown == null ? "" : markdown);
  const lines = [];
  let offset = 0;
  for (const raw of source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) || []) {
    if (!raw) continue;
    lines.push({ start: offset, end: offset + raw.length, text: raw.replace(/[\r\n]+$/, "") });
    offset += raw.length;
  }
  const blocks = [];
  let activeFence = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (activeFence) {
      const closing = /^ {0,3}(`+|~+)[ \t]*$/.exec(line.text);
      if (closing && closing[1][0] === activeFence.char && closing[1].length >= activeFence.length) {
        if (activeFence.private) {
          const envelope = source.slice(activeFence.contentStart, line.start).trim();
          blocks.push({
            start: activeFence.start,
            end: line.start + line.text.length,
            contentStart: activeFence.contentStart,
            contentEnd: line.start,
            envelope,
            closed: true,
            valid: /^HELM-ENCRYPTED\/1\r?\n/.test(envelope)
          });
        }
        activeFence = null;
      }
      continue;
    }

    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.text);
    if (!opening) continue;
    const info = opening[2].trim().split(/[ \t]+/, 1)[0].toLowerCase();
    activeFence = {
      char: opening[1][0],
      length: opening[1].length,
      private: info === ENCRYPTED_BLOCK_LANGUAGE,
      start: line.start,
      contentStart: line.end
    };
  }
  if (activeFence && activeFence.private) {
    const envelope = source.slice(activeFence.contentStart).trim();
    blocks.push({
      start: activeFence.start,
      end: source.length,
      contentStart: activeFence.contentStart,
      contentEnd: source.length,
      envelope,
      closed: false,
      valid: false
    });
  }
  return blocks;
}

function wrapEncryptedBlock(envelope, eol = "\n") {
  return `\`\`\`${ENCRYPTED_BLOCK_LANGUAGE}${eol}${String(envelope || "").trim()}${eol}\`\`\``;
}

function offsetAtPosition(source, position) {
  if (!position || !Number.isInteger(position.line) || !Number.isInteger(position.ch) || position.line < 0 || position.ch < 0) return null;
  let lineStart = 0;
  const breaks = /\r\n|\r|\n/g;
  for (let line = 0; line < position.line; line += 1) {
    breaks.lastIndex = lineStart;
    const match = breaks.exec(source);
    if (!match) return null;
    lineStart = breaks.lastIndex;
  }
  breaks.lastIndex = lineStart;
  const nextBreak = breaks.exec(source);
  const lineEnd = nextBreak ? nextBreak.index : source.length;
  if (position.ch > lineEnd - lineStart) return null;
  return lineStart + position.ch;
}

function wrapEncryptedSelection(sourceDocument, from, to, envelope) {
  const source = String(sourceDocument == null ? "" : sourceDocument);
  const start = offsetAtPosition(source, from);
  const end = offsetAtPosition(source, to);
  if (start === null || end === null || end < start) return null;
  const before = source.slice(0, start);
  const after = source.slice(end);
  const eol = source.includes("\r\n") ? "\r\n" : source.includes("\r") && !source.includes("\n") ? "\r" : "\n";
  const lineStart = Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r")) + 1;
  const linePrefix = before.slice(lineStart);
  const prefixSeparator = linePrefix && (linePrefix.trim() || linePrefix.length > 3) ? eol : "";
  const suffixSeparator = after && !/^[\r\n]/.test(after) ? eol : "";
  return prefixSeparator + wrapEncryptedBlock(envelope, eol) + suffixSeparator;
}

function replaceEditorSelection(editor, from, to, expected, replacement, expectedDocument) {
  if (!editor || typeof editor.getRange !== "function" || typeof editor.replaceRange !== "function") return false;
  if (typeof replacement !== "string") return false;
  if (expectedDocument !== undefined && (typeof editor.getValue !== "function" || editor.getValue() !== expectedDocument)) return false;
  if (editor.getRange(from, to) !== expected) return false;
  editor.replaceRange(replacement, from, to);
  return true;
}

function findEncryptedBlockAtOffset(markdown, offset) {
  return scanEncryptedBlocks(markdown).find((block) => offset >= block.start && offset < block.end) || null;
}

function replaceEncryptedBlock(markdown, currentEnvelope, nextEnvelope) {
  const source = String(markdown == null ? "" : markdown);
  const matches = scanEncryptedBlocks(source).filter((block) => block.closed && block.envelope === String(currentEnvelope || "").trim());
  if (matches.length !== 1) return null;
  const block = matches[0];
  const originalBody = source.slice(block.contentStart, block.contentEnd);
  const separator = /(\r\n|\r|\n)$/.exec(originalBody);
  return source.slice(0, block.contentStart) + String(nextEnvelope || "").trim() + (separator ? separator[1] : "") + source.slice(block.contentEnd);
}

module.exports = { ENCRYPTED_BLOCK_LANGUAGE, findEncryptedBlockAtOffset, replaceEditorSelection, replaceEncryptedBlock, scanEncryptedBlocks, wrapEncryptedBlock, wrapEncryptedSelection };
