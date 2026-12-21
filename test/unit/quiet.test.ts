/**
 * Quiet polls (src/lib/quiet.ts): what an idle watcher asks is answered from a cache; any write wakes it; nothing a
 * watcher is told may ever be older than the last write.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generation, generationAll, keepBeat, keepPending, keepUsage, liveBeats, liveUsage, quietBeat, quietOn, quietPending, quietUsage,
  newsStamp, quietVisible, resetQuietMemo, setQuietCache, toTheHour, visibleHere, wake, wakeAll, type QuietCache,
} from "../../src/lib/quiet.ts";

type Entry = { value: string; tags: string[]; ttl?: number };

/** A cache like Vercel's: values as JSON, tags, a log of what was asked. */
function fake() {
  const store = new Map<string, Entry>();
  const log: string[] = [];
  const cache: QuietCache = {
    async get(key) { log.push(`get ${key}`); const e = store.get(key); return e ? JSON.parse(e.value) : null; },
    async set(key, value, o) { log.push(`set ${key}`); store.set(key, { value: JSON.stringify(value ?? null), tags: o?.tags ?? [], ttl: o?.ttl }); },
    async delete(key) { store.delete(key); },
    async expireTag(tag) {
      const tags = Array.isArray(tag) ? tag : [tag];
      for (const [k, e] of store) if (e.tags.some((t) => tags.includes(t))) store.delete(k);
    },
  };
  return { cache, store, log };
}

const A = "kk_" + "a".repeat(43);
const B = "kk_" + "b".repeat(43);
const PA = "11111111-1111-1111-1111-111111111111";
const PB = "22222222-2222-2222-2222-222222222222";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("quiet: off = every question goes to the database and nothing throws", async () => {
  setQuietCache(null);
  assert.equal(await quietOn(), false);
  assert.equal(await quietPending(A), null);
  assert.equal(await generation(PA), null);
  await keepPending(A, PA, "{}", null);
  await wake(PA);
  await wakeAll();
  assert.equal(await quietBeat(A, "Claude"), null);
  assert.equal(await quietUsage(A, {}, new Date().toISOString()), null);
  assert.deepEqual([...(await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T10:00:00Z" }]))], []);
  assert.equal(await liveUsage(), null);
});

test("quiet news: the stamp a background tab asks about moves with every write, an agent's or the owner's — and with nothing else", async () => {
  setQuietCache(null);
  assert.equal(await newsStamp(), null, "no cache: the page asks the database itself");
  const f = fake();
  setQuietCache(f.cache, 20);
  const s0 = await newsStamp();
  assert.equal(s0, "|", "nothing written yet");
  assert.equal(await newsStamp(), s0);
  await wake(PA);
  const s1 = await newsStamp();
  assert.notEqual(s1, s0);
  await wake(PB);
  const s2 = await newsStamp();
  assert.notEqual(s2, s1, "any project");
  await wakeAll(); // the owner read the message on the phone: the tab on the computer stops calling for him
  const s3 = await newsStamp();
  assert.notEqual(s3, s2);
  // what an idle watcher does moves nothing
  await keepPending(A, PA, "{}", await generation(PA));
  await quietPending(A);
  await keepBeat(A, PA, "Claude", await generation(PA));
  await quietBeat(A, "Claude");
  await wait(60); // the repeated wake of above is over
  assert.equal(await newsStamp(), s3);
  // nothing of a project or a token is in it
  assert.ok(!s3!.includes(PA) && !s3!.includes("aaaa"));
});

test("quiet pending: the last answer is repeated until something is written for the project", async () => {
  const f = fake();
  setQuietCache(f.cache, 20);
  assert.equal(await quietOn(), true);
  assert.equal(await quietPending(A), null, "nothing kept yet");
  const body = JSON.stringify({ pending: [], settings: { model: "auto" } });
  await keepPending(A, PA, body, await generation(PA));
  await keepPending(B, PB, "{\"pending\":[1]}", await generation(PB));
  assert.equal(await quietPending(A), body);
  assert.equal(await quietPending(A), body, "as many times as it is asked");
  // the token is never a key, nor is its sha256: only a MAC of it
  for (const k of f.store.keys()) assert.ok(!k.includes("aaaa") && !k.includes(A), k);
  // every entry ends at the next full hour at the latest
  for (const [k, e] of f.store) if (k.startsWith("pend:")) assert.ok(e.ttl! >= 60 && e.ttl! <= 3600, `${k} ${e.ttl}`);
  // a write of project A: only A's watcher goes to the database
  await wake(PA);
  assert.equal(await quietPending(A), null);
  assert.equal(await quietPending(B), "{\"pending\":[1]}");
  // the owner wrote something: everybody
  await keepPending(A, PA, body, await generation(PA));
  await wakeAll();
  assert.equal(await quietPending(A), null);
  assert.equal(await quietPending(B), null);
  await wait(60);
});

test("quiet pending: an answer read before a write is never kept after it", async () => {
  const f = fake();
  setQuietCache(f.cache, 20);
  // the poll notes the generation, reads the database …
  const before = await generation(PA);
  // … the owner writes and wakes the project …
  await wake(PA);
  // … and only then the poll would store what it read
  await keepPending(A, PA, "{\"pending\":[]}", before);
  assert.equal(await quietPending(A), null, "the old answer was not kept");
  // the same with a write of the owner (all projects)
  const b2 = await generation(PA);
  await wakeAll();
  await keepPending(A, PA, "{\"pending\":[]}", b2);
  assert.equal(await quietPending(A), null);
  // without a generation (the cache failed when it was read) nothing is kept
  await keepPending(A, PA, "{\"pending\":[]}", null);
  assert.equal(await quietPending(A), null);
  // nothing written in between: kept
  await keepPending(A, PA, "{\"pending\":[]}", await generation(PA));
  assert.equal(await quietPending(A), "{\"pending\":[]}");
  await wait(60);
});

test("quiet pending: a write that lands while the answer is being stored removes it (no timer needed)", async () => {
  const f = fake();
  // the wake comes after the poll compared the generation and before its entry is in the cache: there was nothing
  // to expire yet (found by a second reader of this code, 12. 12. 2026)
  let during: (() => Promise<void>) | null = null;
  const racing: QuietCache = { ...f.cache, set: async (k, v, o) => { const w = k.startsWith("pend:") || k.startsWith("beat:") || k.startsWith("usage-ok:") ? during : null; during = null; if (w) await w(); return f.cache.set(k, v, o); } };
  setQuietCache(racing, 60_000); // the repeated wake is far away: it must not be what saves this
  during = () => wakeAll();
  await keepPending(A, PA, "{\"pending\":[]}", await generation(PA));
  assert.equal(await quietPending(A), null, "the entry stored after the owner's write is gone");
  during = () => wake(PA);
  await keepBeat(A, PA, "Claude", await generation(PA));
  assert.equal(await quietBeat(A, "Claude"), null);
  during = () => wakeAll();
  await keepUsage(A, PA, await generation(PA));
  assert.equal(await quietUsage(A, { measured_at: "2026-12-12T12:00:00.000Z" }, "2026-12-12T12:00:00.000Z"), null);
  // nothing in the way: kept
  await keepPending(A, PA, "{\"pending\":[]}", await generation(PA));
  assert.equal(await quietPending(A), "{\"pending\":[]}");
});

test("quiet: the generation read before the token check does not survive a write of the owner", async () => {
  const f = fake();
  setQuietCache(f.cache, 60_000);
  // the request reads the owner's part first, its token is checked, the owner gives the project a new token …
  const all = await generationAll();
  await wakeAll();
  // … and what the request (still let in with the old token) would leave in the cache is not kept
  const before = await generation(PA, all);
  await keepPending(A, PA, "{\"pending\":[]}", before);
  await keepBeat(A, PA, "Claude", before);
  await keepUsage(A, PA, before);
  assert.equal(await quietPending(A), null);
  assert.equal(await quietBeat(A, "Claude"), null);
  assert.equal(f.store.size, 1, "only the generation is in the cache");
  // no cache when it was read = nothing kept; no write in between = kept
  assert.equal(await generation(PA, null), null);
  await keepPending(A, PA, "{}", await generation(PA, await generationAll()));
  assert.equal(await quietPending(A), "{}");
});

test("quiet pending: an entry that slipped in right after a wake is removed by the repeated wake", async () => {
  const f = fake();
  setQuietCache(f.cache, 30);
  await keepPending(A, PA, "old", await generation(PA));
  const key = [...f.store.keys()].find((k) => k.startsWith("pend:"))!;
  const entry = f.store.get(key)!; // the value and the tags as keepPending stores them
  assert.ok(entry.tags.length >= 2, "the project's tag and the tag of all");
  await wake(PA);
  assert.equal(await quietPending(A), null);
  f.store.set(key, entry); // a poll that had passed its check a millisecond before the wake stores its old answer now
  assert.equal(await quietPending(A), "old", "it is there for a moment");
  await wait(90);
  assert.equal(await quietPending(A), null, "and gone after the repeated wake");
});

test("quiet: a token that is not a token, or a huge answer, never reaches the cache", async () => {
  const f = fake();
  setQuietCache(f.cache, 20);
  assert.equal(await quietPending("nonsense"), null);
  assert.equal(await quietPending("kk_short"), null);
  await keepPending("nonsense", PA, "{}", await generation(PA));
  await keepPending(A, PA, "x".repeat(400_001), await generation(PA));
  assert.equal([...f.store.keys()].filter((k) => k.startsWith("pend:")).length, 0);
  assert.equal(await quietBeat("nonsense", undefined), null);
});

test("quiet heartbeat: after one through the database the next ones stay in the cache, for the same agent only", async () => {
  const f = fake();
  setQuietCache(f.cache, 20);
  resetQuietMemo();
  assert.equal(await quietBeat(A, "Claude"), null, "no heartbeat went through the database yet");
  await keepBeat(A, PA, "Claude", await generation(PA));
  const now = new Date("2026-12-12T12:00:00Z");
  assert.deepEqual(await quietBeat(A, "Claude", now), { heartbeat_at: "2026-12-12T12:00:00.000Z", setup: "done" });
  assert.deepEqual(await quietBeat(A, undefined, now), { heartbeat_at: "2026-12-12T12:00:00.000Z", setup: "done" }, "an older client names no agent: the stored one stays");
  assert.equal(await quietBeat(A, "Codex", now), null, "another agent: the database stores it");
  assert.equal(await quietBeat(A, "", now), null);
  // a project whose agent was never reported: a client that now reports "" goes to the database
  await keepBeat(B, PB, null, await generation(PB));
  assert.ok(await quietBeat(B, undefined, now));
  assert.equal(await quietBeat(B, "", now), null);
  // the owner's page: signs of life newer than the database's, for projects whose database one is getting old
  const t0 = Date.parse("2026-12-12T12:00:30Z");
  const live = await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T11:50:00Z" }, { id: PB, heartbeatAt: null }, { id: "33333333-3333-3333-3333-333333333333", heartbeatAt: "2026-12-12T11:50:00Z" }], t0);
  assert.deepEqual([...live], [[PA, { at: "2026-12-12T12:00:00.000Z", agent: "Claude" }]]);
  // asked a moment ago: not again within the minute; a fresh database value is not looked up at all
  f.log.length = 0;
  assert.equal((await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T11:50:00Z" }], t0 + 30_000)).size, 0);
  assert.equal((await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T12:01:00Z" }], t0 + 61_000)).size, 0);
  assert.deepEqual(f.log, []);
  assert.equal((await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T11:50:00Z" }], t0 + 61_000)).size, 1);
  // a sign of life from the future (a wrong clock somewhere) is not believed
  await quietBeat(A, "Claude", new Date(t0 + 3_600_000));
  resetQuietMemo();
  assert.equal((await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T11:50:00Z" }], t0)).size, 0);
  // a write wakes the project: its next heartbeat goes through the database again
  await wake(PA);
  assert.equal(await quietBeat(A, "Claude", now), null);
  assert.ok(await quietBeat(B, undefined, now));
  await wait(60);
});

test("quiet heartbeat: a ticket read before a write is not kept after it", async () => {
  const f = fake();
  setQuietCache(f.cache, 20);
  const before = await generation(PA);
  await wakeAll(); // e.g. the owner made a new token
  await keepBeat(A, PA, "Claude", before);
  assert.equal(await quietBeat(A, "Claude"), null);
  await wait(60);
});

test("quiet usage: the newest measurement waits in the cache and is taken out once", async () => {
  const f = fake();
  setQuietCache(f.cache, 20);
  resetQuietMemo();
  const fig = (min: number) => ({ measured_at: new Date(Date.parse("2026-12-12T12:00:00Z") + min * 60_000).toISOString(), five_hour: { used_pct: 40 + min } });
  assert.equal(await quietUsage(A, fig(0), fig(0).measured_at), null, "the first one goes through the database");
  await keepUsage(A, PA, await generation(PA));
  assert.deepEqual(await quietUsage(A, fig(5), fig(5).measured_at), { stored: true, measured_at: fig(5).measured_at });
  assert.deepEqual(await quietUsage(A, fig(2), fig(2).measured_at), { stored: false, measured_at: fig(5).measured_at }, "an older measurement does not replace a newer one");
  assert.equal(await quietUsage(B, fig(9), fig(9).measured_at), null, "another token: its first goes through the database");
  const live = await liveUsage();
  assert.deepEqual(live?.raw, fig(5));
  assert.equal(await liveUsage(), null, "it was taken out");
  // the next figure after that is kept again (the ticket still holds) and the page gets it at its next load
  assert.deepEqual(await quietUsage(A, fig(7), fig(7).measured_at), { stored: true, measured_at: fig(7).measured_at });
  assert.deepEqual((await liveUsage())?.raw, fig(7));
  await wakeAll();
  assert.equal(await quietUsage(A, fig(10), fig(10).measured_at), null, "after a wake the next one goes through the database");
  await wait(60);
});

test("quiet: a wake that failed is tried again until it gets through", async () => {
  const f = fake();
  let fail = 2; // the first two attempts to write the generation fail
  const flaky: QuietCache = { ...f.cache, set: async (k, v, o) => { if (k.startsWith("gen:") && fail-- > 0) throw new Error("cache write failed"); return f.cache.set(k, v, o); } };
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    setQuietCache(flaky, 20, [15, 15, 15]);
    await keepPending(A, PA, "old", await generation(PA));
    assert.equal(await quietPending(A), "old");
    await wakeAll(); // fails for now — the owner's action goes on
    assert.equal(await quietPending(A), "old", "not woken yet");
    await wait(120);
    assert.equal(await quietPending(A), null, "the retry got through");
    assert.equal(errors.length, 2);
  } finally { console.error = orig; }
});

test("quiet: a cache that fails is a miss, never an error", async () => {
  const boom = async () => { throw new Error("cache down"); };
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    setQuietCache({ get: boom, set: boom, delete: boom, expireTag: boom } as QuietCache, 20, [10]);
    resetQuietMemo();
    assert.equal(await quietPending(A), null);
    assert.equal(await generation(PA), null);
    await keepPending(A, PA, "{}", "x|y");
    await wake(PA);
    await wakeAll();
    assert.equal(await quietBeat(A, "Claude"), null);
    await keepBeat(A, PA, "Claude", "x|y");
    assert.equal(await quietUsage(A, {}, new Date().toISOString()), null);
    assert.equal((await liveBeats([{ id: PA, heartbeatAt: "2026-12-12T11:50:00Z" }])).size, 0);
    assert.equal(await liveUsage(), null);
    await wait(60);
  } finally { console.error = orig; }
  assert.ok(errors.length > 0, "the failure is logged");
});

test("quiet: every entry ends at the next full hour, never sooner than in a minute", () => {
  const at = (iso: string) => toTheHour(Date.parse(iso));
  assert.equal(at("2026-12-12T12:00:00Z"), 3600);
  assert.equal(at("2026-12-12T12:30:00Z"), 1800);
  assert.equal(at("2026-12-12T12:59:00Z"), 60);
  assert.equal(at("2026-12-12T12:59:50Z"), 60);
  setQuietCache(undefined);
});

test("quiet: a device on screen is kept 90 s in the cache, gone when it says so; no cache = the database", async () => {
  const { cache, store } = fake();
  setQuietCache(cache);
  assert.equal(await quietVisible(PA, true), true);
  assert.equal(store.get(`vis:${PA}`)?.ttl, 90);
  assert.deepEqual([...await visibleHere([PA, PB])], [PA]);
  assert.equal(await quietVisible(PA, false), true);
  assert.deepEqual([...await visibleHere([PA, PB])], []);
  setQuietCache(null);
  assert.equal(await quietVisible(PA, true), false);
  assert.deepEqual([...await visibleHere([PA])], []);
  const broken: QuietCache = { ...cache, async set() { throw new Error("down"); }, async get() { throw new Error("down"); } };
  setQuietCache(broken);
  assert.equal(await quietVisible(PA, true), false);
  assert.deepEqual([...await visibleHere([PA])], []);
  setQuietCache(undefined);
});
