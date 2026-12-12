import { api, json } from "@/lib/api";
import { heartbeat } from "@/lib/data/items";
import { cleanAgent } from "@/lib/agent";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/heartbeat — "Claude je u toho". Optional body `{"agent": "Codex"}` (migration 028): a string is cleaned
 * and stored ("" too); no key, no body or a body that is not JSON (an older client) leaves the stored agent as it is.
 */
export const POST = api(async (req, { sql, project }) => {
  let raw: unknown = null;
  try {
    const text = (await req.text()).slice(0, 4096);
    raw = text.trim() ? JSON.parse(text) : null;
  } catch { /* no body or not JSON: like an older client */ }
  const has = !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.hasOwn(raw, "agent");
  return json(await heartbeat(sql, project, has ? cleanAgent((raw as { agent: unknown }).agent) : undefined));
});
