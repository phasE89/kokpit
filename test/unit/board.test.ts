/** Čísla · Přehled: the board is checked strictly — aggregates only, sizes capped, unknown fields refused. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateBoard } from "../../src/lib/board.ts";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const good = {
  stav_k: "2026-12-05T09:59:00Z",
  prirustky: { radky: [{ nazev: "Trasy", celkem: 1450, dnes: 29, d7: 127, d30: 687, rozpad: [{ kod: "CZ", d30: 335 }] }] },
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
