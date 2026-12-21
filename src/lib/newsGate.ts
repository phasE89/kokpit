/**
 * The owner's page, visible: its polls ask the database only when something was written since they last read.
 *
 * Every poll of a visible page (work settings and progress every 15 s, permission prompts every 3 s, the messages and
 * a thread every 20 s, the board every 2 min) used to be a database query — a page left open on a screen kept a
 * serverless Postgres awake around the clock, and Neon's free plan ran out on 21. 12. 2026. Now a poll first asks
 * `GET /novinky` (one string from the quiet polls' cache that moves with every write of an agent or of the owner,
 * src/lib/quiet.ts — no database) and reads only when the string moved, or when it has not read for `SAFE_MS`
 * (what moves without a write: a session that fell silent, a prompt whose hook stopped asking).
 *
 * The server decides whether the page may rest (`gate` in the answer: on Vercel, elsewhere with KOKPIT_PAGE_QUIET=1).
 * Without it, without a cache or when the question fails, every poll reads as before.
 */

type News = { stamp: string | null; gate: boolean } | null;

/** Polls that come within this many ms share one question. */
const SHARE_MS = 2_000;
/** Read at least this often even when nothing moved: less than the 15 min after which a session counts as gone. */
export const SAFE_MS = 12 * 60_000;

let last: { at: number; p: Promise<News> } | null = null;

/** The news string (shared by the polls of a moment); null = could not ask. */
export function askNews(now = Date.now()): Promise<News> {
  if (last && now - last.at < SHARE_MS && now >= last.at) return last.p;
  const p = (async (): Promise<News> => {
    try {
      const r = await fetch("/novinky", { cache: "no-store", credentials: "same-origin", redirect: "manual" });
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
      const j = (await r.json()) as { stamp?: unknown; gate?: unknown };
      if (j.stamp !== null && typeof j.stamp !== "string") return null;
      return { stamp: j.stamp, gate: j.gate === true };
    } catch {
      return null;
    }
  })();
  last = { at: now, p };
  return p;
}

/** Tests: forget the shared question. */
export function resetNews(): void { last = null; }

export type NewsGate = {
  /** Read the database now? */
  due(): Promise<boolean>;
  /** The read went through: the string asked before it is what it saw. */
  done(): void;
};

/**
 * One poll's gate. The string is asked BEFORE the read: a write that comes during the read moves it again, and the next
 * poll reads once more — never the other way round (a write the read missed, with the string already taken after it).
 */
export function newsGate(safeMs = SAFE_MS, clock: () => number = Date.now): NewsGate {
  let seen: string | undefined; // the string at the last read
  let asked: string | undefined; // the string the current read was decided on
  let readAt = -Infinity;
  return {
    async due() {
      const n = await askNews(clock());
      if (!n || !n.gate || n.stamp === null) { asked = undefined; return true; }
      asked = n.stamp;
      return seen === undefined || n.stamp !== seen || clock() - readAt >= safeMs;
    },
    done() {
      seen = asked;
      readAt = clock();
    },
  };
}
