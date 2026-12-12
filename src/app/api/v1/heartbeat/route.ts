import { api, json } from "@/lib/api";
import { heartbeat } from "@/lib/data/items";
import { cleanAgent } from "@/lib/agent";
import { keepBeat, quietBeat } from "@/lib/quiet";

export const dynamic = "force-dynamic";

/** The agent a heartbeat names: a cleaned string ("" too); undefined = no key, no body or not JSON (an older client). */
async function agentIn(req: Request): Promise<string | undefined> {
  let raw: unknown = null;
  try {
    const text = (await req.text()).slice(0, 4096);
    raw = text.trim() ? JSON.parse(text) : null;
  } catch { /* no body or not JSON: like an older client */ }
  const has = !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.hasOwn(raw, "agent");
  return has ? cleanAgent((raw as { agent: unknown }).agent) : undefined;
}

/**
 * POST /api/v1/heartbeat — "Claude je u toho". Optional body `{"agent": "Codex"}` (migration 028): a string is cleaned
 * and stored ("" too); no key, no body or a body that is not JSON (an older client) leaves the stored agent as it is.
 *
 * A watcher sends this every 2 minutes. Once a heartbeat of the project went through the database (first setup over,
 * the same agent), the next ones are only noted in the cache and written to the project when the owner's page is
 * loaded (src/lib/quiet.ts; `x-kokpit-quiet: 1`).
 */
export const POST = api(async (req, { sql, project, token, before }) => {
  const agent = await agentIn(req);
  const r = await heartbeat(sql, project, agent);
  if (r.setup === "done") await keepBeat(token, project.id, agent ?? project.agent ?? null, before);
  return json(r);
}, {
  calm: true,
  quiet: async (req, token) => {
    const r = await quietBeat(token, await agentIn(req.clone()));
    return r ? json(r, 200, { "x-kokpit-quiet": "1" }) : null;
  },
});
