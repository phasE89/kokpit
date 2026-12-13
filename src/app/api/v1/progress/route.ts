import { api, content, json } from "@/lib/api";
import { openProgress, reportProgress } from "@/lib/data/progress";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/progress {item, prace?, nazev?, stav?, veta?, pct?, kroky?, krok?, krok_hotovo?} — the project's session says
 * how the work on one of the project's own items (a message by its id, anything else by id or key) is going. One
 * message can carry several pieces of work (`prace`: 1, 2, …). Shown under the message in Zprávy; no push.
 */
export const POST = api(async (req, { sql, project }) => {
  const p = await reportProgress(sql, project.id, await content(req));
  return json({ progress: { item: p.itemId, prace: p.slot, nazev: p.named ? p.nazev : null, stav: p.stav, veta: p.veta, pct: p.pct, kroky: p.kroky, updated_at: p.updatedAt } });
});

/**
 * GET /api/v1/progress → {progress: [{item, key, kind, prace, stav, nazev, veta, pct, updated_at, minutes}]} — the lines
 * of this project that are still open (queued, doing, waiting on the owner), for the session to close what it forgot.
 */
export const GET = api(async (_req, { sql, project }) => json({ progress: await openProgress(sql, project.id) }));
