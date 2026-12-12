/** Termíny calendar: month grid, folding the done ones, mass mails per day from the "Maily" tiles. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { foldDone, mailDays, monthGrid, shiftMonth, weekStart } from "../../src/lib/calendar.ts";

test("monthGrid: whole weeks Monday to Sunday around the month", () => {
  const g = monthGrid("2026-12");
  assert.equal(g[0], "2026-11-30"); // Monday before 1. 12. (a Tuesday)
  assert.equal(g[g.length - 1], "2027-01-03"); // Sunday after 31. 12.
  assert.equal(g.length % 7, 0);
  assert.equal(weekStart("2026-12-06"), "2026-11-30");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
});

test("foldDone: the done ones open while few; folded when the open ones outnumber them or more than five", () => {
  assert.equal(foldDone(2, 3), false);
  assert.equal(foldDone(3, 3), false);
  assert.equal(foldDone(4, 3), true);
  assert.equal(foldDone(0, 6), true);
});

test("mailDays: per batch from detail.rozesilky when any tile has them, else each series its own line", () => {
  const serie = [{ label: "CZ", body: [{ den: "2026-12-01", value: 130 }, { den: "2026-12-07", value: 120, plan: true }] },
    { label: "SK", body: [{ den: "2026-12-01", value: 29 }] }];
  const fallback = mailDays([{ title: "Připomínky oddílům", serie }, { title: "Bez řady", serie: null }]);
  assert.deepEqual(fallback["2026-12-01"], [
    { text: "130 × Připomínky oddílům (CZ)", value: 130, plan: false, nazev: null },
    { text: "29 × Připomínky oddílům (SK)", value: 29, plan: false, nazev: null },
  ]);
  assert.equal(fallback["2026-12-07"][0].plan, true);
  const precise = mailDays([{ title: "Připomínky oddílům", serie }, { title: "Rozesílky", serie: null, rozesilky: [
    { den: "2026-12-01", pocet: 132, text: "132 připomínek oddílům (CZ)" },
    { den: "2026-12-01", pocet: 83, text: "83 mailů vedoucím", nazev: "Prosba o minutku" },
    { den: "2026-12-07", pocet: 130, text: "130 připomínek oddílům (CZ)", plan: true },
    { den: "bad", pocet: 1, text: "x" }] }]);
  assert.deepEqual(precise["2026-12-01"].map((m) => [m.text, m.nazev]), [["132 připomínek oddílům (CZ)", null], ["83 mailů vedoucím", "Prosba o minutku"]]);
  assert.deepEqual(Object.keys(precise).sort(), ["2026-12-01", "2026-12-07"]); // the series are not counted twice
});
