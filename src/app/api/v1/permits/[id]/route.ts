import { api, json } from "@/lib/api";
import { readPermit, withdrawPermit } from "@/lib/data/permits";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/permits/{id} → {id, status, nonce, answer?}. An answered request is taken by this call (→ consumed) and
 * its `answer` is returned this once; later calls say `consumed` without it. A pending one is marked seen (liveness:
 * not seen for 45 s = gone from the page). Only the token's own project.
 */
export const GET = api(async (_req, { sql, project }, params) => json(await readPermit(sql, project.id, params.id ?? "")));

/** DELETE /api/v1/permits/{id} → {id, status}: the hook gives up (pending or answered → withdrawn; consumed stays). */
export const DELETE = api(async (_req, { sql, project }, params) => json(await withdrawPermit(sql, project.id, params.id ?? "")));
