/**
 * Quiet polls: what an idle watcher asks is answered without the database, so a serverless Postgres can go to sleep.
 *
 * A watcher asks `GET /api/v1/pending` every 20 s and sends a heartbeat every 2 min (and Claude's usage every 5). Each
 * of them used to read and write Postgres, which kept the database's compute awake around the clock — Neon's free
 * plan (about 400 hours of the smallest compute a month, asleep after 5 minutes without a query) then runs out in
 * about 17 days with one agent left on (found 12. 12. 2026). Here the answers an idle watcher gets are kept in Vercel's
 * Runtime Cache (`getCache()`, one region, shared by the functions of the deployment):
 *
 * - **pending**: the last answer per token, until something is written for that project (an agent's own request that
 *   is not a GET) or by the owner (any writing server action wakes every project), and at most to the next full hour —
 *   all projects come back to the database in the same minute, so it wakes once an hour whatever their number;
 * - **heartbeat**: the newest sign of life per project sits in the cache ("live") and is written into
 *   `projects.heartbeat_at` when the owner's page is loaded — nobody reads it while nobody looks;
 * - **usage**: the newest measurement likewise.
 *
 * Nothing here is trusted more than the database: a miss, an error or a cache that is off means the old path. On
 * Vercel quiet polls are on (`KOKPIT_QUIET=0` turns them off). Elsewhere they are off unless `KOKPIT_QUIET=1`, which
 * keeps the answers in the memory of the one server process (`MemoryCache`; with several processes each would have
 * its own and a write in one would not wake the watchers of another — do not turn it on there). What bypasses Kokpit
 * (psql, a script) is seen by a watcher an hour later at worst — `docs/vyvoj.md`.
 *
 * The race it guards against: a poll reads the database, the owner writes and wakes the project, and only then the
 * poll stores its (now old) answer. So an answer is stored only when the project's generation is still the one read
 * before the query, the generation is compared once more after the store (`keep`), and every wake is repeated a
 * moment later. Generations are plain keys of one region's cache: the functions must run in one region.
 */
import { createHmac, randomBytes } from "node:crypto";

export type QuietCache = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ttl?: number; tags?: string[]; name?: string }): Promise<void>;
  delete(key: string): Promise<void>;
  expireTag(tag: string | string[]): Promise<void>;
};

/** s the wake is repeated after (a poll that was already past its generation check has stored its answer by then). */
const AGAIN_MS = 2500;
/** ms after which a wake that failed is tried again (a cache that stays down fails the reads too, and those are misses). */
const RETRY_MS = [500, 2500, 10_000, 30_000];
const HOUR = 3600;
const LIVE_TTL = 6 * HOUR;       // a sign of life nobody came to read
const GEN_TTL = 7 * 24 * HOUR;

let forced: QuietCache | null | undefined; // tests: a cache of their own, or null = off
let again = AGAIN_MS;
let retry: number[] = RETRY_MS;
let real: QuietCache | undefined;

/** Tests: use this cache (null = quiet polls off, undefined = decide by the environment again). */
export function setQuietCache(cache: QuietCache | null | undefined, againMs = AGAIN_MS, retryMs = RETRY_MS): void {
  forced = cache;
  again = againMs;
  retry = retryMs;
  real = undefined;
}

const wanted = () => (process.env.KOKPIT_QUIET === "1" || (!!process.env.VERCEL && process.env.KOKPIT_QUIET !== "0")) && !!secret();
const secret = () => ((process.env.KOKPIT_SESSION_SECRET ?? "").length >= 32 ? process.env.KOKPIT_SESSION_SECRET! : "");

/**
 * The cache of one server process. It hangs on `globalThis`: the pages (server actions) and the route handlers are
 * separate bundles with their own copy of this module, and a wake from one must reach the entries of the other.
 */
class MemoryCache implements QuietCache {
  private entries = new Map<string, { value: string; until: number; tags: string[] }>();
  async get(key: string) {
    const e = this.entries.get(key);
    if (!e) return null;
    if (e.until <= Date.now()) { this.entries.delete(key); return null; }
    return JSON.parse(e.value);
  }
  async set(key: string, value: unknown, o?: { ttl?: number; tags?: string[] }) {
    if (this.entries.size > 5000) for (const [k, e] of this.entries) if (e.until <= Date.now()) this.entries.delete(k);
    this.entries.set(key, { value: JSON.stringify(value ?? null), until: Date.now() + (o?.ttl ?? HOUR) * 1000, tags: o?.tags ?? [] });
  }
  async delete(key: string) { this.entries.delete(key); }
  async expireTag(tag: string | string[]) {
    const tags = Array.isArray(tag) ? tag : [tag];
    for (const [k, e] of this.entries) if (e.tags.some((t) => tags.includes(t))) this.entries.delete(k);
  }
}
const shared = globalThis as { __kokpitQuietCache?: QuietCache };

/**
 * Is Vercel's Runtime Cache really there for this request? The package falls back to a memory of its own when it is
 * not — one per function instance, which a write handled elsewhere could never wake. Then there are no quiet polls.
 */
function platformCache(): boolean {
  const ctx = (globalThis as unknown as Record<symbol, { get?: () => { cache?: unknown } | undefined } | undefined>)[Symbol.for("@vercel/request-context")]?.get?.();
  return !!ctx?.cache || (!!process.env.RUNTIME_CACHE_ENDPOINT && !!process.env.RUNTIME_CACHE_HEADERS);
}

async function cache(): Promise<QuietCache | null> {
  if (forced !== undefined) return forced;
  if (!wanted()) return null;
  if (!process.env.VERCEL) return (shared.__kokpitQuietCache ??= new MemoryCache());
  if (!platformCache()) return null;
  if (real) return real;
  try {
    const { getCache } = await import("@vercel/functions");
    // keys as they are: the package's default key hash is 32 bits, and two tokens must never share an entry
    real = getCache({ namespace: `kokpit-${ns()}`, keyHashFunction: (k: string) => k }) as QuietCache;
    return real;
  } catch (e) {
    console.error("quiet: no cache", e);
    return null;
  }
}

const mac = (what: string) => createHmac("sha256", secret() || "kokpit-quiet-test").update(what).digest("hex");
/** Deployments that share one cache (a Hobby team) never see each other's entries: everything is named by the secret. */
const ns = () => mac("ns").slice(0, 12);
/** The token as a cache key: never the token or its stored hash, only a MAC of it by this deployment's secret. */
const keyOf = (token: string) => (/^kk_[A-Za-z0-9_-]{43}$/.test(token) ? mac(`token:${token}`).slice(0, 40) : null);
const tagP = (projectId: string) => `kq-${ns()}-p-${projectId}`;
const tagAll = () => `kq-${ns()}-all`;

/** Seconds to the next full hour (at least a minute): every entry of every project ends in the same minute. */
export const toTheHour = (now = Date.now()) => Math.max(60, HOUR - Math.floor(now / 1000) % HOUR);

async function guarded<T>(what: string, fn: (c: QuietCache) => Promise<T>, otherwise: T): Promise<T> {
  try {
    const c = await cache();
    return c ? await fn(c) : otherwise;
  } catch (e) {
    console.error(`quiet: ${what}`, e);
    return otherwise;
  }
}

/** Is there a cache at all (a route asks before it does extra work for the quiet path)? */
export const quietOn = async () => !!(await cache());

// ---------------------------------------------------------------------------------------------------------------------
// generations: what a wake changes and a poll compares

const genKey = (projectId: string | null) => `gen:${projectId ?? "all"}`;

/** The part of every project's generation that a write of the owner changes ("" = none yet); null = no cache. */
export async function generationAll(): Promise<string | null> {
  return guarded("generation", async (c) => {
    const all = await c.get(genKey(null));
    return typeof all === "string" ? all : "";
  }, null);
}

/**
 * The project's generation as one string ("" parts when nothing has been written since the cache was empty). With
 * `all` (= `generationAll()` read earlier, before the token was checked) the result carries that older value: an
 * owner's write since then — a new token, say — makes it differ from the current one, and nothing is kept.
 */
export async function generation(projectId: string, all?: string | null): Promise<string | null> {
  if (all === null) return null;
  return guarded("generation", async (c) => {
    const [a, own] = await Promise.all([all === undefined ? c.get(genKey(null)) : all, c.get(genKey(projectId))]);
    return `${typeof a === "string" ? a : ""}|${typeof own === "string" ? own : ""}`;
  }, null);
}

const NEWS = "news";

/**
 * What the owner's page asks while its tab is in the background (`GET /novinky`, src/components/app/state.tsx): one
 * string that changes with every write of an agent (`wake`) and of the owner (`wakeAll` — read on another device, say).
 * The page reads its counts from the database only when the string moved, so a tab left open for the night keeps
 * nothing awake. null = no cache (the page then asks the database itself, seldom).
 */
export async function newsStamp(): Promise<string | null> {
  return guarded("news", async (c) => {
    const [all, news] = await Promise.all([c.get(genKey(null)), c.get(NEWS)]);
    return `${typeof all === "string" ? all : ""}|${typeof news === "string" ? news : ""}`;
  }, null);
}

/**
 * The owner's devices that have Kokpit on screen (`POST /push/videt` every 60 s, src/lib/push/send.ts sends them
 * nothing meanwhile): kept here for `VIS_TTL` s instead of a database write a minute. false = no cache (the database).
 */
const VIS_TTL = 90; // = VISIBLE_SEC of src/lib/data/push.ts
export async function quietVisible(id: string, visible: boolean): Promise<boolean> {
  return guarded("visible", async (c) => {
    if (visible) await c.set(`vis:${id}`, 1, { ttl: VIS_TTL, name: "kokpit-visible" });
    else await c.delete(`vis:${id}`);
    return true;
  }, false);
}
/** Which of these devices said here that Kokpit is on their screen (none without a cache). */
export async function visibleHere(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  return guarded("visible", async (c) => {
    const v = await Promise.all(ids.map((id) => c.get(`vis:${id}`)));
    return new Set(ids.filter((_, i) => v[i] === 1));
  }, new Set<string>());
}

/** Runs `fn` after `ms`, kept alive by the platform where it can (elsewhere the process lives on anyway). */
function later(ms: number, fn: () => Promise<unknown>): void {
  const run = new Promise<void>((res) => setTimeout(res, ms)).then(fn).catch((e) => console.error("quiet: wake again", e));
  void import("@vercel/functions").then(({ waitUntil }) => { try { waitUntil(run); } catch { /* no request context */ } }).catch(() => {});
}

/**
 * A new generation and the tag expired — the one thing here that must not be lost: an answer left in the cache after
 * a write would keep the owner's message from its watcher until the end of the hour. So a failed wake is tried again
 * in the background, and every wake is repeated once a moment later.
 */
async function wakeTag(gen: string | null, tag: string): Promise<void> {
  let c: QuietCache | null = null;
  try { c = await cache(); } catch (e) { console.error("quiet: wake", e); }
  if (!c) return;
  const cc = c;
  const once = async () => {
    await cc.set(genKey(gen), randomBytes(9).toString("base64url"), { ttl: GEN_TTL, name: "kokpit-generation" });
    await cc.expireTag(tag);
  };
  const attempt = async (n: number): Promise<void> => {
    try { await once(); } catch (e) {
      console.error(`quiet: wake failed (${n})`, e);
      if (n < RETRY_MS.length) later(retry[n], () => attempt(n + 1));
    }
  };
  await attempt(0);
  later(again, () => cc.expireTag(tag));
}

/**
 * Something was written for this project (an agent's request): its watcher's next question goes to the database —
 * and the owner's page in a background tab learns that there is something to read (`newsStamp`).
 */
export async function wake(projectId: string): Promise<void> {
  await Promise.all([
    wakeTag(projectId, tagP(projectId)),
    guarded("news", (c) => c.set(NEWS, randomBytes(9).toString("base64url"), { ttl: GEN_TTL, name: "kokpit-news" }), undefined),
  ]);
}
/** The owner wrote something (any writing action — an answer, a message, a new token, the language): every project. */
export const wakeAll = () => wakeTag(null, tagAll());

/**
 * Stores an entry that a wake must be able to remove — only when nothing was written for the project since `before`
 * (`generation()` from before the database was read). The generation is compared again AFTER the entry is stored: a
 * wake that came between the first comparison and the store had nothing to expire yet, and its entry would otherwise
 * stay to the end of the hour (the repeated wake covers only the first moments). A wake after the second comparison
 * expires the entry itself, because the entry is already there.
 */
async function keep(c: QuietCache, projectId: string, before: string, key: string, value: unknown, name: string): Promise<void> {
  if ((await generation(projectId)) !== before) return;
  await c.set(key, value, { ttl: toTheHour(), tags: [tagP(projectId), tagAll()], name });
  if ((await generation(projectId)) !== before) await c.delete(key);
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /pending

type Pend = { body: string; projectId: string };

/** The answer an idle watcher got last time, or null = ask the database. */
export async function quietPending(token: string): Promise<string | null> {
  const k = keyOf(token);
  if (!k) return null;
  return guarded("pending", async (c) => {
    const v = (await c.get(`pend:${k}`)) as Pend | null;
    return v && typeof v.body === "string" ? v.body : null;
  }, null);
}

/**
 * Keep the answer just read from the database — only when nothing was written for the project while it was being read
 * (`before` = `generation()` from before the query).
 */
export async function keepPending(token: string, projectId: string, body: string, before: string | null): Promise<void> {
  const k = keyOf(token);
  if (!k || before === null || body.length > 400_000) return;
  await guarded("keep pending", (c) => keep(c, projectId, before, `pend:${k}`, { body, projectId } satisfies Pend, "kokpit-pending"), undefined);
}

// ---------------------------------------------------------------------------------------------------------------------
// POST /heartbeat

type Ticket = { projectId: string; agent: string | null };
export type Live = { at: string; agent: string | null };

/**
 * A heartbeat of a project whose last one went through the database with the same agent and whose first setup is
 * over: noted in the cache, no database. Returns the answer, or null = the database.
 */
export async function quietBeat(token: string, agent: string | undefined, now = new Date()): Promise<{ heartbeat_at: string; setup: "done" } | null> {
  const k = keyOf(token);
  if (!k) return null;
  return guarded("beat", async (c) => {
    const t = (await c.get(`beat:${k}`)) as Ticket | null;
    // a named agent must be the stored one exactly (null = never reported is not "" = could not tell)
    if (!t || typeof t.projectId !== "string" || (agent !== undefined && agent !== t.agent)) return null;
    const at = now.toISOString();
    await c.set(`live:${t.projectId}`, { at, agent: t.agent } satisfies Live, { ttl: LIVE_TTL, name: "kokpit-live" });
    return { heartbeat_at: at, setup: "done" as const };
  }, null);
}

/** After a heartbeat that went through the database: the next ones of this token may stay in the cache. */
export async function keepBeat(token: string, projectId: string, agent: string | null, before: string | null): Promise<void> {
  const k = keyOf(token);
  if (!k || before === null) return;
  await guarded("keep beat", (c) => keep(c, projectId, before, `beat:${k}`, { projectId, agent } satisfies Ticket, "kokpit-beat"), undefined);
}

/** Per function instance: when a project's live sign was last looked up, and for which database value. */
const asked = new Map<string, { at: number; for: string }>();

/**
 * Signs of life that stayed in the cache, for the projects the caller is about to show: at most one look a minute per
 * project and instance. Returns those newer than what the database has.
 */
export async function liveBeats(projects: { id: string; heartbeatAt: string | null }[], now = Date.now()): Promise<Map<string, Live>> {
  const out = new Map<string, Live>();
  // a project that never sent a heartbeat has no ticket, so nothing of it is in the cache
  const due = projects.filter((p) => {
    if (!p.heartbeatAt || now - Date.parse(p.heartbeatAt) <= 90_000) return false;
    const a = asked.get(p.id);
    return !a || a.for !== p.heartbeatAt || now - a.at > 60_000;
  });
  if (!due.length) return out;
  await guarded("live", async (c) => {
    await Promise.all(due.map(async (p) => {
      asked.set(p.id, { at: now, for: p.heartbeatAt! });
      const v = (await c.get(`live:${p.id}`)) as Live | null;
      if (v && typeof v.at === "string" && Date.parse(v.at) > Date.parse(p.heartbeatAt!) && Date.parse(v.at) <= now + 60_000) out.set(p.id, v);
    }));
  }, undefined);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// POST /usage

export type LiveUsage = { raw: unknown; at: string; measuredAt: string };

/**
 * A usage figure (already validated; `measuredAt` from it) of a token whose last one went through the database: kept
 * in the cache, the newest measurement wins as in the database. Null = the database.
 */
export async function quietUsage(token: string, raw: unknown, measuredAt: string, now = new Date()): Promise<{ stored: boolean; measured_at: string } | null> {
  const k = keyOf(token);
  if (!k) return null;
  return guarded("usage", async (c) => {
    if (!(await c.get(`usage-ok:${k}`))) return null;
    const prev = (await c.get("usage-live")) as LiveUsage | null;
    if (prev && typeof prev.measuredAt === "string" && Date.parse(prev.measuredAt) > Date.parse(measuredAt)) return { stored: false, measured_at: prev.measuredAt };
    await c.set("usage-live", { raw, at: now.toISOString(), measuredAt } satisfies LiveUsage, { ttl: LIVE_TTL, name: "kokpit-usage" });
    return { stored: true, measured_at: measuredAt };
  }, null);
}

/** After a usage figure that went through the database (`before` = `generation()` from before the token was checked). */
export async function keepUsage(token: string, projectId: string, before: string | null): Promise<void> {
  const k = keyOf(token);
  if (!k || before === null) return;
  await guarded("keep usage", (c) => keep(c, projectId, before, `usage-ok:${k}`, 1, "kokpit-usage-ok"), undefined);
}

/**
 * The newest usage figure that stayed in the cache, taken out of it, or null (one cache read per page load). The
 * caller writes it to the database; a figure that arrives a moment later is simply the next one.
 */
export async function liveUsage(): Promise<LiveUsage | null> {
  return guarded("live usage", async (c) => {
    const v = (await c.get("usage-live")) as LiveUsage | null;
    if (!v || typeof v.at !== "string") return null;
    await c.delete("usage-live");
    return v;
  }, null);
}

/** Tests: forget what this process remembers about its own look-ups. */
export function resetQuietMemo(): void {
  asked.clear();
}
