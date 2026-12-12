import { api, body, json, keyParam } from "@/lib/api";
import { claim } from "@/lib/data/items";

export const dynamic = "force-dynamic";

/** POST /api/v1/items/{key}/claim {answered_at} — answered → working only when answered_at matches; else 409. */
export const POST = api(async (req, { sql, project }, p) => {
  const b = (await body(req)) as { answered_at?: unknown };
  return json(await claim(sql, project, keyParam(p), b?.answered_at));
});
