import { api, json } from "@/lib/api";
import { markAnsweredByClaude } from "@/lib/data/messages";

export const dynamic = "force-dynamic";

/** POST /api/v1/messages/{id}/answered — the session has its answer to its own question; it stops waiting on Martin. */
export const POST = api(async (_req, { sql, project }, p) => json(await markAnsweredByClaude(sql, project, String(p.id ?? ""))));
