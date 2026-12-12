import { api, json } from "@/lib/api";
import { pending } from "@/lib/data/items";
import { apiWork } from "@/lib/data/projects";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/pending — answered decisions, Martin's open todos and messages for Claude; `settings` next to the list (not
 * in it — an older client reads only `pending`) = the project's work settings, for the watcher to report a change.
 */
export const GET = api(async (_req, { sql, project }) => json({ pending: await pending(sql, project), settings: apiWork(project.work) }));
