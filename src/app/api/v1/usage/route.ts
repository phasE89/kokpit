import { api, body, json } from "@/lib/api";
import { readUsage, saveUsage } from "@/lib/data/usage";
import { validateUsage } from "@/lib/usage";
import { keepUsage, quietOn, quietUsage } from "@/lib/quiet";

export const dynamic = "force-dynamic";

/**
 * Claude plan usage (5-hour and weekly limit), shared by the whole Kokpit: any project's token may send it.
 * POST {five_hour?, week?, limits?, account?, email?, measured_at, source?} → {stored, measured_at}; GET → the stored
 * figure (without the e-mail) or null.
 *
 * A watcher sends it every 5 minutes. After one figure of a token went through the database, the next valid ones wait
 * in the cache and are written when the owner's page is loaded (src/lib/quiet.ts; `x-kokpit-quiet: 1`).
 */
export const POST = api(async (req, { sql, project, token, before }) => {
  const r = await saveUsage(sql, await body(req));
  await keepUsage(token, project.id, before);
  return json(r);
}, {
  calm: true,
  quiet: async (req, token) => {
    if (!(await quietOn()) || Number(req.headers.get("content-length") ?? 0) > 20_000) return null;
    let raw: unknown;
    try { raw = JSON.parse((await req.clone().text()).slice(0, 20_000)); } catch { return null; }
    const { usage } = validateUsage(raw, Date.now());
    if (!usage) return null; // the database path says what is wrong with it
    const r = await quietUsage(token, raw, usage.measured_at);
    return r ? json(r, 200, { "x-kokpit-quiet": "1" }) : null;
  },
});
export const GET = api(async (_req, { sql }) => json({ usage: await readUsage(sql) }));
