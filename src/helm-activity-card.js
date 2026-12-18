// The desk supplies the same privacy-filtered snapshot as its timeline.
// Only the time axis and counts reach the card. Folder names stay in detail.
const number = new Intl.NumberFormat("zh-CN");
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[c]);
const round = (n) => Math.round(n * 100) / 100;

function rangeControl(today) {
  return '<div class="traceRange" role="group" aria-label="统计时段">' +
    '<button type="button" data-action="inkRange" data-id="week" aria-pressed="' + !today + '">近7天</button>' +
    '<button type="button" data-action="inkRange" data-id="today" aria-pressed="' + today + '">今日</button></div>';
}

// Monotone cubic interpolation. Flatten local extrema and use the harmonic
// mean elsewhere so the curve never suggests a spike between observations.
function tracePath(points) {
  const slopes = points.slice(1).map((p, i) => p.y - points[i].y);
  const tangent = (i) => {
    const left = slopes[i - 1] ?? slopes[i];
    const right = slopes[i] ?? left;
    return left * right > 0 ? 2 * left * right / (left + right) : 0;
  };
  let path = "M0 " + points[0].y;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = (b.x - a.x) / 3;
    path += " C" + round(a.x + dx) + " " + round(a.y + tangent(i - 1) / 3) +
      " " + round(b.x - dx) + " " + round(b.y - tangent(i) / 3) + " " + b.x + " " + b.y;
  }
  return path;
}

function plot(points, peak) {
  const elapsed = points.filter((p) => !p.col.future);
  const curve = elapsed.length > 1 ? tracePath(elapsed) : "";
  const area = peak && curve ? '<defs><linearGradient id="shelfWash" x1="0" x2="0" y1="0" y2="1">' +
    '<stop stop-color="currentColor" stop-opacity=".27"/><stop offset="1" stop-color="currentColor" stop-opacity=".025"/>' +
    '</linearGradient></defs><path fill="url(#shelfWash)" d="' + curve + ' V100 H0 Z"/>' : "";
  const line = curve ? '<path class="traceLine" d="' + curve +
    '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>' : "";
  // Keep markers and labels in HTML so the SVG can scale without stretching
  // the dots. Each button covers its entire column, including the date.
  const ticks = points.map(({ col, count, y }) => {
    const tick = '<span class="traceTick">' + escape(col.short) + "</span>";
    if (col.future) return '<span class="traceFuture" aria-hidden="true">' + tick + "</span>";
    const hint = escape(col.label + " · " + number.format(count) + " 篇活跃笔记");
    const id = escape(JSON.stringify([null, col.key]));
    const cls = "tracePoint" + (count && count === peak ? " tracePeak" : "") + (col.current ? " traceNow" : "");
    return '<button type="button" class="' + cls + '" data-action="inkDetail" data-id="' + id +
      '" aria-label="' + hint + '" title="' + hint + '" style="--point-y:' + y + '%">' +
      '<span class="traceDot"></span><span class="traceValue' + (y < 42 ? " below" : "") + '">' +
      number.format(count) + "</span>" + tick + "</button>";
  });
  return '<div class="tracePlot" style="--samples:' + points.length + '">' +
    '<svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
    '<path class="traceGrid" d="M0 0H300M0 50H300M0 100H300" fill="none" stroke="currentColor" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>' +
    area + line + "</svg>" + ticks.join("") + "</div>";
}

function activityCard(d, size) {
  const data = d.activity;
  const today = data?.range === "today";
  const status = rangeControl(today);
  const detail = '<button type="button" class="textGreen" data-action="inkDetail" data-id="">查看明细 ↗</button>';
  if (!data?.axis?.length) return [status, '<div class="emptyMsg">正在读取活动记录…</div>', detail];

  const counts = data.axis.map((col, i) => {
    if (col.future) return 0;
    // Every visible file belongs to exactly one top-level folder in activityMap.
    return data.rows.reduce((sum, row) => sum + row.cells[i].size, 0);
  });
  const peak = Math.max(...counts);
  const active = counts.filter(Boolean).length;
  const ceiling = Math.max(4, Math.ceil(peak * 1.15));
  const points = data.axis.map((col, i) => ({
    col, count: counts[i],
    x: round(i * 300 / Math.max(1, counts.length - 1)),
    y: round(100 - counts[i] * 100 / ceiling)
  }));
  const total = data.notes.size;
  const summary = '<div class="traceSummary"><span class="traceTotal"><b>' + number.format(total) +
    '</b>篇活跃笔记</span>' + (peak ? '<span class="traceHigh">峰值 ' + number.format(peak) + " 篇</span>" : "") + "</div>";
  const empty = !peak ? '<span class="traceEmpty">' + (today ? "今天还没有活动" : "近 7 天暂无活动") + "</span>" : "";
  const cls = "shelfTrace" + (size === "S" ? " is-compact" : "") + (!peak ? " is-empty" : "") +
    (total >= 1000 ? " large-total" : "");
  const body = '<div class="' + cls + '">' + summary + plot(points, peak) + empty + "</div>";
  const foot = '<span class="traceActivity">活跃 ' + active + (today ? " 个时段" : " 天") + "</span>" + detail;
  return [status, body, foot];
}

module.exports = { activityCard };
