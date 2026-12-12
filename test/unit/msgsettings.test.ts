/** Work settings (model, effort): parsing on the server, the newer state wins, labels in Claude Code's words. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EFFORTS, EFFORT_INFO, MODELS, MODEL_INFO, MODEL_NOTE, isModel, modelTag, newerWork, parseEffort, parseModel, parseSettings, settingsText } from "../../src/lib/msgsettings.ts";
import { validateItem, validateMessage, validateTodo } from "../../src/lib/validate.ts";

test("parseModel: Auto in every spelling of 'nothing', the three models, everything else refused", () => {
  for (const v of [undefined, null, "", "auto"]) assert.deepEqual(parseModel(v), { model: null, error: null });
  for (const m of MODELS) assert.deepEqual(parseModel(m), { model: m, error: null });
  for (const v of ["Opus", "OPUS", " opus", "haiku", "gpt-5", "fable ", 1, 0, true, false, [], ["opus"], {}]) {
    const r = parseModel(v);
    assert.equal(r.model, null);
    assert.match(String(r.error), /Auto, Sonnet, Opus nebo Fable/);
  }
});

test("parseSettings: an object with `model` only; missing = Auto", () => {
  const auto = { model: null, effort: null };
  assert.deepEqual(parseSettings(undefined), { settings: auto, error: null });
  assert.deepEqual(parseSettings(null), { settings: auto, error: null });
  assert.deepEqual(parseSettings({}), { settings: auto, error: null });
  assert.deepEqual(parseSettings({ model: "fable" }), { settings: { model: "fable", effort: null }, error: null });
  assert.deepEqual(parseSettings({ model: "opus", effort: "high" }), { settings: { model: "opus", effort: "high" }, error: null });
  assert.deepEqual(parseSettings({ effort: "auto" }), { settings: auto, error: null });
  assert.ok(parseSettings({ effort: "extreme" }).error);
  assert.ok(parseSettings({ model: "x" }).error);
  assert.ok(parseSettings({ model: "opus", spech: true }).error, "unknown keys are refused, not dropped");
  assert.ok(parseSettings("opus").error);
  assert.ok(parseSettings(["opus"]).error);
});

test("newerWork: the later change wins; a never-changed state never beats a change", () => {
  const W = (model: string | null, effort: string | null, at: string | null) => ({ model, effort, at }) as Parameters<typeof newerWork>[0];
  const a = W("opus", "high", "2026-12-04T10:00:00.000Z"), b = W("fable", "max", "2026-12-04T10:00:05.000Z");
  assert.equal(newerWork(a, b), b);
  assert.equal(newerWork(b, a), b);
  assert.equal(newerWork(W(null, null, null), a), a);
  assert.equal(newerWork(a, W(null, null, null)), a);
  assert.deepEqual(newerWork(W(null, null, null), W(null, null, null)), W(null, null, null));
});

test("parseEffort: Claude Code's five levels, auto, nothing else", () => {
  for (const v of [undefined, null, "", "auto"]) assert.deepEqual(parseEffort(v), { effort: null, error: null });
  for (const e of EFFORTS) assert.deepEqual(parseEffort(e), { effort: e, error: null });
  for (const v of ["High", "ultra", "maximum", "vysoké", 3, true, ["low"]]) assert.match(String(parseEffort(v).error), /^Effort:/);
  assert.deepEqual(EFFORTS.map((e) => [EFFORT_INFO[e].label, EFFORT_INFO[e].bars]), [["low", 1], ["medium", 2], ["high", 3], ["xhigh", 4], ["max", 5]]);
  assert.equal(EFFORT_INFO.auto.label, "auto");
});

test("labels: short Czech hints for models, English effort, no one-off wording anywhere", () => {
  assert.equal(modelTag(null), null);
  assert.equal(modelTag("opus"), "●● Opus");
  assert.deepEqual(Object.values(MODEL_INFO).map((m) => m.hint), ["Vybere Claude", "Drobnosti", "Běžná práce", "Nejtěžší věci"]);
  assert.ok(![...Object.values(MODEL_INFO).map((m) => m.hint), MODEL_NOTE].some((t) => /jen jednou|nejdražší/.test(t)));
  assert.equal(MODEL_NOTE, "Platí pro práci, kterou Claude zadává. Hlavní relaci přepneš v terminálu příkazem /model.");
  assert.ok(isModel("opus") && !isModel("auto") && !isModel(null));
  assert.equal(settingsText(null, null), null);
  assert.equal(settingsText(null, null, true), "Auto · auto");
  assert.equal(settingsText("opus", "high"), "●● Opus · high");
  assert.equal(settingsText(null, "max"), "max");
  assert.equal(settingsText("fable", null, true), "◆ Fable · auto");
});

test("a session cannot smuggle a model: messages and items refuse the field", () => {
  assert.ok(validateMessage({ text: "Ahoj", model: "fable" }).errors.some((e) => e.path === "model"));
  assert.ok(validateMessage({ text: "Ahoj", effort: "max" }).errors.some((e) => e.path === "effort"));
  assert.ok(validateItem({ key: "k", kind: "todo", owner: "claude", title: "x", effort: "high" }, [], "2026-12-04").errors.some((e) => e.path.endsWith(".effort")));
  assert.ok(validateItem({ key: "k", kind: "todo", owner: "claude", title: "x", model: "opus" }, [], "2026-12-04").errors.some((e) => e.path.endsWith(".model")));
});

test("validateTodo: model only for a task for Claude; absent = keep (undefined)", () => {
  const areas: never[] = [];
  assert.equal(validateTodo({ title: "a", owner: "claude", model: "opus" }, areas, "2026-12-04").todo?.model, "opus");
  assert.equal(validateTodo({ title: "a", owner: "martin", model: "opus" }, areas, "2026-12-04").todo?.model, null);
  assert.equal(validateTodo({ title: "a", owner: "claude" }, areas, "2026-12-04").todo?.model, undefined);
  assert.equal(validateTodo({ title: "a", owner: "claude", model: null }, areas, "2026-12-04").todo?.model, null);
  assert.match(String(validateTodo({ title: "a", owner: "claude", model: "o3" }, areas, "2026-12-04").error), /Úkol: Model/);
  assert.equal(validateTodo({ title: "a", owner: "claude", effort: "high" }, areas, "2026-12-04").todo?.effort, "high");
  assert.equal(validateTodo({ title: "a", owner: "martin", effort: "high" }, areas, "2026-12-04").todo?.effort, null);
  assert.match(String(validateTodo({ title: "a", owner: "claude", effort: "turbo" }, areas, "2026-12-04").error), /Úkol: Effort/);
});

test("validateMail: an e-mail card needs recipient, subject and text; plain fields only", async () => {
  const { validateMail } = await import("../../src/lib/validate.ts");
  const errs: { path: string; message: string }[] = [];
  assert.deepEqual(validateMail({ od: "Martin", komu: "vedoucí oddílů", predmet: "Výlet", text: "Ahoj,\n\nv sobotu…", pocet: 42 }, errs, "mail"),
    { od: "Martin", komu: "vedoucí oddílů", predmet: "Výlet", text: "Ahoj,\n\nv sobotu…", pocet: 42 });
  assert.equal(errs.length, 0);
  for (const bad of [{ komu: "x", predmet: "y" }, { komu: "x", text: "z" }, { predmet: "y", text: "z" }, { komu: "x", predmet: "y", text: "z", html: "<b>" }, { komu: "x", predmet: "y", text: "z", pocet: 0 }, "x"]) {
    const e: { path: string; message: string }[] = [];
    validateMail(bad, e, "mail");
    assert.ok(e.length > 0, JSON.stringify(bad));
  }
});
