import { api, json } from "@/lib/api";
import { markSeenByClaude } from "@/lib/data/messages";

export const dynamic = "force-dynamic";

/** POST /api/v1/messages/{id}/seen — the session read Martin's message; it leaves /pending. */
export const POST = api(async (_req, { sql, project }, p) => json(await markSeenByClaude(sql, project, String(p.id ?? ""))));
