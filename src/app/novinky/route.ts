/**
 * What the owner's page asks while its tab is in the background (`src/components/app/state.tsx`), so that the tab can
 * call for him — its title blinking with "● Nová zpráva" (`UnreadBadge` in App.tsx) — without keeping a serverless
 * database awake:
 *
 *   GET /novinky         → { stamp, gate }   one string of the quiet polls' cache (`newsStamp`, src/lib/quiet.ts)
 *                                      that moves with every write of an agent or of the owner; no database at all.
 *                                      null = no such cache here (the page then reads the counts itself, once a minute).
 *                                      gate = the visible page's polls, too, read only when it moved (src/lib/newsGate.ts):
 *                                      on Vercel unless KOKPIT_PAGE_QUIET=0, elsewhere only with KOKPIT_PAGE_QUIET=1
 *   GET /novinky?cist=1  → { unread, asks, newest, newestAsk, unreadAt, permits, now }   the counts themselves — asked only when the
 *                                      stamp moved (the same numbers as `workSettingsAction` and `permitsAction` give
 *                                      a visible page)
 *
 * Behind the session like every page (the proxy: signature and expiry); the counts check the session's epoch as well.
 * The proxy does not renew the sliding cookie for this path: a tab nobody looks at never keeps a login alive.
 */
import { isMartin } from "@/lib/auth/server";
import { unreadByProject } from "@/lib/data/messages";
import { listPermits } from "@/lib/data/permits";
import { getSql } from "@/lib/db";
import { newsStamp } from "@/lib/quiet";

export const dynamic = "force-dynamic";

const H = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };
const pageQuiet = () => process.env.KOKPIT_PAGE_QUIET === "1" || (!!process.env.VERCEL && process.env.KOKPIT_PAGE_QUIET !== "0");
const out = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: H });

export async function GET(req: Request): Promise<Response> {
  if (!new URL(req.url).searchParams.has("cist")) {
    const stamp = await newsStamp();
    return out(200, { stamp, gate: stamp !== null && pageQuiet() });
  }
  if (!(await isMartin())) return out(401, { error: "unauthorized" });
  try {
    const sql = getSql();
    const [counts, permits] = await Promise.all([unreadByProject(sql), listPermits(sql)]);
    return out(200, { unread: counts.unread, asks: counts.asks, newest: counts.newest, newestAsk: counts.newestAsk, unreadAt: counts.now, permits, now: new Date().toISOString() });
  } catch (e) {
    console.error("novinky", (e as Error).message);
    return out(500, { error: "server_error" });
  }
}
