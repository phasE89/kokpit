import { api, content, json } from "@/lib/api";
import { addLog } from "@/lib/data/items";

export const dynamic = "force-dynamic";

/** POST /api/v1/log {title, result?, area?} */
export const POST = api(async (req, { sql, project }) => json(await addLog(sql, project, await content(req)), 201));
