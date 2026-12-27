const { buildCalendarMonth } = require("./helm-journal-data.js");

const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const monthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;

function monthView(d) {
  const current = String(d.day || "").slice(0, 7);
  const key = monthPattern.test(d.calendarMonth) ? String(d.calendarMonth) : current;
  if (!monthPattern.test(key)) return null;
  const [year, month] = key.split("-").map(Number);
  // Reuse only the date arithmetic. The desk never looks at journal entries.
  const { cells } = buildCalendarMonth(year, month, null, d.day);
  while (!cells[cells.length - 7].isCurrentMonth) cells.length -= 7;
  let total = 0;
  let publications = 0;
  const dates = cells.map((cell, i) => {
    const count = d.calendarDays?.get(cell.dateKey);
    const plans = Number.isSafeInteger(count) && count > 0 ? count : 0;
    const pending = d.plugin?.social?.plans?.(cell.dateKey);
    const posts = Array.isArray(pending) ? pending.length : 0;
    if (cell.isCurrentMonth) {
      total += plans;
      publications += posts;
    }
    const label = cell.dateKey + " 周" + weekdays[i % 7] +
      (cell.isToday ? "，今天" : "") + (plans ? "，" + plans + " 项排期" : posts ? "" : "，查看排期") +
      (posts ? "，" + posts + " 条待发" : "");
    const cls = "calDay" + (cell.isCurrentMonth ? "" : " outside") + (plans || posts ? " hasPlan" : "");
    return `<button type="button" class="${cls}" data-action="calDay" data-id="${cell.dateKey}"` +
      ` title="${label}" aria-label="${label}"${cell.isToday ? ' aria-current="date"' : ""}><span>${cell.day}</span></button>`;
  });
  const heading = `${year}年${month}月`;
  const week = weekdays.map((name) => `<span class="calWeekday" aria-hidden="true">${name}</span>`);
  return {
    heading, total, publications,
    body: `<div class="monthGrid" role="group" aria-label="${heading}排期" style="--weeks:${cells.length / 7}">` +
      week.join("") + dates.join("") + "</div>"
  };
}

function arrow(next) {
  const label = next ? "下个月" : "上个月";
  return `<button type="button" class="calArrow" data-action="${next ? "calNext" : "calPrev"}" title="${label}" aria-label="${label}">` +
    '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    `<path d="${next ? "M6 3.5 10.5 8 6 12.5" : "M10 3.5 5.5 8 10 12.5"}"/></svg></button>`;
}

function calendarCard(d) {
  const month = monthView(d);
  if (!month) return ["", "", ""];
  const status = '<div class="calHead">' + arrow(false) +
    `<span aria-live="polite">${month.heading}</span>` + arrow(true) + "</div>";
  const foot = `<span class="calCount">本月 ${month.total} 项排期` +
    (month.publications ? " · " + month.publications + " 条待发" : "") + "</span>" +
    '<button type="button" class="textGreen" data-action="calToday">回到今天</button>';
  return [status, month.body, foot];
}

function calendarPreview(d) {
  const month = monthView(d);
  if (!month) return "";
  return `<div class="calHead"><span aria-live="polite">${month.heading}</span>` + arrow(false) +
    '<button type="button" class="calNow" data-action="calToday" title="回到今天" aria-label="回到今天">今</button>' +
    arrow(true) + "</div>" + month.body;
}

module.exports = { calendarCard, calendarPreview };
