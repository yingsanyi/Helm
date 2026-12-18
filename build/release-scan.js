const net = require("net");

function findDisallowedIpv4(text) {
  const source = String(text || "");
  const matches = source.matchAll(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g);
  for (const match of matches) {
    const prefix = source.slice(Math.max(0, match.index - 16), match.index);
    if (/§\s*$/.test(prefix)) continue;
    if (net.isIP(match[0]) === 4 && match[0] !== "127.0.0.1") return match[0];
  }
  return null;
}

module.exports = { findDisallowedIpv4 };
