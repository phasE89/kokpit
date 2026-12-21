import { test } from "node:test";
import assert from "node:assert/strict";
import { knownAccounts, otherView, planName, resetText, toClaudeUsage, toOthers, usageTable, usageTone, usageView, validateUsage, windowLabel, type ClaudeUsage } from "../../src/lib/usage.ts";

/** Dates and times carry non-breaking spaces; the tests read them as plain ones. */
const sp = (s: string | null | undefined) => (s ?? "").replace(/\u00a0/g, " ");
const NOW = Date.parse("2026-12-03T21:40:00Z"); // čt 3. 12. 22:40 v Praze
const iso = (ms: number) => new Date(ms).toISOString();
const good = {
  five_hour: { used_pct: 52.8, resets_at: "2026-12-03T22:40:00.042245+00:00" },
  week: { used_pct: 18, resets_at: "2026-12-10T09:00:00.042278+00:00" },
  account: "fe9829ab",
  measured_at: iso(NOW - 30_000),
  source: "usage",
};

test("usage: a good figure passes, times normalised, percent to one decimal", () => {
  const { usage, errors } = validateUsage(good, NOW);
  assert.deepEqual(errors, []);
  assert.equal(usage!.five_hour!.used_pct, 52.8);
  assert.equal(usage!.five_hour!.resets_at, "2026-12-03T22:40:00.042Z");
  assert.equal(usage!.week!.resets_at, "2026-12-10T09:00:00.042Z");
  assert.equal(usage!.account, "fe9829ab");
  assert.equal(usage!.source, "usage");
});

test("usage: one limit is enough, none is not; unknown fields are refused", () => {
  assert.deepEqual(validateUsage({ ...good, five_hour: null }, NOW).errors, []);
  assert.ok(validateUsage({ ...good, five_hour: null, week: undefined }, NOW).errors.length);
  // e-mail: only as its own field (the signed-in account, on Martin's explicit wish 4. 12. 2026), never anything else
  assert.ok(validateUsage({ ...good, mail: "martin@example.cz" }, NOW).errors.some((e) => e.path === "mail"));
  assert.ok(validateUsage({ ...good, week: { used_pct: 3, resets_at: null, token: "x" } }, NOW).errors.some((e) => e.path === "week.token"));
  assert.ok(validateUsage([good], NOW).errors.length);
  assert.ok(validateUsage(null, NOW).errors.length);
});

test("usage: account only as a short fingerprint, never an e-mail", () => {
  for (const account of ["martin@example.cz", "FE9829AB", "abc", "a".repeat(17), 12345678]) {
    assert.ok(validateUsage({ ...good, account }, NOW).errors.some((e) => e.path === "account"), String(account));
  }
  assert.deepEqual(validateUsage({ ...good, account: null }, NOW).errors, []);
});

test("usage: percent, reset and measurement time within sane bounds", () => {
  for (const used_pct of [-1, 1001, Number.NaN, "42", null]) {
    assert.ok(validateUsage({ ...good, week: { used_pct, resets_at: null } }, NOW).errors.length, String(used_pct));
  }
  assert.ok(validateUsage({ ...good, week: { used_pct: 5, resets_at: iso(NOW + 9 * 86_400_000) } }, NOW).errors.length);
  assert.ok(validateUsage({ ...good, week: { used_pct: 5, resets_at: "2026-12-10" } }, NOW).errors.length, "no time zone");
  assert.ok(validateUsage({ ...good, measured_at: iso(NOW + 10 * 60_000) }, NOW).errors.length);
  assert.ok(validateUsage({ ...good, measured_at: iso(NOW - 3 * 86_400_000) }, NOW).errors.length);
  assert.ok(validateUsage({ ...good, source: "web" }, NOW).errors.length);
  // a little ahead (clock skew) is moved to now
  assert.equal(validateUsage({ ...good, measured_at: iso(NOW + 60_000) }, NOW).usage!.measured_at, iso(NOW));
});

test("usage: remembered accounts keep their order, at most four", () => {
  assert.deepEqual(knownAccounts(null, "aaaaaaaa"), ["aaaaaaaa"]);
  assert.deepEqual(knownAccounts(["aaaaaaaa"], "bbbbbbbb"), ["aaaaaaaa", "bbbbbbbb"]);
  assert.deepEqual(knownAccounts(["aaaaaaaa", "bbbbbbbb"], "aaaaaaaa"), ["aaaaaaaa", "bbbbbbbb"]);
  assert.deepEqual(knownAccounts(["11111111", "22222222", "33333333", "44444444"], "55555555"), ["22222222", "33333333", "44444444", "55555555"]);
  assert.deepEqual(knownAccounts(["x", 5, "aaaaaaaa"], null), ["aaaaaaaa"]);
});

test("usage: the stored row becomes the page's figure with the account number", () => {
  const u = toClaudeUsage({ ...good, five_hour: { used_pct: 42, resets_at: null }, received_at: iso(NOW), accounts: ["11111111", "fe9829ab"] });
  assert.deepEqual(u, { fiveHour: { usedPct: 42, resetsAt: null }, week: { usedPct: 18, resetsAt: good.week.resets_at }, account: 2, accounts: 2, measuredAt: good.measured_at, email: null, limits: [], others: [] });
  assert.equal(toClaudeUsage(null), null);
  assert.equal(toClaudeUsage({ measured_at: iso(NOW) }), null);
});

test("usage: tone from 80 % amber, from 95 % red", () => {
  assert.equal(usageTone(79.4), "ok");
  assert.equal(usageTone(80), "warn");
  assert.equal(usageTone(94.9), "warn");
  assert.equal(usageTone(95), "bad");
  assert.equal(usageTone(120), "bad");
});

test("usage: reset in Prague time — today, tomorrow, the weekday, later", () => {
  const now = iso(NOW);
  assert.equal(sp(resetText("2026-12-03T22:40:00Z", now)), "v 23:40");
  assert.equal(sp(resetText("2026-12-04T00:30:00Z", now)), "zítra v 1:30");
  assert.equal(sp(resetText("2026-12-09T09:00:00Z", now)), "ve středu v 10:00");
  // a week away the weekday would read as today's: the date instead
  assert.equal(sp(resetText("2026-12-10T09:00:00Z", now)), "čt 10. 12. v 10:00");
  assert.equal(sp(resetText("2026-12-07T09:00:00Z", now)), "v pondělí v 10:00");
  assert.equal(sp(resetText("2026-12-12T09:00:00Z", now)), "so 12. 12. v 10:00");
});

const U = (o: Partial<ClaudeUsage> = {}): ClaudeUsage => ({
  fiveHour: { usedPct: 42.4, resetsAt: "2026-12-03T22:40:00Z" }, week: { usedPct: 83, resetsAt: "2026-12-10T09:00:00Z" },
  account: 1, accounts: 1, measuredAt: iso(NOW - 3 * 60_000), email: null, limits: [], others: [], ...o,
});

test("usage view: two lines, tones, reset words, fresh = no 'před'", () => {
  const v = usageView(U(), iso(NOW));
  assert.deepEqual(v.lines.map((l) => [l.label, l.pct, l.tone, l.fill]), [["5 h", 42, "ok", 42], ["týden", 83, "warn", 83]]);
  assert.equal(sp(v.lines[0].reset), "obnoví se v 23:40");
  assert.equal(sp(v.lines[1].reset), "obnoví se čt 10. 12. v 10:00");
  assert.equal(v.stale, false);
  assert.equal(v.ago, null);
  assert.equal(v.account, null);
  assert.match(sp(v.title), /5hodinový limit: 42 % · obnoví se v 23:40/);
});

test("usage view: older than 20 minutes is stale with 'před N min'; a second account is named", () => {
  const v = usageView(U({ measuredAt: iso(NOW - 35 * 60_000), account: 2, accounts: 2 }), iso(NOW));
  assert.equal(v.stale, true);
  assert.equal(sp(v.ago), "před 35 min");
  assert.equal(v.account, "účet 2");
  assert.equal(usageView(U({ measuredAt: iso(NOW - 19 * 60_000) }), iso(NOW)).stale, false);
});

test("usage view: a window that started again after the measurement shows no old percent; bars stay within 0–100", () => {
  const v = usageView(U({ fiveHour: { usedPct: 97, resetsAt: iso(NOW - 60_000) }, week: { usedPct: 130, resetsAt: null } }), iso(NOW));
  assert.equal(v.lines[0].pct, null);
  assert.equal(v.lines[0].fill, 0);
  assert.match(v.lines[0].reset!, /^obnovilo se/);
  assert.equal(v.lines[1].fill, 100);
  assert.equal(v.lines[1].tone, "bad");
  assert.equal(v.lines[1].reset, null);
  assert.equal(usageView(U({ fiveHour: null }), iso(NOW)).lines.length, 1);
});

test("untilText: until when the window counts, short (above the bar on the right)", async () => {
  const { untilText } = await import("../../src/lib/usage.ts");
  const now = "2026-12-04T18:30:00Z"; // Friday 19:30 Prague
  assert.equal(untilText("2026-12-04T21:00:00Z", now), "do 22:00");
  assert.equal(untilText("2026-12-05T00:30:00Z", now), "do zítra 1:30");
  assert.equal(untilText("2026-12-10T09:00:00Z", now), "do čt 10:00");
  assert.equal(untilText("2026-12-17T09:00:00Z", now), "do 17. 12.");
});

test("usage e-mail: the signed-in account's address is stored with the figure and shown to the owner; junk refused", () => {
  const ok = validateUsage({ ...good, email: "martin@example.cz" }, NOW);
  assert.equal(ok.usage?.email, "martin@example.cz");
  assert.ok(validateUsage({ ...good, email: "ne-e-mail" }, NOW).errors.some((e) => e.path === "email"));
  assert.ok(validateUsage({ ...good, email: `${"a".repeat(250)}@x.cz` }, NOW).errors.some((e) => e.path === "email"));
  assert.equal(toClaudeUsage({ ...ok.usage, received_at: NOW_ISO(), accounts: [] })?.email, "martin@example.cz");
  assert.equal(toClaudeUsage({ ...validateUsage(good, NOW).usage, received_at: NOW_ISO(), accounts: [] })?.email, null);
});
const NOW_ISO = () => new Date(NOW).toISOString();

// --- per-model limits (claude.ai's usage page) -------------------------------------------------------------------
const fable = { group: "weekly", label: "Fable", used_pct: 8.3, resets_at: "2026-12-10T09:00:00.966743+00:00", active: true };
const allWeek = { group: "weekly", label: null, used_pct: 18, resets_at: "2026-12-10T09:00:00Z", active: false };

test("usage limits: a good list is stored (times normalised); none or an empty list stores nothing", () => {
  const { usage, errors } = validateUsage({ ...good, limits: [allWeek, fable, { group: "five_hour", used_pct: 100 }] }, NOW);
  assert.deepEqual(errors, []);
  assert.deepEqual(usage!.limits, [
    { ...allWeek, resets_at: "2026-12-10T09:00:00.000Z" },
    { ...fable, resets_at: "2026-12-10T09:00:00.966Z" },
    { group: "five_hour", label: null, used_pct: 100, resets_at: null, active: false },
  ]);
  assert.equal("limits" in validateUsage(good, NOW).usage!, false); // an older client: nothing new stored
  assert.equal("limits" in validateUsage({ ...good, limits: [] }, NOW).usage!, false);
  assert.deepEqual(validateUsage({ ...good, limits: null }, NOW).errors, []);
});

test("usage limits: strict — bad shapes, unknown keys, too many, long or unprintable labels are refused", () => {
  const bad = (limits: unknown) => validateUsage({ ...good, limits }, NOW).errors.map((e) => e.path);
  assert.deepEqual(bad({ weekly: 3 }), ["limits"]);
  assert.deepEqual(bad(Array.from({ length: 13 }, () => allWeek)), ["limits"]);
  assert.deepEqual(bad(["x"]), ["limits.0"]);
  assert.deepEqual(bad([{ ...fable, token: "kk_x" }]), ["limits.0.token"]);
  assert.deepEqual(bad([{ ...fable, scope: { model: "Fable" } }]), ["limits.0.scope"]);
  for (const group of ["Weekly", "", "a".repeat(25), "week ly", 5, null]) assert.deepEqual(bad([{ ...fable, group }]), ["limits.0.group"], String(group));
  for (const label of ["", " Fable", "Fable ", "a".repeat(41), "Fa\nble", "Fa\u200bble", "<b>\u0007</b>", 5, true]) {
    assert.deepEqual(bad([{ ...fable, label }]), ["limits.0.label"], JSON.stringify(label));
  }
  assert.deepEqual(bad([{ ...fable, label: "é".repeat(40) }]), []); // characters, not bytes
  assert.deepEqual(bad([{ ...fable, label: "<img src=x onerror=alert(1)>" }]), []); // plain text: React renders it as text
  for (const used_pct of [-1, 100.1, Number.NaN, "9", null, undefined]) assert.deepEqual(bad([{ ...fable, used_pct }]), ["limits.0.used_pct"], String(used_pct));
  assert.deepEqual(bad([{ ...fable, resets_at: iso(NOW + 36 * 86_400_000) }]), ["limits.0.resets_at"]);
  assert.deepEqual(bad([{ ...fable, resets_at: iso(NOW + 30 * 86_400_000) }]), []);
  assert.deepEqual(bad([{ ...fable, resets_at: "2026-12-10" }]), ["limits.0.resets_at"]);
  assert.deepEqual(bad([{ ...fable, active: "yes" }]), ["limits.0.active"]);
  // one bad entry refuses the whole figure (nothing half-written)
  assert.equal(validateUsage({ ...good, limits: [fable, { ...fable, used_pct: 300 }] }, NOW).usage, null);
});

test("usage limits: the stored row carries them to the page; an older row has none; junk in the row is dropped", () => {
  const stored = { ...validateUsage({ ...good, limits: [allWeek, fable] }, NOW).usage, received_at: NOW_ISO(), accounts: [] };
  assert.deepEqual(toClaudeUsage(stored)!.limits, [
    { group: "weekly", label: null, usedPct: 18, resetsAt: "2026-12-10T09:00:00.000Z", active: false },
    { group: "weekly", label: "Fable", usedPct: 8.3, resetsAt: "2026-12-10T09:00:00.966Z", active: true },
  ]);
  assert.deepEqual(toClaudeUsage({ ...good, received_at: NOW_ISO(), accounts: [] })!.limits, []);
  assert.deepEqual(toClaudeUsage({ ...good, limits: [5, { group: "X!", used_pct: 3 }, { group: "weekly", used_pct: "3" }, { group: "weekly", label: 7, used_pct: 3 }] })!.limits, []);
});

test("usage view: the detail lists 5 h, the week for all models, then each model; the all-models limit is not repeated", () => {
  const lim = (o: Partial<ClaudeUsage["limits"][number]>) => ({ group: "weekly", label: null, usedPct: 18, resetsAt: "2026-12-10T09:00:00Z", active: false, ...o });
  const v = usageView(U({ limits: [lim({}), lim({ label: "Fable", usedPct: 100, active: true }), lim({ label: "Opus", usedPct: 81.2 }), lim({ group: "monthly_x", label: null, usedPct: 3, resetsAt: null })] }), iso(NOW));
  assert.deepEqual(v.rows.map((r) => [sp(r.label), sp(r.value), r.tone]), [
    ["5 h", "42 %", "ok"], ["Týden · všechny modely", "83 %", "warn"], ["Týden · Fable", "vyčerpáno", "bad"], ["Týden · Opus", "81 %", "warn"], ["monthly x · všechny modely", "3 %", "ok"],
  ]);
  assert.equal(sp(v.rows[2].reset), "obnoví se čt 10. 12. v 10:00");
  assert.equal(v.rows[4].reset, null);
  assert.match(sp(v.title), /Týden · Fable: vyčerpáno/);
  assert.equal(sp(v.measured), "Změřeno před 3 min");
  // the collapsed meter stays two lines
  assert.deepEqual(v.lines.map((l) => l.key), ["five_hour", "week"]);
  // without a top-level 5 h figure, a 5-hour limit of all models takes its row
  const w = usageView(U({ fiveHour: null, limits: [lim({ group: "session", usedPct: 12, resetsAt: null })] }), iso(NOW));
  assert.deepEqual(w.rows.map((r) => sp(r.label)), ["5 h · všechny modely", "Týden · všechny modely"]);
  assert.deepEqual(usageView(U(), iso(NOW)).rows.map((r) => sp(r.label)), ["5 h", "Týden · všechny modely"]);
});

test("usage view: the account is its e-mail when known, else 'účet 2' after a switch", () => {
  assert.equal(usageView(U({ email: "martin@example.cz", account: 2, accounts: 2 }), iso(NOW)).account, "martin@example.cz");
  assert.equal(usageView(U({ email: "martin@example.cz" }), iso(NOW)).account, "martin@example.cz");
  assert.equal(usageView(U({ account: 2, accounts: 2 }), iso(NOW)).account, "účet 2");
  assert.equal(usageView(U(), iso(NOW)).account, null);
  assert.match(usageView(U({ email: "martin@example.cz" }), iso(NOW)).title, /martin@example\.cz$/);
});

// ---- other tools (Codex, Gemini CLI) beside Claude ----
const codex = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  tool: "codex", plan: "prolite", windows: [{ minutes: 10080, used_pct: 2, resets_at: "2026-12-09T12:00:00Z" }],
  resets_free: 1, measured_at: iso(NOW - 60_000), ...o,
});

test("usage others: a good Codex figure is stored with the Claude one; none stores nothing", () => {
  const r = validateUsage({ ...good, others: [codex()] }, NOW);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.usage?.others, [{ tool: "codex", plan: "prolite", windows: [{ minutes: 10080, used_pct: 2, resets_at: "2026-12-09T12:00:00.000Z" }], resets_free: 1, measured_at: iso(NOW - 60_000) }]);
  assert.equal(validateUsage({ ...good, others: [] }, NOW).usage?.others, undefined);
  assert.equal(validateUsage(good, NOW).usage?.others, undefined);
});

test("usage others: strict — unknown tool, a tool twice, bad windows, unknown keys, a bad plan are refused", () => {
  const bad = (others: unknown) => validateUsage({ ...good, others }, NOW).usage;
  assert.equal(bad([codex({ tool: "copilot" })]), null);
  assert.equal(bad([codex(), codex()]), null);
  assert.equal(bad([codex({ windows: [] })]), null);
  assert.equal(bad([codex({ windows: [{ minutes: 0, used_pct: 2, resets_at: null }] })]), null);
  assert.equal(bad([codex({ windows: [{ minutes: 300, used_pct: -1, resets_at: null }] })]), null);
  assert.equal(bad([codex({ windows: [{ minutes: 300, used_pct: 1, resets_at: "2027-03-01T00:00:00Z" }] })]), null);
  assert.equal(bad([codex({ windows: [{ minutes: 300, used_pct: 1, resets_at: null, x: 1 }] })]), null);
  assert.equal(bad([codex({ extra: true })]), null);
  assert.equal(bad([codex({ plan: "<b>pro</b>" })]), null);
  assert.equal(bad([codex({ resets_free: 1.5 })]), null);
  assert.equal(bad([codex({ measured_at: iso(NOW - 3 * 86_400_000) })]), null);
  assert.equal(bad({ codex: 1 }), null);
  assert.notEqual(bad([codex({ plan: null, resets_free: undefined, windows: [{ minutes: null, used_pct: 0, resets_at: null }] })]), null);
});

test("usage others: the stored row becomes the page's, in a fixed order; junk is left out", () => {
  const gem = { tool: "gemini", plan: null, windows: [{ minutes: 1440, used_pct: 26, resets_at: null }], measured_at: iso(NOW) };
  const list = toOthers([gem, codex(), { tool: "codex" }, "x", { tool: "other", windows: [], measured_at: iso(NOW) }]);
  assert.deepEqual(list.map((o) => o.tool), ["codex", "gemini"]);
  assert.equal(list[0].resetsFree, 1);
  assert.equal(list[1].resetsFree, 0);
  assert.deepEqual(toOthers(undefined), []);
  assert.deepEqual(toOthers([{ tool: "codex", windows: [{ used_pct: "x" }], measured_at: iso(NOW) }]), []);
  assert.deepEqual(toClaudeUsage({ ...good, measured_at: iso(NOW), others: [codex()] })?.others.map((o) => o.tool), ["codex"]);
});

test("usage others view: name, readable plan, window names, shortest first, stale on its own", () => {
  assert.equal(planName("prolite"), "Pro Lite");
  assert.equal(planName("some_plan"), "Some Plan");
  assert.equal(planName(null), null);
  assert.equal(sp(windowLabel(300)), "5 h");
  assert.equal(windowLabel(10080), "týden");
  assert.equal(windowLabel(1440), "den");
  assert.equal(windowLabel(null), "limit");
  const [o] = toOthers([codex({ windows: [{ minutes: 10080, used_pct: 2, resets_at: "2026-12-09T12:00:00Z" }, { minutes: 300, used_pct: 96.4, resets_at: "2026-12-03T23:00:00Z" }] })]);
  const v = otherView(o, iso(NOW));
  assert.equal(v.name, "Codex");
  assert.equal(v.plan, "Pro Lite");
  assert.deepEqual(v.lines.map((l) => [sp(l.label), l.pct, l.tone]), [["5 h", 96, "bad"], ["týden", 2, "ok"]]);
  assert.equal(sp(v.lines[0].until), "do zítra 0:00");
  assert.equal(v.stale, false);
  assert.equal(v.resetsFree, 1);
  assert.match(v.title, /Codex · 5hodinový limit: 96/);
  const old = otherView({ ...o, measuredAt: iso(NOW - 45 * 60_000) }, iso(NOW));
  assert.equal(old.stale, true);
  assert.equal(sp(old.ago), "před 45 min");
});

test("usage table: three rows — Claude, Codex, Gemini (Antigravity's own group only); columns by window length", () => {
  const week = "2026-12-09T12:00:00Z";
  const others = toOthers([
    { tool: "antigravity", plan: null, measured_at: iso(NOW - 60_000), windows: [
      { group: "Claude/GPT", minutes: 300, used_pct: 10, resets_at: null }, { group: "Claude/GPT", minutes: 10080, used_pct: 74, resets_at: week },
      { group: "Gemini", minutes: 10080, used_pct: 61, resets_at: week }, { group: "Gemini", minutes: 300, used_pct: 100, resets_at: "2026-12-03T22:10:00Z" },
    ] },
    codex(),
  ]);
  const rows = usageTable(U({ others }), iso(NOW));
  assert.deepEqual(rows.map((r) => `${r.name} ${r.five?.pct ?? "–"} ${r.week?.pct ?? "–"}`), ["Claude 42 83", "Codex – 2", "Gemini 100 61"]);
  assert.ok(rows[2].five?.tone === "bad" && sp(rows[2].five.back) === "23:10" && rows[2].max === 100);
  assert.ok(rows[0].week?.tone === "warn" && rows[0].week.back === null);
  // the detail too shows only Gemini's own windows: Claude/GPT inside Antigravity would put "Claude" there twice
  const v = otherView(others[1], iso(NOW));
  assert.equal(v.name, "Gemini");
  assert.deepEqual(v.rows.map((r) => r.label), ["5hodinový limit", "Týdenní limit"]);
  // a tool whose groups are all foreign keeps them, named with where they are counted
  const only = otherView(toOthers([{ tool: "antigravity", plan: null, measured_at: iso(NOW), windows: [{ group: "Claude/GPT", minutes: 300, used_pct: 1, resets_at: null }] }])[0], iso(NOW));
  assert.deepEqual(only.rows.map((r) => r.label), ["Claude/GPT v Antigravity · 5hodinový limit"]);
});

test("usage any combination: only other tools (no Claude on that computer) pass, reach the page and make a table without Claude", () => {
  const r = validateUsage({ measured_at: iso(NOW), others: [codex()] }, NOW);
  assert.deepEqual(r.errors, []);
  assert.equal(r.usage?.five_hour, null);
  assert.equal(validateUsage({ measured_at: iso(NOW) }, NOW).usage, null); // nothing at all stays refused
  const u = toClaudeUsage({ five_hour: null, week: null, account: null, measured_at: iso(NOW), others: [codex()] });
  assert.ok(u);
  assert.deepEqual(usageTable(u, iso(NOW)).map((x) => x.name), ["Codex"]);
  assert.equal(toClaudeUsage({ five_hour: null, week: null, measured_at: iso(NOW) }), null);
});
