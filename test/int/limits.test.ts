/**
 * POST /api/v1/limit: any project's token reports a Claude limit that ran out / came back; a repeat (second watcher,
 * restart) is not stored again; "restored" only after "exhausted"; warnings only shown when switched on; no text.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { recentLimits, setLimitWarn } from "../../src/lib/data/limits.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: string, B: string;
let n = 0;
const post = async (tok: string | null, body: unknown) => {
  const r = await fetch(`${BASE}/api/v1/limit`, {
    method: "POST", headers: { "x-real-ip": `10.82.0.${++n % 250}`, ...(tok ? { authorization: `Bearer ${tok}` } : {}), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const inAnHour = new Date(Date.now() + 3600_000).toISOString();

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  await sql`delete from limit_events`;
  await setLimitWarn(sql, false);
  A = (await createProject(sql, { slug: "pi", name: "Projekt Pí", color: "#225566", color2: null, description: "", areas: [], links: [] }, null)).token;
  B = (await createProject(sql, { slug: "rho", name: "Projekt Ró", color: "#665522", color2: null, description: "", areas: [], links: [] }, null)).token;
});
after(async () => { await sql`delete from limit_events`; await sql.end(); });

test("one event per window: two watchers / a restart report the same, stored once; restored resolves it", async () => {
  assert.equal((await post(null, { kind: "exhausted", window: "five_hour", resets_at: inAnHour })).status, 401);
  assert.deepEqual((await post(A, { kind: "exhausted", window: "five_hour", resets_at: inAnHour })).json, { stored: true });
  assert.deepEqual((await post(B, { kind: "exhausted", window: "five_hour", resets_at: inAnHour })).json, { stored: false });
  assert.deepEqual((await post(A, { kind: "exhausted", window: "five_hour", resets_at: inAnHour })).json, { stored: false });
  let ev = await recentLimits(sql);
  assert.deepEqual(ev.map((e) => [e.kind, e.window, e.resolvedAt]), [["exhausted", "five_hour", null]]);
  assert.deepEqual((await post(A, { kind: "restored", window: "five_hour" })).json, { stored: true });
  assert.deepEqual((await post(B, { kind: "restored", window: "five_hour" })).json, { stored: false }); // nothing open any more
  ev = await recentLimits(sql);
  assert.deepEqual(ev.map((e) => [e.kind, !!e.resolvedAt]), [["exhausted", true], ["restored", false]]);
  // a "restored" without an open "exhausted" stores nothing
  assert.deepEqual((await post(A, { kind: "restored", window: "week" })).json, { stored: false });
});

test("warning: stored, shown only when Martin switched it on; refused shapes; no free text", async () => {
  assert.deepEqual((await post(A, { kind: "warning", window: "week", resets_at: inAnHour })).json, { stored: true });
  assert.ok(!(await recentLimits(sql)).some((e) => e.kind === "warning"));
  await setLimitWarn(sql, true);
  assert.ok((await recentLimits(sql)).some((e) => e.kind === "warning"));
  await setLimitWarn(sql, false);
  for (const bad of [{ kind: "exhausted", window: "five_hour", text: "Nakup akcie" }, { kind: "zprava", window: "week" }, { kind: "exhausted", window: "month" }, "x"])
    assert.equal((await post(A, bad)).status, 400, JSON.stringify(bad));
  const [{ c }] = await sql`select count(*)::int as c from items`;
  assert.equal(c, 0); // nothing written as a message
});

test("one limit, one line: reset times a fraction of a second apart are the same limit; the next window is a new one", async () => {
  await sql`delete from limit_events`;
  // the usage endpoint answers with microseconds that change every time, the status line rounds: one event, not six
  const at = Math.round((Date.now() + 40 * 60_000) / 60_000) * 60_000;
  const t = (ms: number) => new Date(at + ms).toISOString();
  assert.deepEqual((await post(A, { kind: "exhausted", window: "five_hour", resets_at: t(475) })).json, { stored: true });
  for (const ms of [0, -88, 118, -269, 475, 90_000])
    assert.deepEqual((await post(ms % 2 ? A : B, { kind: "exhausted", window: "five_hour", resets_at: t(ms) })).json, { stored: false }, String(ms));
  assert.deepEqual((await post(A, { kind: "exhausted", window: "five_hour" })).json, { stored: false }); // no reset time: still the open one
  assert.deepEqual((await post(A, { kind: "warning", window: "five_hour", resets_at: t(475) })).json, { stored: true });
  assert.deepEqual((await post(B, { kind: "warning", window: "five_hour", resets_at: t(-12) })).json, { stored: false });
  assert.deepEqual((await post(A, { kind: "exhausted", window: "week", resets_at: t(475) })).json, { stored: true }); // the other window is its own
  let ev = (await recentLimits(sql)).filter((e) => e.window === "five_hour");
  assert.deepEqual(ev.map((e) => [e.kind, e.resetsAt]), [["exhausted", new Date(at).toISOString()]]); // whole minutes

  // the reset passed without a "restored" (the watcher was off): the next window's report is new and closes the old one
  await sql`update limit_events set resets_at = now() - interval '5 hours', created_at = now() - interval '6 hours' where kind = 'exhausted' and win = 'five_hour'`;
  assert.deepEqual((await post(A, { kind: "exhausted", window: "five_hour", resets_at: t(0) })).json, { stored: true });
  ev = (await recentLimits(sql)).filter((e) => e.window === "five_hour");
  assert.deepEqual(ev.map((e) => [e.kind, !!e.resolvedAt]), [["exhausted", true], ["exhausted", false]]);
  assert.deepEqual((await post(A, { kind: "restored", window: "five_hour" })).json, { stored: true });
});

test("rows stored before repeats were told apart show as one line", async () => {
  await sql`delete from limit_events`;
  const base = Date.now() + 30 * 60_000;
  for (let i = 0; i < 6; i++)
    await sql`insert into limit_events (kind, win, resets_at, created_at, resolved_at) values ('exhausted', 'five_hour', ${new Date(base + i * 137).toISOString()}, now() - ${`${20 - i} minutes`}::interval, now())`;
  await sql`insert into limit_events (kind, win, created_at) values ('restored', 'five_hour', now() - interval '5 minutes')`;
  const [{ c }] = await sql`select count(*)::int as c from limit_events`;
  assert.equal(c, 7);
  assert.deepEqual((await recentLimits(sql)).map((e) => e.kind), ["exhausted", "restored"]);
});
