/** Čísla · Přehled: the board is checked strictly — aggregates only, sizes capped, unknown fields refused. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyView, validateAnalysis, validateBoard } from "../../src/lib/board.ts";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const good = {
  stav_k: "2026-12-05T09:59:00Z",
  prirustky: { radky: [{ nazev: "Trasy", celkem: 1450, dnes: 29, d7: 127, d30: 687, rozpad: [{ kod: "CZ", d30: 335 }] }] },
  denne: { nazev: "Výlety", rady: ["domluvené výlety", "nové trasy"], dny: [{ den: "2026-12-04", n: [2, 7] }, { den: "2026-12-05", n: [0, 3] }] },
  navstevnost: { dny: [{ den: "2026-12-04", lide: 210, pocitac: 49, zobrazeni: 856 }, { den: "2026-12-05", lide: 222, pocitac: 50 }], aplikace7: 337 },
  pokryti: { viewbox: [-392, 140, 1954, 924], obrys: "M0 0L10 0L10 10Z", r: 26.1, bunky: [{ x: 120.5, y: 40, k: 3, okres: "Praha-východ" }],
    zeme: [{ kod: "CZ", okresy: 77, celkem: 77 }], top: [{ okres: "Praha-východ", kod: "CZ", tymy: 37 }], bez_okresu: 121 },
  domluvy: { ceka: 67, domluveno: 105, odmitnuto: 72, stazeno: 38, tydny: [{ od: "2026-11-30", zadosti: 20, domluveno: 3, ceka: 12 }] },
  rust: { dny: [{ den: "2026-12-05", tymy: 1450, treneri: 1125 }] },
  stranky: { radky: [{ nazev: "Kalendář", lide: 657 }], celkem: 2046 },
};

test("board: a good one passes as sent (times normalised)", () => {
  const b = validateBoard(good, NOW);
  assert.equal(b.stav_k, "2026-12-05T09:59:00.000Z");
  assert.equal(b.pokryti?.bunky[0].okres, "Praha-východ");
  assert.equal(b.prirustky?.radky[0].rozpad?.[0].kod, "CZ");
  assert.deepEqual(b.denne, good.denne);
});

test("board: unknown fields, text in the outline, bad numbers and a future time are refused", () => {
  const bad = [
    { ...good, kontakty: [] },
    { ...good, stav_k: "2026-12-06T10:00:00Z" },
    { ...good, pokryti: { ...good.pokryti, obrys: "<script>" } },
    { ...good, prirustky: { radky: [{ ...good.prirustky.radky[0], celkem: 1.5 }] } },
    { ...good, navstevnost: { dny: [{ den: "5. 12.", lide: 1, pocitac: 0 }] } },
    { ...good, stranky: { radky: [{ nazev: "x", lide: 1, email: "a@b.cz" }], celkem: 1 } },
    { ...good, domluvy: { ...good.domluvy, tydny: Array.from({ length: 17 }, () => good.domluvy.tydny[0]) } },
  ];
  for (const b of bad) assert.throws(() => validateBoard(b, NOW), /invalid_board|neznámé|číslo|cesta|den|seznam|čas/);
});

test("board: the daily count wants names, a number for each of them and days with no gap", () => {
  const d = good.denne;
  const bad: [unknown, RegExp][] = [
    [{ ...d, rady: [] }, /1–4 názvy/],
    [{ ...d, rady: ["a", "b", "c", "d", "e"] }, /seznam nejvýš 4/],
    [{ ...d, nazev: "" }, /text 1–40/],
    [{ ...d, dny: [{ den: "2026-12-04", n: [2] }] }, /jedno číslo ke každému názvu/],
    [{ ...d, dny: [{ den: "2026-12-04", n: [2, 7, 1] }] }, /jedno číslo ke každému názvu/],
    [{ ...d, dny: [{ den: "2026-12-04", n: [2, -1] }] }, /celé číslo/],
    [{ ...d, dny: [{ den: "2026-12-04", n: [2, 1.5] }] }, /celé číslo/],
    [{ ...d, dny: [{ den: "2026-12-03", n: [1, 1] }, { den: "2026-12-05", n: [1, 1] }] }, /dny jdou po sobě/],
    [{ ...d, dny: [{ den: "2026-12-05", n: [1, 1] }, { den: "2026-12-04", n: [1, 1] }] }, /dny jdou po sobě/],
    [{ ...d, dny: [{ den: "2026-12-05", n: [1, 1] }, { den: "2026-12-05", n: [1, 1] }] }, /dny jdou po sobě/],
    [{ ...d, dny: [{ den: "2026-02-30", n: [1, 1] }] }, /dny jdou po sobě/],
    [{ ...d, dny: [{ den: "2026-12-05", n: [1, 1], kdo: "x" }] }, /neznámé pole/],
    [{ ...d, dny: Array.from({ length: 61 }, () => d.dny[0]) }, /seznam nejvýš 60/],
  ];
  for (const [denne, why] of bad) assert.throws(() => validateBoard({ ...good, denne }, NOW), why);
  // the turn of a month and of a year is no gap
  const turn = { ...d, dny: ["2026-12-30", "2026-12-31", "2027-01-01"].map((den) => ({ den, n: [1, 1] })) };
  assert.equal(validateBoard({ stav_k: good.stav_k, denne: turn }, NOW).denne?.dny.length, 3);
});

test("board: the daily panel sums 7 days against the 7 before and pairs a day with the same day a week earlier", () => {
  const dayOf = (i: number) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
  const many = { nazev: "Výlety", rady: ["a", "b"], dny: Array.from({ length: 40 }, (_, i) => ({ den: dayOf(i), n: [i, 1] })) };
  const v = dailyView(many);
  assert.equal(v.days.length, 30);
  assert.deepEqual(v.days[0], { den: dayOf(10), n: 10, prev: 3 });
  assert.deepEqual(v.days[29], { den: dayOf(39), n: 39, prev: 32 });
  assert.deepEqual(v.rady, [{ nazev: "a", d7: 33 + 34 + 35 + 36 + 37 + 38 + 39, pred: 26 + 27 + 28 + 29 + 30 + 31 + 32 }, { nazev: "b", d7: 7, pred: 7 }]);
  // a short history: no week earlier before the eighth day, no arrow under 14 days
  const few = dailyView({ ...many, dny: many.dny.slice(0, 9) });
  assert.deepEqual(few.days.map((x) => x.prev), [null, null, null, null, null, null, null, 0, 1]);
  assert.deepEqual(few.rady.map((r) => [r.d7, r.pred]), [[2 + 3 + 4 + 5 + 6 + 7 + 8, null], [7, null]]);
  assert.deepEqual(dailyView({ ...many, dny: many.dny.slice(0, 3) }).rady[0], { nazev: "a", d7: 3, pred: null });
});

test("rozbor dne: nadpis, body, doporučení, čísla; přísně jako přehled", () => {
  const a = validateAnalysis({ den: "2026-12-05", nadpis: " Skupina přivedla 35 registrací ", body: ["Sledující vidí 80–90 %."], doporuceni: "Totéž do české skupiny.",
    cisla: [{ label: "Sledující", value: "28", note: "+4 za den" }] }, NOW);
  assert.equal(a.nadpis, "Skupina přivedla 35 registrací");
  assert.deepEqual(a.cisla, [{ label: "Sledující", value: "28", note: "+4 za den" }]);
  assert.deepEqual(validateAnalysis({ den: "2026-12-05", nadpis: "Jen nadpis" }, NOW), { den: "2026-12-05", nadpis: "Jen nadpis", body: [] });
  assert.equal(validateAnalysis({ den: "2026-12-06", nadpis: "Zítra (jiné pásmo)" }, NOW).den, "2026-12-06");
  const bad = [
    { den: "2026-12-08", nadpis: "Budoucnost" }, { den: "2026-02-30", nadpis: "Není den" }, { den: "2026-12-05" },
    { den: "2026-12-05", nadpis: "x", jmena: ["Jan"] }, { den: "2026-12-05", nadpis: "x", body: Array(7).fill("a") },
    { den: "2026-12-05", nadpis: "x", body: ["a".repeat(401)] }, { den: "2026-12-05", nadpis: "x", cisla: [{ label: "a", value: "1", kontakt: "x" }] },
    { den: "2026-12-05", nadpis: "řádek\nnový" },
  ];
  for (const b of bad) assert.throws(() => validateAnalysis(b, NOW), (e: Error & { code?: string }) => e.code === "invalid_board", JSON.stringify(b));
});
