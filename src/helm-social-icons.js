// Locally drawn marks for platform identification. Shape references:
// Simple Icons (xiaohongshu.svg, bilibili.svg) https://github.com/simple-icons/simple-icons
// Douyin offset colors https://colorarchive.org/brands/
// Draw the wordmark with paths so small badges do not depend on CJK fonts.
const SVG = "http://www.w3.org/2000/svg";
const REDNOTE = [
  // 小
  "M.4 9.91H2l-.24 2.96c-.07.89-.37 1.98-.93 2.68L0 13.73c.1-.19.14-.39.16-.67Z",
  "M3.06 7.72h1.59v7.04c0 1.02-.56 1.53-1.5 1.53h-.58l-.61-1.35h.81q.29 0 .29-.29Z",
  "M5.71 9.91h1.6l.23 3.15q.02.4.16.67l-.83 1.82c-.56-.7-.86-1.79-.93-2.68Z",
  // 红
  "M9.65 7.72h1.62l-.9 2a.14.14 0 0 0 .13.2h1.26l-1.2 2.66a.13.13 0 0 0 .12.18h.89l-.61 1.33H9.3c-.57 0-.85-.29-.67-.8l.82-1.82h-.58c-.6 0-.81-.4-.61-.88Z",
  "M8.43 14.55q.35.14.82.14h1.69l-.74 1.6H8.48q-.48 0-.8-.15Z",
  "M12.11 8.32h3.66v1.6h-1.01v4.77h1.64v1.6h-5.36l.74-1.6h1.38V9.92h-1.05Z",
  // 书
  "M17.9 7.72h1.6v.6h.8c1.12 0 1.79.75 1.79 1.89v1.1h.24c1 0 1.67.65 1.67 1.65v1.96c0 .86-.65 1.37-1.51 1.37h-1.07l-.6-1.36h1.24q.36 0 .36-.36v-1.18q0-.49-.53-.49H19.5v3.39h-1.6V12.9h-1.6v-1.59h1.6V9.92h-1.07v-1.6h1.07Z",
  "M19.5 9.92v1.39h1.08v-1.15q0-.24-.26-.24Z",
  "M22.4 9.9v-.8a.8.8 0 1 1 .8.8Z"
].join("");

// Cyan and pink notes have the same silhouette. The white path is their
// intersection, avoiding blend modes and document-wide clip-path IDs.
const NOTE = "M16 3.5h4.1a5.7 5.7 0 0 0 5.7 5.7v4.1a9.8 9.8 0 0 1-5.7-1.83V20a7.55 7.55 0 1 1-6.54-7.48v4.18A3.45 3.45 0 1 0 16 20Z";
const OVERLAP = "M17.16 4.53h3.03a5.7 5.7 0 0 0 2.44 3.71a5.7 5.7 0 0 0 3.17 1.87v3.19a9.8 9.8 0 0 1-5.7-1.83V20a7.55 7.55 0 0 1-11.96 6.13a7.55 7.55 0 0 1 5.42-12.65v3.22a3.45 3.45 0 0 0-2.66 6.33a3.45 3.45 0 0 0 6.26-2Z";

function shape(parent, tag, attrs) {
  const node = parent.ownerDocument.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  parent.appendChild(node);
  return node;
}

function platformIcon(parent, platform) {
  const icon = shape(parent, "svg", {
    class: "hs-platform-icon", viewBox: "0 0 32 32", width: "1em", height: "1em",
    "aria-hidden": "true", focusable: "false", stroke: "none"
  });
  const background = (fill) => shape(icon, "rect", { width: 32, height: 32, rx: 7.2, fill });
  const white = "#FFFFFF";
  if (platform === "小红书") {
    background("#FF2442");
    shape(icon, "path", { d: REDNOTE, transform: "translate(2 2) scale(1.16667)", fill: white, "fill-rule": "evenodd" });
  } else if (platform === "抖音") {
    background("#090909");
    shape(icon, "path", { d: NOTE, fill: "#25F4EE" });
    shape(icon, "path", { d: NOTE, transform: "translate(1.16 1.03)", fill: "#FE2C55" });
    shape(icon, "path", { d: OVERLAP, fill: white });
  } else if (platform === "B站" || platform === "B 站" || platform === "哔哩哔哩" || platform === "bilibili") {
    background("#FB7299");
    shape(icon, "path", { d: "M10 6.1l3.35 3.25m5.3 0L22 6.1", stroke: white, "stroke-width": 2.65, "stroke-linecap": "round" });
    shape(icon, "rect", { x: 5.25, y: 9.45, width: 21.5, height: 15.6, rx: 4.1, fill: "none", stroke: white, "stroke-width": 2.65 });
    for (const x of [10.65, 18.65]) shape(icon, "rect", { x, y: 14.78, width: 2.7, height: 3.96, rx: 1.35, fill: white });
  } else {
    background("#536F79");
    shape(icon, "path", {
      d: "M6 16a10 10 0 1 1 20 0a10 10 0 1 1-20 0M6 16h20M16 6c-6 4.5-6 15.5 0 20c6-4.5 6-15.5 0-20Z",
      stroke: white, "stroke-width": 1.9, fill: "none"
    });
  }
  return icon;
}

module.exports = { platformIcon };
