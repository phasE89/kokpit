import { api, json } from "@/lib/api";
import { readPermit, withdrawPermit } from "@/lib/data/permits";
import { wake } from "@/lib/quiet";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/permits/{id} → {id, status, nonce, answer?}. An answered request is taken by this call (→ consumed) and
 * its `answer` is returned this once; later calls say `consumed` without it. A pending one is marked seen (liveness:
 * not seen for 45 s = gone from the page). Only the token's own project.
 */
export const GET = api(async (_req, { sql, project }, params) => {
  const { back, ...r } = await readPermit(sql, project.id, params.id ?? "");
  // a GET wakes nothing by itself: a request that is live again after its hook's silence must reach the owner's page,
  // whose polls read only after a write (src/lib/newsGate.ts)
  if (back) await wake(project.id);
  return json(r);
});

/** DELETE /api/v1/permits/{id} → {id, status}: the hook gives up (pending or answered → withdrawn; consumed stays). */
export const DELETE = api(async (_req, { sql, project }, params) => json(await withdrawPermit(sql, project.id, params.id ?? "")));
