import { test } from "node:test";
import assert from "node:assert/strict";
import { DAILY_RANGES, dailyFrom, dailyIncrements, firstDayOf, incrementOn, weekCompare } from "../../src/lib/daily.ts";
import { metricDefs, withCurrent } from "../../src/lib/metrics.ts";
import { plusDays, pragueDay } from "../../src/lib/time.ts";
import type { Metric, Series } from "../../src/lib/model.ts";

const S = (days: string[], values: number[]): Series => ({ key: "teams", area: "", days, values });
const vals = (r: { value: number }[]) => r.map((d) => d.value);

test("daily increments: consecutive days", () => {
  const s = S(["2026-11-01", "2026-11-02", "2026-11-03"], [10, 14, 20]);
  const r = dailyIncrements(s, "2026-11-01", "2026-11-03");
  assert.deepEqual(r.map((d) => d.day), ["2026-11-01", "2026-11-02", "2026-11-03"]);
  assert.equal(r[0].known, false); // no day before the first point
  assert.deepEqual(vals(r), [0, 4, 6]);
  assert.deepEqual(r.map((d) => d.known), [false, true, true]);
});

test("daily increments: a missing day adds 0, the next stored day carries the jump", () => {
  const s = S(["2026-11-01", "2026-11-04"], [10, 19]);
  const r = dailyIncrements(s, "2026-11-02", "2026-11-05");
  assert.deepEqual(vals(r), [0, 0, 9, 0]);
  assert.ok(r.every((d) => d.known));
});

test("daily increments: a negative difference is drawn as 0, the real value stays in raw", () => {
  const s = S(["2026-11-01", "2026-11-02", "2026-11-03"], [10, 7, 9]);
  const r = dailyIncrements(s, "2026-11-02", "2026-11-03");
  assert.deepEqual(vals(r), [0, 2]);
  assert.deepEqual(r.map((d) => d.raw), [-3, 2]);
});

test("daily increments: across a month and a year", () => {
  const s = S(["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01", "2027-01-02"], [5, 8, 30, 31, 35]);
  const r = dailyIncrements(s, "2026-12-01", "2027-01-02");
  assert.equal(r.length, 33);
  assert.equal(r[0].day, "2026-12-01");
  assert.equal(r[0].value, 3);
  assert.equal(incrementOn(r, "2026-12-31")?.value, 22); // 8 carried over December, then 30
  assert.equal(incrementOn(r, "2027-01-01")?.value, 1);
  assert.equal(incrementOn(r, "2027-01-02")?.value, 4);
  assert.equal(incrementOn(r, "2026-12-15")?.value, 0);
});

test("daily increments: empty and missing series never throw", () => {
  assert.deepEqual(dailyIncrements(undefined, "2026-11-01", "2026-11-02").map((d) => d.known), [false, false]);
  assert.deepEqual(dailyIncrements(S([], []), "2026-11-01", "2026-11-01").map((d) => d.value), [0]);
  assert.deepEqual(dailyIncrements(S(["2026-11-01"], [3]), "2026-11-03", "2026-11-01"), []);
  assert.equal(incrementOn([], "2026-11-01"), null);
  assert.equal(weekCompare(undefined, "2026-11-30"), null);
  assert.equal(firstDayOf([]), null);
  assert.equal(firstDayOf([undefined, S([], [])]), null);
});

test("today is the Prague day around midnight (server runs in UTC)", () => {
  assert.equal(pragueDay("2026-11-30T22:59:59Z"), "2026-11-30");
  assert.equal(pragueDay("2026-11-30T23:00:00Z"), "2026-12-01"); // CET +1
  assert.equal(pragueDay("2026-07-31T21:59:00Z"), "2026-07-31");
  assert.equal(pragueDay("2026-07-31T22:30:00Z"), "2026-08-01"); // CEST +2
  assert.equal(pragueDay("2026-12-31T23:30:00Z"), "2027-01-01");
  // 0:30 Prague time on 1 Dec: yesterday's point is 30 Nov; a new current value lands on 1 Dec, not on 30 Nov
  const today = pragueDay("2026-11-30T23:30:00Z");
  const s = withCurrent(S(["2026-11-29", "2026-11-30"], [100, 104]), 105, today);
  const r = dailyIncrements(s, "2026-11-30", today);
  assert.deepEqual(r.map((d) => [d.day, d.value]), [["2026-11-30", 4], ["2026-12-01", 1]]);
});

test("week compare: yesterday and six before vs the seven before, today left out", () => {
  const days: string[] = [], values: number[] = [];
  for (let k = 0; k <= 15; k++) { days.push(plusDays("2026-11-15", k)); values.push(k <= 8 ? k * 2 : 16 + (k - 8) * 3); }
  // 15. 11. … 30. 11.; increments 16.–23. = 2, 24.–30. = 3
  const s = S(days, values);
  const w = weekCompare(s, "2026-11-30");
  assert.deepEqual(w, { last: 3 * 6 + 2 * 1, prev: 2 * 7, pct: Math.round(((20 - 14) / 14) * 100) });
  assert.equal(weekCompare(s, "2026-11-29"), null); // 15. 11. has no day before it
  assert.equal(weekCompare(S(days.slice(5), values.slice(5)), "2026-11-30"), null); // history too short
  const flat = S(["2026-11-01", "2026-11-30"], [5, 5]);
  assert.deepEqual(weekCompare(flat, "2026-11-30"), { last: 0, prev: 0, pct: null });
});

test("daily ranges: 14 days, 6 weeks, everything", () => {
  assert.deepEqual(DAILY_RANGES.map((r) => r.id), ["14", "42", "all"]);
  assert.equal(dailyFrom("14", "2026-11-30", "2026-09-14"), "2026-11-17");
  assert.equal(dailyFrom("42", "2026-11-30", "2026-09-14"), "2026-10-20");
  assert.equal(dailyFrom("all", "2026-11-30", "2026-09-14"), "2026-09-15");
  assert.equal(dailyFrom("all", "2026-11-30", "2026-11-25"), "2026-11-17"); // never shorter than 14 days
  assert.equal(dailyFrom("all", "2026-11-30", null), "2026-11-17");
  assert.equal(firstDayOf([S(["2026-10-02"], [1]), undefined, S(["2026-09-14", "2026-09-15"], [1, 2])]), "2026-09-14");
});

test("metric definitions carry the cumulative flag (any row of the key)", () => {
  const m = (key: string, area: string, cumulative: boolean): Metric => ({ key, area, label: key, grp: "", value: 1, unit: "", good: "up", sort: 0, cumulative, updatedAt: "2026-11-27T10:00:00Z" });
  const defs = metricDefs([m("teams", "CZ", true), m("teams", "", false), m("visits", "", false)]);
  assert.deepEqual(defs.map((d) => [d.key, d.cumulative]), [["teams", true], ["visits", false]]);
});
