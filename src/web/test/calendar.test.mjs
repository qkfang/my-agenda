import assert from "node:assert/strict";
import { test } from "node:test";
import { columns, onDay, viewDays } from "../public/calendar.js";

const dates = (days) => days.map((day) => `${day.getMonth() + 1}/${day.getDate()}`);

test("each view shows the days around a date, with weeks starting on Monday", () => {
  const sunday = new Date(2026, 11, 27);
  assert.deepEqual(dates(viewDays("day", sunday)), ["12/27"]);
  assert.deepEqual(dates(viewDays("workweek", sunday)), ["12/21", "12/22", "12/23", "12/24", "12/25"]);
  assert.deepEqual(dates(viewDays("week", sunday)).slice(-2), ["12/26", "12/27"]);
  for (const [month, first, last, count] of [
    [new Date(2026, 11, 15), "11/30", "1/3", 35],
    [new Date(2027, 1, 1), "2/1", "2/28", 28],
    [new Date(2027, 7, 1), "7/26", "9/5", 42],
  ]) {
    const shown = dates(viewDays("month", month));
    assert.deepEqual([shown[0], shown.at(-1), shown.length], [first, last, count]);
  }
});

test("an event is on each day it runs, but not the one it ends at midnight before", () => {
  const allDay = { isAllDay: true, dateTime: "2026-12-24T00:00:00Z", endTime: "2026-12-26T00:00:00Z" };
  assert.deepEqual([23, 24, 25, 26].map((day) => onDay(allDay, new Date(2026, 11, day))), [false, true, true, false]);
});

test("overlapping events share the width, and later ones get it all back", () => {
  const placed = columns([[600, 660], [540, 630], [630, 690], [720, 750]].map(([from, to]) => ({ from, to })));
  assert.deepEqual(placed.map(({ from, column, of }) => [from, column, of]),
    [[540, 0, 2], [600, 1, 2], [630, 0, 2], [720, 0, 1]]);
});
