import { api, body, json } from "@/lib/api";
import { reportLimit } from "@/lib/data/limits";
import { limitText } from "@/lib/limits";
import { pushAfter } from "@/lib/push/after";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/limit {kind: exhausted|restored|warning, window: five_hour|week, resets_at?} — the watcher reports a Claude
 * limit that ran out or came back (any project's token; shown in every project's Zprávy). No text: Kokpit words it.
 * A repeat is not stored again (`stored: false`); a new "exhausted" (and "warning" when switched on) is pushed once.
 */
export const POST = api(async (req, { sql, project }) => {
  const r = await reportLimit(sql, await body(req));
  if (r.push && r.event) pushAfter(sql, project, [{ kind: "limit", itemId: r.event.id, title: limitText(r.event, new Date().toISOString()) }]);
  return json({ stored: r.stored });
});
