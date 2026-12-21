/**
 * Claude usage (POST/GET /api/v1/usage): any project's token writes the one shared figure, the newest measurement
 * wins, bad input changes nothing, no token = 401; the first load carries it with the account as a number.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A = "";
let B = "";
let n = 0;
const call = async (token: string | null, method: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1/usage`, {
    method, headers: { "x-real-ip": `10.80.0.${++n % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const at = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const fig = (o: Record<string, unknown> = {}) => ({
  five_hour: { used_pct: 42, resets_at: new Date(Date.now() + 3_600_000).toISOString() },
  week: { used_pct: 61, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
  account: "aaaa1111", measured_at: at(1), source: "usage", ...o,
});

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  await sql`update settings set claude_usage = null where id = 1`;
  const mk = async (slug: string) => (await createProject(sql, { slug, name: `Projekt ${slug}`, color: "#225566", color2: null, description: "", areas: [], links: [] }, null)).token;
  A = await mk("lambda");
  B = await mk("mu");
});
after(async () => {
  await sql`update settings set claude_usage = null where id = 1`;
  await sql.end();
});

test("usage: nothing yet → GET null, first load without a figure", async () => {
  assert.deepEqual((await call(A, "GET")).json, { usage: null });
  assert.equal((await loadDashboard(sql)).usage, null);
});

test("usage: no or wrong token → 401, nothing written", async () => {
  assert.equal((await call(null, "POST", fig())).status, 401);
  assert.equal((await call("kk_nesedi", "POST", fig())).status, 401);
  const [r] = await sql`select claude_usage from settings where id = 1`;
  assert.equal(r.claude_usage, null);
});

test("usage: any project's token writes the shared figure; the first load has it", async () => {
  const r = await call(A, "POST", fig());
  assert.equal(r.status, 200);
  assert.equal(r.json.stored, true);
  const g = (await call(B, "GET")).json.usage;
  assert.equal(g.five_hour.used_pct, 42);
  assert.equal(g.week.used_pct, 61);
  assert.equal(g.account, "aaaa1111");
  assert.equal("accounts" in g, false);
  const d = await loadDashboard(sql);
  assert.equal(d.usage!.fiveHour!.usedPct, 42);
  assert.equal(d.usage!.account, 1);
  assert.equal(d.usage!.accounts, 1);
});

test("usage: an older measurement never overwrites a newer one", async () => {
  const r = await call(B, "POST", fig({ measured_at: at(10), week: { used_pct: 5, resets_at: null } }));
  assert.equal(r.status, 200);
  assert.equal(r.json.stored, false);
  assert.equal((await call(A, "GET")).json.usage.week.used_pct, 61);
});

test("usage: bad input → 400 with the field, nothing changes (no e-mail, no extra fields)", async () => {
  for (const bad of [fig({ account: "martin@example.cz" }), fig({ token: "kk_x" }), fig({ five_hour: null, week: null }), fig({ measured_at: "včera" }), [fig()]]) {
    const r = await call(A, "POST", bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.json.error.code, "invalid_usage");
  }
  assert.equal((await call(A, "GET")).json.usage.account, "aaaa1111");
});

test("usage: another account is told apart by its number", async () => {
  assert.equal((await call(B, "POST", fig({ account: "bbbb2222", measured_at: at(0), week: { used_pct: 7, resets_at: null } }))).json.stored, true);
  const d = await loadDashboard(sql);
  assert.equal(d.usage!.account, 2);
  assert.equal(d.usage!.accounts, 2);
  assert.equal(d.usage!.week!.usedPct, 7);
  const [r] = await sql`select claude_usage from settings where id = 1`;
  assert.deepEqual(r.claude_usage.accounts, ["aaaa1111", "bbbb2222"]);
});

test("usage: the signed-in account's e-mail goes only to the owner's page, never back to a project's token", async () => {
  assert.equal((await call(A, "POST", fig({ email: "martin@example.cz", measured_at: at(0) }))).status, 200);
  const g = (await call(B, "GET")).json.usage;
  assert.equal("email" in g, false);
  assert.equal(JSON.stringify(g).includes("@"), false);
  assert.equal((await loadDashboard(sql)).usage?.email, "martin@example.cz");
  // the next figure without it (another account, an older client) drops it
  assert.equal((await call(A, "POST", fig({ measured_at: new Date().toISOString() }))).status, 200);
  assert.equal((await loadDashboard(sql)).usage?.email, null);
});

test("usage: per-model limits ride along, are checked strictly and reach the page; an older client's figure has none", async () => {
  const limits = [
    { group: "weekly", label: null, used_pct: 6, resets_at: new Date(Date.now() + 6 * 86_400_000).toISOString(), active: false },
    { group: "weekly", label: "Fable", used_pct: 8.3, resets_at: new Date(Date.now() + 6 * 86_400_000).toISOString(), active: true },
  ];
  const r = await call(A, "POST", fig({ limits, email: "martin@example.cz", measured_at: new Date().toISOString() }));
  assert.equal(r.status, 200);
  assert.equal(r.json.stored, true);
  const d = await loadDashboard(sql);
  assert.deepEqual(d.usage!.limits.map((l) => [l.label, l.usedPct, l.active]), [[null, 6, false], ["Fable", 8.3, true]]);
  // a project's token reads the limits back, still never the e-mail
  const g = (await call(B, "GET")).json.usage;
  assert.equal(g.limits[1].label, "Fable");
  assert.equal(JSON.stringify(g).includes("@"), false);
  // bad lists → 400 with the field, the stored figure stays
  const later = () => new Date(Date.now() + 1000).toISOString();
  for (const [bad, path] of [
    [Array.from({ length: 13 }, () => limits[0]), "limits"],
    [[{ ...limits[1], label: "x".repeat(41) }], "limits.0.label"],
    [[{ ...limits[1], used_pct: 101 }], "limits.0.used_pct"],
    [[{ ...limits[1], scope: "Fable" }], "limits.0.scope"],
    [{ weekly: 3 }, "limits"],
  ] as const) {
    const res = await call(A, "POST", fig({ limits: bad, measured_at: later() }));
    assert.equal(res.status, 400, path);
    assert.equal(res.json.error.code, "invalid_usage");
    assert.ok(JSON.stringify(res.json.error).includes(path), path);
  }
  assert.equal((await loadDashboard(sql)).usage!.limits.length, 2);
  // an older client (no limits) sends a figure for the same account: the per-model rows measured a moment ago stay
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal((await call(A, "POST", fig({ measured_at: new Date().toISOString() }))).json.stored, true);
  assert.equal((await loadDashboard(sql)).usage!.limits.length, 2);
  // … but not for ever, and not for another account
  await sql`update settings set claude_usage = jsonb_set(claude_usage, '{limits_at}', to_jsonb(${new Date(Date.now() - 61 * 60_000).toISOString()}::text)) where id = 1`;
  assert.equal((await call(A, "POST", fig({ measured_at: new Date().toISOString() }))).json.stored, true);
  assert.deepEqual((await loadDashboard(sql)).usage!.limits, []);
  assert.equal((await call(A, "POST", fig({ limits, measured_at: new Date().toISOString() }))).json.stored, true);
  assert.equal((await call(A, "POST", fig({ account: "cccc3333", measured_at: new Date().toISOString() }))).json.stored, true);
  assert.deepEqual((await loadDashboard(sql)).usage!.limits, []);
});

test("usage others: Codex rides with Claude's figure, reaches the page, stays while a figure without it comes, goes after a day", async () => {
  await sql`update settings set claude_usage = null where id = 1`;
  const codex = { tool: "codex", plan: "prolite", windows: [{ minutes: 10080, used_pct: 2, resets_at: new Date(Date.now() + 6 * 86_400_000).toISOString() }], resets_free: 1, measured_at: at(1) };
  const r = await call(A, "POST", fig({ others: [codex], measured_at: at(1) }));
  assert.equal(r.status, 200);
  let d = await loadDashboard(sql);
  assert.deepEqual(d.usage!.others.map((o) => [o.tool, o.plan, o.windows[0].usedPct, o.resetsFree]), [["codex", "prolite", 2, 1]]);
  // a project's token reads it back too (nothing private in it)
  assert.equal((await call(B, "GET")).json.usage.others[0].tool, "codex");
  // a figure without Codex (it was not measured this time): the last Codex figure stays
  assert.equal((await call(A, "POST", fig({ measured_at: new Date().toISOString() }))).json.stored, true);
  d = await loadDashboard(sql);
  assert.equal(d.usage!.others.length, 1);
  // a bad Codex figure → 400 with its field, nothing changes
  const bad = await call(A, "POST", fig({ others: [{ ...codex, tool: "copilot" }], measured_at: new Date(Date.now() + 1000).toISOString() }));
  assert.equal(bad.status, 400);
  assert.ok(JSON.stringify(bad.json.error).includes("others.0.tool"));
  // a Codex figure older than a day goes with the next Claude figure
  await sql`update settings set claude_usage = jsonb_set(claude_usage, '{others,0,measured_at}', to_jsonb(${at(25 * 60)}::text)) where id = 1`;
  await new Promise((ok) => setTimeout(ok, 1100));
  assert.equal((await call(A, "POST", fig({ measured_at: new Date().toISOString() }))).json.stored, true);
  d = await loadDashboard(sql);
  assert.deepEqual(d.usage!.others, []);
});

test("usage any combination: a computer without Claude sends only other tools — Claude's stored figure stays, the tools join it", async () => {
  await sql`update settings set claude_usage = null where id = 1`;
  const codex = { tool: "codex", plan: null, windows: [{ minutes: 10080, used_pct: 7, resets_at: null }], measured_at: at(0) };
  // nothing stored yet: the tools alone make a figure
  assert.equal((await call(A, "POST", { measured_at: at(0), others: [codex] })).status, 200);
  let d = await loadDashboard(sql);
  assert.equal(d.usage!.fiveHour, null);
  assert.deepEqual(d.usage!.others.map((o) => o.tool), ["codex"]);
  // Claude's figure from another computer, then the tools-only one again: both stay
  assert.equal((await call(A, "POST", fig({ measured_at: at(0) }))).status, 200);
  const agy = { tool: "antigravity", plan: null, windows: [{ group: "Gemini", minutes: 300, used_pct: 3, resets_at: null }], measured_at: at(0) };
  assert.equal((await call(B, "POST", { measured_at: at(0), others: [agy] })).status, 200);
  d = await loadDashboard(sql);
  assert.equal(d.usage!.fiveHour!.usedPct, 42);
  assert.deepEqual(d.usage!.others.map((o) => o.tool), ["codex", "antigravity"]);
  // a body with nothing at all is still refused
  assert.equal((await call(A, "POST", { measured_at: at(0) })).status, 400);
});
