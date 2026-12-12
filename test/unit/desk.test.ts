/** Klubovna's desk packing: what waits stays top left, the rest goes to the shortest column. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deskCols, deskHeight, packDesk, parsePin } from "../../src/lib/desk.ts";

test("deskCols: 1 / 2 / 3 by the desk's width, a fourth only on the wide Přehled; a look may ask for three later", () => {
  assert.deepEqual([400, 679, 680, 1079, 1080, 1700].map((w) => deskCols(w, false)), [1, 1, 2, 2, 3, 3]);
  assert.deepEqual([1639, 1640].map((w) => deskCols(w, true)), [3, 4]);
  // Noční stůl's binder (--desk-min3: 1340px): the owner's 1600 px window gives a desk of ~1050 px — two columns, and
  // still two at 1339 px where Klubovna already has three
  assert.deepEqual([1054, 1339, 1340].map((w) => deskCols(w, false, 1340)), [2, 2, 3]);
});

const froms = (p: { from: number }[]) => p.map((x) => x.from);

test("packDesk: first to column 0, then the shortest column; balanced heights", () => {
  // the screenshot's case: a short "Čeká na tebe", then ticket, pile, clipping, scoreboard, countries
  const h = [420, 260, 200, 320, 260, 360];
  const a = packDesk(h, 3);
  assert.deepEqual(froms(a), [0, 1, 2, 2, 1, 0]);
  assert.ok(deskHeight(h, a, 3) < 820); // before: 3 panels stacked in the middle = 780 + gaps, the left half empty
  assert.deepEqual(froms(packDesk(h, 1)), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(froms(packDesk([100, 50, 50, 50], 2)), [0, 1, 1, 0]);
});

test("packDesk with pins: a lead across the desk changes nothing below it; a narrower lead leaves a column beside it", () => {
  assert.deepEqual(parsePin("1 / -1", 3), { from: 0, to: 3, order: 0 });
  assert.deepEqual(parsePin(" 1 / 3 ", 3, -3), { from: 0, to: 2, order: -3 });
  assert.deepEqual(parsePin("3", 3), { from: 2, to: 3, order: 0 });
  assert.equal(parsePin("", 3), null);
  assert.equal(parsePin("3 / 4", 2), null); // the pin's column does not exist on a narrower desk
  // lead across all columns: the same arrangement as without it
  const h = [420, 260, 200, 320, 260, 360];
  const full = packDesk([150, ...h], 3, [parsePin("1 / -1", 3, -9)]);
  assert.deepEqual(full[0], { from: 0, to: 3 });
  assert.deepEqual(froms(full.slice(1)), [0, 1, 2, 2, 1, 0]);
  // Noční stůl: lead and the day strip over columns 1–2, the calendar pinned top right, the list in column 1
  const pins = [parsePin("1 / 3", 3, -3), parsePin("1", 3), parsePin("3", 3, -1), null, null, parsePin("1 / 3", 3, -2)];
  const hs = [300, 900, 560, 200, 300, 70];
  const p = packDesk(hs, 3, pins);
  assert.deepEqual(p.map((x) => [x.from, x.to]), [[0, 2], [0, 1], [2, 3], [1, 2], [2, 3], [0, 2]]);
  // lead 312 + strip 82 = 394 over columns 1–2, then the list 912 → 1306; column 3: calendar 572 + 312
  assert.equal(deskHeight(hs, p, 3, pins), 1306);
  // an empty lead (nothing new since the last visit) takes no place
  assert.equal(deskHeight([0, 100], packDesk([0, 100], 3, [parsePin("1 / -1", 3)]), 3, [parsePin("1 / -1", 3)]), 112);
});
