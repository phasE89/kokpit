import { api } from "@/lib/api";
import { pending } from "@/lib/data/items";
import { apiWork } from "@/lib/data/projects";
import { keepPending, quietPending } from "@/lib/quiet";

export const dynamic = "force-dynamic";

const H = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };

/**
 * GET /api/v1/pending — answered decisions, Martin's open todos and messages for Claude; `settings` next to the list (not
 * in it — an older client reads only `pending`) = the project's work settings, for the watcher to report a change.
 *
 * A watcher asks this every 20 s. While nothing is written for the project the last answer is repeated without the
 * database (src/lib/quiet.ts; the header `x-kokpit-quiet: 1` marks such an answer).
 */
export const GET = api(async (_req, { sql, project, token, before }) => {
  const text = JSON.stringify({ pending: await pending(sql, project), settings: apiWork(project.work) });
  await keepPending(token, project.id, text, before);
  return new Response(text, { headers: H });
}, {
  quiet: async (_req, token) => {
    const text = await quietPending(token);
    return text === null ? null : new Response(text, { headers: { ...H, "x-kokpit-quiet": "1" } });
  },
});
