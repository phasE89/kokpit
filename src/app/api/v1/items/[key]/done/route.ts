import { api, content, json, keyParam } from "@/lib/api";
import { done } from "@/lib/data/items";

export const dynamic = "force-dynamic";

/** POST /api/v1/items/{key}/done {result} — a decision only from working. */
export const POST = api(async (req, { sql, project }, p) => {
  const b = (await content(req)) as { result?: unknown };
  return json(await done(sql, project, keyParam(p), b?.result));
});
