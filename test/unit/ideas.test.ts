import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { validateItem, assetRefs } from "../../src/lib/validate.ts";
import { IDEA_STATE_SLUG, awaitsReview, effortColumn, ideaOf, ideaOptions, ideaState, ideaStateFromSlug, ideaStateLabel, reviewGroup, sortIdeas, type Item } from "../../src/lib/model.ts";
import { processAsset } from "../../src/lib/images.ts";

const T = "2026-11-28";
const A = "11111111-2222-3333-4444-555555555555";
const paths = (r: { errors: { path: string }[] }) => r.errors.map((e) => e.path);

test("idea: body shape and limits", () => {
  const ok = validateItem({ key: "n-r1", kind: "idea", title: "První termín", grp: "Rychlé výhry", body: {
    skore: 10, pracnost: "S–M", prinos: "Věta.", oddily: [{ nadpis: "Návrh", text: "- a\n- b" }],
    cisla: [{ label: "Termín do 24 h", value: "13 %", note: "97 ze 762" }], metrika: { label: "Podíl", ted: "13 %", cil: "30 %" },
    obrazky: [{ popis: "", asset: A }], stav_poznamka: "Nic.", souvisi: "n-v3" } }, [], T);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(assetRefs(ok.item?.body), [A]);
  const bad = (body: unknown) => paths(validateItem({ key: "i", kind: "idea", body }, [], T));
  assert.deepEqual(bad({ skore: 11 }), ["items[0].body.skore"]);
  assert.deepEqual(bad({ skore: 7.5 }), ["items[0].body.skore"]);
  assert.deepEqual(bad({ obrazky: [{ src: "data:image/png;base64,AAAA" }] }), ["items[0].body.obrazky[0]"]);
  assert.deepEqual(bad({ obrazky: [{ asset: "x" }] }), ["items[0].body.obrazky[0].asset"]);
  assert.deepEqual(bad({ cisla: Array(9).fill({ label: "a", value: 1 }) }), ["items[0].body.cisla"]);
  assert.deepEqual(bad({ oddily: [{ nadpis: "a" }] }), ["items[0].body.oddily[0]"]);
  assert.deepEqual(bad({ metrika: { label: "a", ted: {} } }), ["items[0].body.metrika"]);
  assert.deepEqual(bad({ html: "<b>" }), ["items[0].body.html"]);
  // statuses: answered/working only through Martin's answer and claim
  assert.deepEqual(paths(validateItem({ key: "i", kind: "idea", status: "answered" }, [], T)), ["items[0].status"]);
  assert.deepEqual(paths(validateItem({ key: "i", kind: "idea", status: "done" }, [], T)), []);
  // decisions accept an asset image next to data URIs
  assert.deepEqual(validateItem({ key: "d", kind: "decision", body: { obrazky: [{ popis: "znak", asset: A }] } }, [], T).errors, []);
});

test("idea: state, sorting, effort column, parsing", () => {
  const it = (p: Partial<Item>) => ({ status: "open", answer: null, ...p }) as Item;
  assert.equal(ideaState(it({})), "open");
  assert.equal(ideaState(it({ status: "answered", answer: "udelat" })), "chosen");
  assert.equal(ideaState(it({ status: "answered", answer: "pozdeji" })), "later");
  assert.equal(ideaState(it({ status: "answered", answer: "nedelat" })), "no");
  assert.equal(ideaState(it({ status: "working" })), "working");
  assert.equal(ideaState(it({ status: "done" })), "done");
  assert.deepEqual(["S", "S–M", "M", "L", "?", null].map((x) => effortColumn(x)), ["S", "S", "M", "L", null, null]);
  const s = sortIdeas([it({ title: "b", body: { skore: 5 } }), it({ title: "a", body: { skore: 9 } }), it({ title: "c", body: {} })]);
  assert.deepEqual(s.map((x) => x.title), ["a", "b", "c"]);
  const d = ideaOf({ body: { skore: 99, obrazky: [{ asset: "nope" }, { asset: A }], metrika: { label: "x", ted: "1", cil: 2 } } });
  assert.equal(d.skore, null);
  assert.deepEqual(d.obrazky.map((o) => o.asset), [A]);
  assert.deepEqual(d.metrika, { label: "x", ted: "1", cil: "2" });
});

test("asset: real type by bytes, ≤ 1600 px, ≤ 400 kB WebP, thumbnail", async () => {
  const big = await sharp({ create: { width: 3000, height: 1800, channels: 3, background: "#123456" } }).png().toBuffer();
  const a = await processAsset(big);
  assert.equal(a.width, 1600);
  assert.ok(a.data.length <= 400 * 1024 && a.thumb.length <= 64 * 1024);
  assert.equal((await sharp(a.data).metadata()).format, "webp");
  assert.equal((await sharp(a.thumb).metadata()).width, 480);
  await assert.rejects(processAsset(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), /SVG ne/);
  await assert.rejects(processAsset(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("not a jpeg")])), /nedá přečíst/);
  await assert.rejects(processAsset(new Uint8Array(4_400_001)), /4 MB/);
});

test("idea: volby and stitek", () => {
  const v = (body: unknown) => validateItem({ key: "i", kind: "idea", body }, [], T);
  const ok = v({ volby: { udelat: "Nasadit", pozdeji: "Ještě počkat", nedelat: "Zahodit" }, stitek: "hotovo na zkoušku" });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.item?.body, { volby: { udelat: "Nasadit", pozdeji: "Ještě počkat", nedelat: "Zahodit" }, stitek: "hotovo na zkoušku" });
  assert.deepEqual(v({ volby: { udelat: "Nasadit" } }).errors, []);
  const bad = (body: unknown) => paths(v(body));
  assert.deepEqual(bad({ volby: { jinam: "x" } }), ["items[0].body.volby.jinam"]);
  assert.deepEqual(bad({ volby: { udelat: "x".repeat(25) } }), ["items[0].body.volby.udelat"]);
  assert.deepEqual(bad({ volby: { udelat: "" } }), ["items[0].body.volby.udelat"]);
  assert.deepEqual(bad({ volby: { udelat: 5 } }), ["items[0].body.volby.udelat"]);
  assert.deepEqual(bad({ volby: ["a"] }), ["items[0].body.volby"]);
  assert.deepEqual(bad({ stitek: "x".repeat(25) }), ["items[0].body.stitek"]);
  assert.deepEqual(bad({ stitek: "  " }), ["items[0].body.stitek"]);
  // captions: own where given, today's otherwise; the values stay
  const d = ideaOf({ body: { volby: { udelat: "Nasadit", nedelat: " " }, stitek: "hotovo" } });
  assert.deepEqual(d.volby, { udelat: "Nasadit" });
  assert.equal(d.stitek, "hotovo");
  assert.deepEqual(ideaOptions(d.volby).map((o) => [o.id, o.label]), [["udelat", "Nasadit"], ["pozdeji", "Později"], ["nedelat", "Nedělat"]]);
  assert.deepEqual(ideaOptions(null).map((o) => o.label), ["Udělat", "Později", "Nedělat"]);
  assert.equal(ideaStateLabel("chosen", d.volby), "Nasadit");
  assert.equal(ideaStateLabel("later", d.volby), "Později");
  assert.equal(ideaStateLabel("done", d.volby), "Hotovo");
  assert.equal(ideaOf({ body: {} }).volby, null);
});

test("idea: the tab opens on the group awaiting review (open ideas with own captions), else on all", () => {
  const v = { udelat: "Nasadit", pozdeji: "Upravit", nedelat: "Zahodit" };
  const it = (grp: string | null, p: Partial<Item> = {}) => ({ grp, status: "open", answer: null, body: {}, ...p }) as Item;
  assert.equal(awaitsReview(it("a", { body: { volby: v } })), true);
  assert.equal(awaitsReview(it("a", { body: { volby: {} } })), false);
  assert.equal(awaitsReview(it("a", { body: { volby: v }, status: "answered", answer: "udelat" })), false);
  assert.equal(awaitsReview(it("a", { body: { volby: v }, status: "done" })), false);
  // plain open ideas (many) do not win over ideas awaiting review (fewer)
  const items = [it("Co nedělat"), it("Co nedělat"), it("Co nedělat"), it("K posouzení", { body: { volby: v } }), it("K posouzení", { body: { volby: v } }),
    it("Jiné", { body: { volby: v } }), it(null, { body: { volby: v } })];
  assert.equal(reviewGroup(items), "K posouzení");
  assert.equal(reviewGroup([it("Co nedělat"), it("Růst")]), null);
  assert.equal(reviewGroup([]), null);
  // states in the address round-trip; dropped and junk are no filter
  for (const [k, slug] of Object.entries(IDEA_STATE_SLUG)) assert.equal(ideaStateFromSlug(slug), k === "dropped" ? null : k);
  assert.equal(ideaStateFromSlug("x"), null);
  assert.equal(ideaStateFromSlug(null), null);
});
