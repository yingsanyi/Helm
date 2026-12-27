const test = require("node:test");
const assert = require("node:assert/strict");
const { calendarCard, calendarPreview } = require("../src/helm-calendar-card.js");

function dates(markup) {
  return [...markup.matchAll(/data-action="calDay" data-id="([^"]+)"/g)].map((match) => match[1]);
}

test("calendar covers complete Monday–Sunday weeks, without redundant trailing weeks", () => {
  for (const [month, count, first, last] of [
    ["2021-02", 28, "2021-02-01", "2021-02-28"],
    ["2024-02", 35, "2024-01-29", "2024-03-03"],
    ["2026-12", 35, "2026-11-30", "2027-01-03"],
    ["2023-01", 42, "2022-12-26", "2023-02-05"],
    ["2025-03", 42, "2025-02-24", "2025-04-06"]
  ]) {
    const [status, body] = calendarCard({ day: "2026-12-19", calendarMonth: month }, "M");
    const keys = dates(body);
    assert.equal(keys.length, count);
    assert.equal(new Set(keys).size, count);
    assert.equal(keys[0], first);
    assert.equal(keys.at(-1), last);
    assert.deepEqual([...body.matchAll(/class="calWeekday"[^>]*>(.)/g)].map((match) => match[1]),
      ["一", "二", "三", "四", "五", "六", "日"]);
    assert.match(status, /data-action="calPrev"/);
    assert.match(status, /data-action="calNext"/);
    assert(body.includes("--weeks:" + count / 7));
    assert.equal(keys.includes("2024-02-29"), month === "2024-02");
  }
});

test("today is selected once, dots include visible neighbours, monthly total excludes them", () => {
  const d = {
    day: "2026-12-19", calendarMonth: "2026-12",
    calendarDays: new Map([
      ["2026-11-30", 4], ["2026-12-01", 2], ["2026-12-19", 1], ["2026-12-20", 0],
      ["2026-12-21", -1], ["2026-12-23", { title: "private" }], ["2027-01-03", 5]
    ])
  };
  const preview = calendarPreview(d);
  for (const size of ["S", "M", "L"]) {
    const [status, body, foot] = calendarCard(d, size);
    assert.match(status, /2026年12月/);
    assert(preview.includes(body));
    assert.equal((body.match(/aria-current="date"/g) || []).length, 1);
    assert.match(body, /data-id="2026-12-19"[^>]*今天，1 项排期[^>]*aria-current="date"/);
    assert.equal((body.match(/hasPlan/g) || []).length, 4);
    assert.doesNotMatch(body, /private/);
    assert.match(foot, /本月 3 项排期/);
    assert.match(foot, /data-action="calToday"/);
  }
  for (const action of ["calPrev", "calNext", "calToday"]) {
    assert.equal(preview.split('data-action="' + action + '"').length, 2);
  }
  assert.doesNotMatch(calendarPreview({ ...d, calendarMonth: "2027-03" }), /aria-current=/);
});

test("first render can omit schedule data; invalid month input cannot generate markup", () => {
  const d = { day: "2026-12-19" };
  const expected = calendarPreview(d);
  assert.match(expected, /2026年12月/);
  assert.doesNotMatch(expected, /hasPlan/);
  for (const value of ["2026-13", '"><img onerror=alert(1)>', null, undefined]) {
    assert.equal(calendarPreview({ ...d, calendarMonth: value }), expected);
  }
  assert.equal(calendarPreview({ day: "invalid" }), "");
});

test("calendar counts planned posts separately, excludes adjacent months and never includes titles", () => {
  const day = "2026-12-19";
  const pending = { title: "unpublished material" };
  const d = {
    day, calendarDays: new Map([[day, 1]]),
    plugin: { social: { plans: date => date === day ? [pending, pending] :
      ["2026-11-30", "2026-12-20"].includes(date) ? [pending] : [] } }
  };
  const [, body, foot] = calendarCard(d);
  assert.match(body, /今天，1 项排期，2 条待发/);
  assert.match(body, /2026-12-20 周日，1 条待发/);
  assert.equal((body.match(/hasPlan/g) || []).length, 3);
  assert.match(foot, /本月 1 项排期 · 3 条待发/);
  assert.doesNotMatch(calendarPreview(d), /unpublished material/);
  assert.deepEqual([...d.calendarDays], [[day, 1]]);
});
