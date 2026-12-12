/** Wording of Claude limit events and the watcher's report checks. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { limitText } from "../../src/lib/limits.ts";
import { validateLimit, withoutRepeats, type LimitEvent } from "../../src/lib/data/limits.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const NOW = "2026-12-04T15:00:00.000Z"; // 16:00 in Prague

test("limitText: out with when it comes back, back, warning; resolved says so", () => {
  assert.equal(limitText({ kind: "exhausted", window: "five_hour", resetsAt: "2026-12-04T17:00:00.000Z" }, NOW), "Limit Claude vyčerpán (5 h) · obnoví se v 18:00");
  assert.match(limitText({ kind: "exhausted", window: "week", resetsAt: "2026-12-10T09:00:00.000Z" }, NOW), /^Limit Claude vyčerpán \(týden\) · obnoví se .*10:00$/);
  assert.equal(limitText({ kind: "exhausted", window: "five_hour", resetsAt: "2026-12-04T17:00:00.000Z", resolvedAt: NOW }, NOW), "Limit Claude vyčerpán (5 h) · už obnoven");
  assert.equal(limitText({ kind: "restored", window: "five_hour", resetsAt: null }, NOW), "Limit Claude obnoven (5 h)");
  assert.match(limitText({ kind: "warning", window: "week", resetsAt: null }, NOW), /^Limit Claude na 90 % \(týden\)$/);
  // a reset time already past is not promised again
  assert.equal(limitText({ kind: "exhausted", window: "five_hour", resetsAt: "2026-12-04T14:00:00.000Z" }, NOW), "Limit Claude vyčerpán (5 h)");
});

test("validateLimit: fixed kinds and windows, a reset time within a week, nothing else", () => {
  const now = Date.parse(NOW);
  assert.deepEqual(validateLimit({ kind: "exhausted", window: "five_hour", resets_at: "2026-12-04T17:00:00Z" }, now), { kind: "exhausted", window: "five_hour", resetsAt: "2026-12-04T17:00:00.000Z" });
  assert.deepEqual(validateLimit({ kind: "restored", window: "week" }, now), { kind: "restored", window: "week", resetsAt: null });
  for (const bad of [null, "x", [], { kind: "ok", window: "week" }, { kind: "exhausted", window: "day" }, { kind: "exhausted", window: "week", text: "Ahoj" },
    { kind: "exhausted", window: "week", resets_at: "2027-01-30T00:00:00Z" }, { kind: "exhausted", window: "week", resets_at: "2026-12-04T17:00:00" }, { kind: "exhausted", window: "week", resets_at: 5 }])
    assert.throws(() => validateLimit(bad, now), (e: unknown) => e instanceof KokpitError && e.status === 400, JSON.stringify(bad));
});

test("validateLimit: the reset time is kept in whole minutes (the sources differ by fractions of a second)", () => {
  const now = Date.parse("2026-12-10T13:16:00Z");
  for (const at of ["2026-12-10T15:10:00.475718+00:00", "2026-12-10T15:09:59.912Z", "2026-12-10T15:10:00Z", "2026-12-10T16:10:29+01:00"])
    assert.equal(validateLimit({ kind: "exhausted", window: "five_hour", resets_at: at }, now).resetsAt, "2026-12-10T15:10:00.000Z", at);
});

test("withoutRepeats: one line per limit window; another window, another kind and a later limit stay", () => {
  const e = (kind: LimitEvent["kind"], window: LimitEvent["window"], resetsAt: string | null, id: string): LimitEvent => ({ id, kind, window, resetsAt, createdAt: "2026-12-10T13:16:00.000Z", resolvedAt: null });
  const out = withoutRepeats([
    e("exhausted", "five_hour", "2026-12-10T15:10:00.475Z", "a"), e("exhausted", "five_hour", "2026-12-10T15:10:00.000Z", "b"),
    e("exhausted", "five_hour", "2026-12-10T15:09:59.731Z", "c"), e("warning", "five_hour", "2026-12-10T15:10:00.100Z", "d"),
    e("exhausted", "week", "2026-12-10T15:10:00.000Z", "e"), e("restored", "five_hour", null, "f"),
    e("exhausted", "five_hour", "2026-12-10T20:10:00.000Z", "g"), e("restored", "five_hour", null, "h"), e("exhausted", "five_hour", null, "i"),
  ]);
  assert.deepEqual(out.map((x) => x.id), ["a", "d", "e", "f", "g", "h", "i"]);
});
