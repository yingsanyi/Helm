// The two bundles of threads meet on the paper. Each travelling mark reuses
// the exact curve of its thread, even when a card is stretched or resized.
function ribbon(name, anchors, curve) {
  const strands = Array.from({ length: 8 }, (_, i) =>
    '<path d="' + curve(i) + '" stroke-width="' + (i ? ".62" : "1.1") +
    '" opacity="' + (i ? ".46" : ".93") + '"/>'
  );
  const track = ' pathLength="100" d="' + curve(0) + '"';
  return '<g class="' + name + '" stroke="currentColor">' + strands.join("") +
    '<path class="trendNodes" d="' + anchors + '"/>' +
    '<path class="trendTail"' + track + '/><path class="trendGlow"' + track + '/>' +
    '<path class="trendPulse"' + track + '/></g>';
}

const signal = '<span class="trendSignal" aria-hidden="true">' +
  '<svg viewBox="0 0 300 44" preserveAspectRatio="none" fill="none" stroke-linecap="round">' +
  '<path d="M0 22H300" stroke="currentColor" opacity=".38" stroke-dasharray=".3 4"/>' +
  ribbon("trendJade", "M79 6h.01M251 12h.01", (i) =>
    `M0 25C34 25 42 ${6 + i * 3} 79 ${6 + i * 3}S137 ${36 - i * 2} 171 ${36 - i * 2}S219 ${12 + i} 251 ${12 + i}S278 22 300 22`) +
  ribbon("trendAmber", "M98 34h.01M196 7h.01", (i) =>
    `M0 19C42 19 54 ${34 - i} 98 ${34 - i}S160 ${7 + 3 * i} 196 ${7 + 3 * i}S253 27 300 21`) +
  "</svg></span>";

// Only use the existing Chinese summaries. Old reports with no digest keep
// their lead, and incomplete reports can still show locally derived insights.
function trendHeadlines(snapshot, title) {
  const lines = [title];
  if (!snapshot?.preview?.length || !snapshot.overview?.lead) return lines;
  for (const [rows, field] of [[snapshot.digest?.items, "headline"], [snapshot.overview.insights, "text"]]) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const text = row?.[field];
      if (typeof text !== "string" || !/\p{Script=Han}/u.test(text) || lines.includes(text.trim())) continue;
      lines.push(text.trim());
      if (lines.length === 3) return lines;
    }
  }
  return lines;
}

function trendLabel(key, text, ready) {
  return (ready ? "打开完整日报 · " : "") + (key === "github" ? "GitHub Trending" : "AI Trending") + " · " + text;
}

// Count visible seconds on the existing desk clock. A replaced report starts
// its own reading period. Only a single source moves at any given time.
function advanceTrends(stories) {
  const tick = stories.trendSeconds = (stories.trendSeconds || 0) + 1;
  if (tick < 7 || (tick - 7) % 5) return;
  const source = stories.querySelector(tick % 10 === 7 ? ".github" : ".ai");
  const current = source.querySelector(".is-current");
  const next = current.nextElementSibling || current.parentElement.firstElementChild;
  if (next === current) return;
  source.querySelector(".is-leaving")?.classList.remove("is-leaving");
  current.className = "trendHeadline is-leaving";
  next.className = "trendHeadline is-current is-entering";
  source.title = trendLabel(source.dataset.id, next.textContent, true);
  source.setAttribute("aria-label", source.title);
}

module.exports = { signal, trendHeadlines, trendLabel, advanceTrends };
