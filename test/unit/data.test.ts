import { test } from "node:test";
import assert from "node:assert/strict";
import { validateItem, validateMetrics, validateProject, validateTodo, parseAreaLines, parseLinkLines } from "../../src/lib/validate.ts";
import { changeOver, changeTone, currentValue, metricDefs, niceScale, primaryKey, sliceFrom, sparkValues, totalSeries, valueOn, withCurrent } from "../../src/lib/metrics.ts";
import type { Area, Metric, Series } from "../../src/lib/model.ts";

const AREAS: Area[] = [{ code: "CZ", label: "Česko", flag: "CZ" }, { code: "SK", label: "Slovensko", flag: "SK" }];
const T = "2026-11-27";

test("validateItem: shapes, unknown fields, options, images, statuses", () => {
  const ok = validateItem({
    key: "dva-oddily", kind: "decision", title: "  Titulek‮ ", area: "CZ", priority: 2,
    body: { dopad: "x", options: [{ id: "ano", label: "Ano", tone: "primary" }] },
  }, AREAS, T);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.item?.title, "Titulek");
  const paths = (r: { errors: { path: string }[] }) => r.errors.map((e) => e.path);
  assert.deepEqual(paths(validateItem({ key: "a b" }, AREAS, T)), ["items[0].key"]);
  assert.deepEqual(paths(validateItem({ key: "a", foo: 1 }, AREAS, T)), ["items[0].foo"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", body: { dopat: "x" } }, AREAS, T)), ["items[0].body.dopat"]);
  assert.deepEqual(paths(validateItem({ key: "a", area: "AT" }, AREAS, T)), ["items[0].area"]);
  assert.deepEqual(paths(validateItem({ key: "a", area: "CZ" }, [], T)), ["items[0].area"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", body: { options: [{ id: " ano", label: "A" }] } }, AREAS, T)), ["items[0].body.options[0].id"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", body: { options: [{ id: "other", label: "A" }] } }, AREAS, T)), ["items[0].body.options[0].id"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", body: { options: [{ id: "x", label: "A" }, { id: "x", label: "B" }] } }, AREAS, T)), ["items[0].body.options[1].id"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", body: { obrazky: [{ src: "https://x.cz/a.png" }] } }, AREAS, T)), ["items[0].body.obrazky[0]"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "tile", body: { href: "/\\evil.com" } }, AREAS, T)), ["items[0].body.href"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "tile", body: { href: "/sprava" } }, AREAS, T)), []);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", status: "answered" }, AREAS, T)), ["items[0].status"]);
  assert.deepEqual(paths(validateItem({ key: "a", kind: "decision", status: "dropped" }, AREAS, T)), []);
  assert.deepEqual(paths(validateItem({ key: "a", due: "2026-02-30" }, AREAS, T)), ["items[0].due"]);
  assert.deepEqual(paths(validateItem({ key: "a", due: "2035-01-01" }, AREAS, T)), ["items[0].due"]);
  assert.deepEqual(paths(validateItem({ key: "a", body: {} }, AREAS, T)), ["items[0].body"]);
  assert.deepEqual(paths(validateItem({ key: "a", priority: 3 }, AREAS, T)), ["items[0].priority"]);
});

test("validateTodo and project forms", () => {
  assert.equal(validateTodo({ title: " ​ " }, AREAS, T).error, "Úkol: napiš, co je potřeba udělat.");
  assert.equal(validateTodo({ title: "x", owner: "Claude" }, AREAS, T).todo?.owner, "claude");
  assert.equal(validateTodo({ title: "x", area: "AT" }, AREAS, T).error, "Úkol: taková oblast v projektu není.");
  assert.equal(validateTodo({ title: "x", due: "2025-01-01" }, AREAS, T).error, "Úkol: termín je mimo rozumný rozsah.");
  assert.equal(validateTodo({ title: "a\nb‮", note: "ř1\nř2\u0007" }, AREAS, T).todo?.title, "a b");
  assert.equal(validateTodo({ title: "x", note: "ř1\nř2\u0007" }, AREAS, T).todo?.note, "ř1\nř2");
  assert.deepEqual(parseAreaLines("CZ Česko\nSK | Slovensko\nX1 | Jinde | at").areas, [
    { code: "CZ", label: "Česko", flag: "CZ" }, { code: "SK", label: "Slovensko", flag: "SK" }, { code: "X1", label: "Jinde", flag: "AT" }]);
  assert.match(parseAreaLines("CZ\nCZ").error ?? "", /dvakrát/);
  assert.match(parseLinkLines("Zlo | javascript:alert(1)").error ?? "", /https/);
  assert.deepEqual(parseLinkLines("Web | https://vyletnik.example").links, [{ label: "Web", href: "https://vyletnik.example/" }]);
  assert.equal(validateProject({ slug: "Vy Letnik", name: "x", color: "#000000" }).project, null);
  assert.equal(validateProject({ slug: "vyletnik", name: "Výletník", color: "#1f4d3a", areas: "CZ Česko" }).project?.color, "#1F4D3A");
});

test("validateMetrics", () => {
  const r = validateMetrics({ metrics: [{ key: "teams", area: "CZ", label: "Týmy", value: 960 }, { key: "teams", label: "Týmy", value: 1250 }],
    points: [{ key: "teams", area: "CZ", day: "2026-11-01", value: 800 }] }, AREAS, T);
  assert.deepEqual(r.errors, []);
  assert.equal(r.metrics[1].area, "");
  const bad = validateMetrics({ metrics: [{ key: "Teams", area: "AT", label: "", value: "x" }], points: [{ key: "t", day: "2026-12-31", value: 1 }] }, AREAS, T);
  assert.deepEqual(bad.errors.map((e) => e.path).sort(), ["metrics[0].area", "metrics[0].key", "metrics[0].label", "metrics[0].value", "points[0].day"].sort());
});

test("metrics: totals, history, changes, scale", () => {
  const m = (key: string, area: string, value: number, sort = 0): Metric => ({ key, area, label: key, grp: "", value, unit: "", good: "up", sort, cumulative: false, updatedAt: "2026-11-27T10:00:00Z" });
  const metrics = [m("teams", "CZ", 960, 1), m("teams", "SK", 290, 1), m("clubs", "", 643, 2), m("queue", "", 5, 0)];
  assert.equal(currentValue(metrics, "teams"), 1250);
  assert.equal(currentValue(metrics, "clubs"), 643);
  assert.equal(currentValue(metrics, "teams", "AT"), null);
  assert.deepEqual(metricDefs(metrics).map((d) => d.key), ["queue", "teams", "clubs"]);
  assert.equal(primaryKey("clubs", metricDefs(metrics)), "clubs");
  assert.equal(primaryKey("nope", metricDefs(metrics)), "queue");
  const cz: Series = { key: "teams", area: "CZ", days: ["2026-11-01", "2026-11-10", "2026-11-20"], values: [800, 900, 950] };
  const sk: Series = { key: "teams", area: "SK", days: ["2026-11-10", "2026-11-25"], values: [100, 280] };
  const tot = totalSeries([cz, sk], "teams")!;
  assert.deepEqual(tot.days, ["2026-11-01", "2026-11-10", "2026-11-20", "2026-11-25"]);
  assert.deepEqual(tot.values, [800, 1000, 1050, 1230]);
  assert.equal(valueOn(cz, "2026-11-15"), 900);
  assert.equal(valueOn(cz, "2026-10-01"), null);
  assert.equal(changeOver(cz, 960, T, 7), 960 - 950);
  assert.equal(changeOver(cz, 960, T, 60), null);
  assert.deepEqual(sliceFrom(cz, "2026-11-15").days, ["2026-11-10", "2026-11-20"]);
  assert.deepEqual(withCurrent(cz, 960, T)?.values.at(-1), 960);
  assert.equal(sparkValues(cz, T, 30).length, 27);
  assert.equal(changeTone(5, "down"), "bad");
  assert.equal(changeTone(-5, "down"), "good");
  assert.equal(changeTone(0, "up"), "neutral");
  assert.deepEqual(niceScale(0, 960, 4), { min: 0, max: 1000, ticks: [0, 250, 500, 750, 1000] });
  assert.deepEqual(niceScale(5, 5, 4).ticks[0], 0);
});

test("history export → metrics body", async () => {
  const { historyToMetrics } = await import("../../src/lib/history.ts");
  const r = historyToMetrics([
    { day: "2026-11-27", cz: 965, sk: 296, at_: 58, other: 1, kcz: 497, ksk: 110, kat: 37, coaches: 1051, matches: 103, tournaments: 172 },
    { day: "2026-11-26", cz: 960, sk: 290, at_: 50, other: 0, kcz: 490, ksk: 100, kat: 30, coaches: 1040, matches: 100, tournaments: 170 },
  ]);
  const total = r.metrics.find((m) => m.key === "teams" && !m.area);
  assert.equal(total?.value, 965 + 296 + 58 + 1);
  assert.equal(r.metrics.find((m) => m.key === "clubs" && m.area === "SK")?.value, 110);
  assert.equal(r.points.length, 22);
  assert.equal(r.points[0].day, "2026-11-26");
  // the produced body passes the API validation
  const v = validateMetrics(r, [{ code: "CZ", label: "", flag: null }, { code: "SK", label: "", flag: null }, { code: "AT", label: "", flag: null }], "2026-11-27");
  assert.deepEqual(v.errors, []);
});

test("metrics sort bounded; first load is light", async () => {
  const big = validateMetrics({ metrics: [{ key: "a", label: "A", value: 1, sort: 1e20 }] }, [], "2026-11-27");
  assert.deepEqual(big.errors.map((e) => e.path), ["metrics[0].sort"]);
  const { lightItem } = await import("../../src/lib/data/load.ts");
  const base = { id: "x", projectId: "p", key: "k", owner: null, area: null, grp: null, title: "t", status: "open" as const, priority: 0, due: null, sort: 0,
    answer: null, answerNote: null, answeredAt: null, result: null, doneAt: null, createdBy: "claude" as const, createdAt: "", updatedAt: "" };
  const dec = lightItem({ ...base, kind: "decision", body: { navrh: "n".repeat(5000), text: "t".repeat(9000), obrazky: [{ src: "data:image/png;base64,AAAA" }], options: [{ id: "a", label: "A" }] } });
  assert.deepEqual(Object.keys(dec.body).sort(), ["_imgs", "_lead", "_more", "druh", "dopad", "options"].filter((k) => k in dec.body).sort());
  assert.equal(dec.body._imgs, 1);
  assert.equal(dec.body.text, undefined);
  assert.equal(dec.body.obrazky, undefined);
  assert.ok(String(dec.body._lead).length <= 240);
  assert.equal(dec.body._more, true);
  const withDopad = lightItem({ ...base, kind: "decision", body: { dopad: "D", co: "c" } });
  assert.deepEqual(withDopad.body, { druh: undefined, dopad: "D", options: undefined, _more: true });
  const todo = lightItem({ ...base, kind: "todo", owner: "martin", body: { poznamka: "p".repeat(1000) } });
  assert.equal(todo.body._noteCut, true);
  assert.ok(String(todo.body.poznamka).length <= 300);
  const small = { ...base, kind: "todo" as const, owner: "martin" as const, body: { poznamka: "krátká" } };
  assert.equal(lightItem(small), small);
});
