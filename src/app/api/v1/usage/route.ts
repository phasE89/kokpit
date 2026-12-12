import { api, body, json } from "@/lib/api";
import { readUsage, saveUsage } from "@/lib/data/usage";

export const dynamic = "force-dynamic";

/**
 * Claude plan usage (5-hour and weekly limit), shared by the whole Kokpit: any project's token may send it.
 * POST {five_hour?, week?, limits?, account?, email?, measured_at, source?} → {stored, measured_at}; GET → the stored
 * figure (without the e-mail) or null.
 */
export const POST = api(async (req, { sql }) => json(await saveUsage(sql, await body(req))));
export const GET = api(async (_req, { sql }) => json({ usage: await readUsage(sql) }));
