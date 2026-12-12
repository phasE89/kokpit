import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { validateItem } from "../../src/lib/validate.ts";
import { lightItem } from "../../src/lib/data/load.ts";
import { processLogo, sniff } from "../../src/lib/images.ts";
import { whenText, dateBig } from "../../src/lib/time.ts";
import type { Item } from "../../src/lib/model.ts";

const T = "2026-11-27";
const NB = " ";
const paths = (r: { errors: { path: string }[] }) => r.errors.map((e) => e.path);

test("event/todo: new optional fields", () => {
  const ok = validateItem({ key: "e", kind: "event", body: {
    co: "Mail 83 vedoucím", proc: "Hodnocení", kroky: ["Nic", "Zastavit: napiš Claudovi"], odkaz: { label: "Resend", href: "https://resend.com/emails" },
    cas: "08:32", souvisi: "c-dorucit" } }, [], T);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.item?.body?.odkaz, { label: "Resend", href: "https://resend.com/emails" });
  assert.deepEqual(paths(validateItem({ key: "e", kind: "event", body: { odkaz: { href: "/\\evil.com" } } }, [], T)), ["items[0].body.odkaz.href"]);
  assert.deepEqual(paths(validateItem({ key: "e", kind: "todo", body: { odkaz: { href: "javascript:alert(1)" } } }, [], T)), ["items[0].body.odkaz.href"]);
  assert.deepEqual(paths(validateItem({ key: "e", kind: "event", body: { cas: "8:32" } }, [], T)), ["items[0].body.cas"]);
  assert.deepEqual(paths(validateItem({ key: "e", kind: "event", body: { cas: "24:00" } }, [], T)), ["items[0].body.cas"]);
  assert.deepEqual(paths(validateItem({ key: "e", kind: "event", body: { souvisi: "a b" } }, [], T)), ["items[0].body.souvisi"]);
  assert.deepEqual(paths(validateItem({ key: "e", kind: "event", body: { kroky: Array(21).fill("x") } }, [], T)), ["items[0].body.kroky"]);
  assert.deepEqual(paths(validateItem({ key: "e", kind: "decision", body: { cas: "08:00" } }, [], T)), ["items[0].body.cas"]);
});

test("body.detail: summary, series, table, text, link — shapes and limits", () => {
  const detail = {
    souhrn: [{ label: "Dnes", value: 260, note: "130 CZ" }],
    serie: [{ label: "CZ", body: [{ den: "2026-11-27", value: 130 }, { den: "2026-11-30", value: 130, plan: true }] }],
    radky: { sloupce: ["Den", "CZ"], radky: [["27. 11.", 130]] },
    text: "Posílá se ve všední dny.", odkaz: { label: "Resend", href: "https://resend.com" },
  };
  assert.deepEqual(validateItem({ key: "t", kind: "tile", body: { value: "běží", detail } }, [], T).errors, []);
  const bad = (d: unknown) => paths(validateItem({ key: "t", kind: "tile", body: { detail: d } }, [], T));
  assert.deepEqual(bad({ souhrn: Array(7).fill({ label: "a", value: 1 }) }), ["items[0].body.detail.souhrn"]);
  assert.deepEqual(bad({ serie: [{ label: "a", body: [{ den: "2026-13-01", value: 1 }] }] }), ["items[0].body.detail.serie[0].body[0]"]);
  assert.deepEqual(bad({ serie: Array(4).fill({ label: "a", body: [] }) }), ["items[0].body.detail.serie"]);
  assert.deepEqual(bad({ radky: { sloupce: ["a", "b"], radky: [["x"]] } }), ["items[0].body.detail.radky"]);
  assert.deepEqual(bad({ radky: { sloupce: ["a"], radky: Array(61).fill(["x"]) } }), ["items[0].body.detail.radky"]);
  assert.deepEqual(bad({ odkaz: { href: "//evil.com" } }), ["items[0].body.detail.odkaz.href"]);
  assert.deepEqual(bad({ html: "<b>x</b>" }), ["items[0].body.detail.html"]);
  assert.deepEqual(bad({ text: "x".repeat(2001) }), ["items[0].body.detail.text"]);
  assert.deepEqual(paths(validateItem({ key: "d", kind: "decision", body: { detail: {} } }, [], T)), ["items[0].body.detail"]);
});

test("first load: no detail, no long fields; tile keeps a 10-day preview", () => {
  const base = { id: "x", projectId: "p", key: "k", owner: null, area: null, grp: null, title: "t", status: "open" as const, priority: 0, due: null, sort: 0,
    answer: null, answerNote: null, answeredAt: null, result: null, doneAt: null, createdBy: "claude" as const, createdAt: "", updatedAt: "" };
  const body = Array.from({ length: 14 }, (_, i) => ({ den: `2026-11-${String(10 + i).padStart(2, "0")}`, value: i, ...(i > 11 ? { plan: true } : {}) }));
  const tile = lightItem({ ...base, kind: "tile", body: { value: "běží", detail: { serie: [{ label: "CZ", body }, { label: "SK", body }], text: "x".repeat(2000) } } } as Item);
  assert.equal(tile.body.detail, undefined);
  assert.equal(tile.body._detail, true);
  const spark = tile.body._spark as [number, number][];
  assert.ok(spark.length <= 14 && spark.length >= 10);
  assert.deepEqual(spark.at(-1), [26, 1]);
  const ev = lightItem({ ...base, kind: "event", body: { co: "c", proc: "p", kroky: ["a"], cas: "08:32", souvisi: "x", odkaz: { label: "l", href: "https://a.cz" } } } as Item);
  assert.deepEqual(Object.keys(ev.body).sort(), ["_more", "cas", "odkaz", "souvisi"]);
});

test("logo: real type by bytes, SVG/HTML/renamed files refused, output small square", async () => {
  const png = await sharp({ create: { width: 900, height: 600, channels: 4, background: { r: 12, g: 35, b: 64, alpha: 1 } } }).png().toBuffer();
  const jpeg = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#e79d20" } }).jpeg().toBuffer();
  assert.equal(sniff(png), "image/png");
  assert.equal(sniff(jpeg), "image/jpeg");
  const out = await processLogo(png);
  assert.ok(out.data.length <= 64 * 1024);
  const meta = await sharp(out.data).metadata();
  assert.deepEqual([meta.width, meta.height], [256, 256]);
  assert.match(out.hash, /^[0-9a-f]{16}$/);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const html = Buffer.from("<!doctype html><script>alert(1)</script>");
  const fakePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("<html>nope</html>")]);
  await assert.rejects(processLogo(svg), /SVG ne/);
  await assert.rejects(processLogo(html), /SVG ne/);
  await assert.rejects(processLogo(fakePng), /nedá přečíst/);
  await assert.rejects(processLogo(new Uint8Array(0)), /prázdný/);
});

test("dates in rows and the detail", () => {
  assert.equal(whenText("2026-12-02", "08:32", T), `za${NB}5${NB}dní 8:32`);
  assert.equal(whenText("2026-12-11", null, T), `pá${NB}11.${NB}12.`);
  assert.equal(whenText("2026-11-25", null, T, true), `st${NB}25.${NB}11.`);
  assert.deepEqual(dateBig("2026-12-02", "08:32", T), { date: `st${NB}2.${NB}12. v${NB}8:32`, rel: `za${NB}5${NB}dní` });
});

test("isGif: only a real GIF header", async () => {
  const { isGif } = await import("../../src/lib/images.ts");
  assert.equal(isGif(new TextEncoder().encode("GIF89a....")), true);
  assert.equal(isGif(new TextEncoder().encode("GIF87a....")), true);
  assert.equal(isGif(new TextEncoder().encode("GIF90a....")), false);
  assert.equal(isGif(new TextEncoder().encode("<html>")), false);
});
