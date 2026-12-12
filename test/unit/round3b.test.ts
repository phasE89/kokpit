import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { validateItem } from "../../src/lib/validate.ts";
import { weekStrip, monday } from "../../src/lib/pasma.ts";
import { processAsset } from "../../src/lib/images.ts";
import { ideaOf } from "../../src/lib/model.ts";

const T = "2026-11-28";
const paths = (r: { errors: { path: string }[] }) => r.errors.map((e) => e.path);

test("detail: popis on a day, pasma", () => {
  const ok = validateItem({ key: "s", kind: "tile", body: { value: "x", detail: {
    pasma: { okno_dni: 112, label: "Rytmus", max: 2, min: 2 },
    serie: [{ label: "Maily", body: [{ den: "2026-11-24", value: 151, popis: "Pozvánky vedoucím" }, { den: "2026-12-02", value: 83, plan: true }] }] } } }, [], T);
  assert.deepEqual(ok.errors, []);
  const det = (ok.item?.body as { detail: { serie: { body: { popis?: string }[] }[]; pasma: unknown } }).detail;
  assert.equal(det.serie[0].body[0].popis, "Pozvánky vedoucím");
  assert.equal(det.serie[0].body[1].popis, undefined);
  assert.deepEqual(det.pasma, { okno_dni: 112, label: "Rytmus", min: 2, max: 2 });
  const bad = (detail: unknown) => paths(validateItem({ key: "s", kind: "tile", body: { value: "x", detail } }, [], T));
  assert.deepEqual(bad({ serie: [{ label: "a", body: [{ den: "2026-11-24", value: 1, popis: "x".repeat(41) }] }] }), ["items[0].body.detail.serie[0].body[0].popis"]);
  assert.deepEqual(bad({ pasma: { okno_dni: 3, label: "a" } }), ["items[0].body.detail.pasma"]);
  assert.deepEqual(bad({ pasma: { okno_dni: 70, label: "a", max: -1 } }), ["items[0].body.detail.pasma"]);
  assert.deepEqual(bad({ pasma: { okno_dni: 70, label: "a", navic: 1 } }), ["items[0].body.detail.pasma"]);
  assert.deepEqual(bad({ pasma: { okno_dni: 70 } }), ["items[0].body.detail.pasma.label"]);
});

test("pasma: weeks, events, too many, too long a gap, planned weeks", () => {
  assert.equal(monday("2026-11-28"), "2026-11-23");
  assert.equal(monday("2026-11-23"), "2026-11-23");
  const serie = [{ label: "M", body: [
    { den: "2026-10-01", value: 1, popis: "A" },
    { den: "2026-11-03", value: 1, popis: "B" }, { den: "2026-11-05", value: 1, popis: "C" }, { den: "2026-11-06", value: 1, popis: "D" },
    { den: "2026-11-24", value: 1 }, // no popis = not an event
    { den: "2026-12-02", value: 1, popis: "E", plan: true },
  ] }];
  const w = weekStrip(serie, { okno_dni: 70, label: "x", max: 2, min: 2 }, T);
  assert.equal(w.length, 10);
  assert.equal(w[w.length - 1].start, "2026-11-30"); // ends with the planned week
  assert.ok(w[w.length - 1].future);
  const nov2 = w.find((x) => x.start === "2026-11-02")!;
  assert.equal(nov2.events.length, 3);
  assert.ok(nov2.over);
  // 6.–26. 10. → three empty weeks between A (29. 9. week) and B: a gap longer than 2 weeks
  // and 9.–29. 11.: two empty weeks and one with only an unlabelled day = three weeks → gap too
  assert.deepEqual(w.filter((x) => x.gap).map((x) => x.start), ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-09", "2026-11-16", "2026-11-23"]);
  const none = weekStrip(serie, { okno_dni: 21, label: "x" }, T);
  assert.ok(none.every((x) => !x.gap && !x.over));
});

test("asset thumbnail keeps the width of a tall screenshot; the detail gets pixel sizes", async () => {
  const tall = await sharp({ create: { width: 780, height: 1600, channels: 3, background: "#eef" } }).png().toBuffer();
  const a = await processAsset(tall);
  assert.deepEqual([a.width, a.height], [780, 1600]);
  const t = await sharp(a.thumb).metadata();
  assert.equal(t.width, 480);
  assert.ok(a.thumb.length <= 64 * 1024);
  const A = "11111111-2222-3333-4444-555555555555";
  assert.deepEqual(ideaOf({ body: { obrazky: [{ popis: "p", asset: A, _w: 780, _h: 1600 }, { asset: A, _w: "x" }] } }).obrazky,
    [{ popis: "p", asset: A, w: 780, h: 1600 }, { popis: "", asset: A, w: null, h: null }]);
});
