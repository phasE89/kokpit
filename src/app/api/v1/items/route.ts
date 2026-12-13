import { api, content, json } from "@/lib/api";
import { listItems, upsertItems } from "@/lib/data/items";
import { pushAfter } from "@/lib/push/after";
import type { PushEvent } from "@/lib/push/events";

export const dynamic = "force-dynamic";

/** GET /api/v1/items?kind=&status= — the project's items (logs only the last 30 days). */
export const GET = api(async (req, { sql, project }) => {
  const u = new URL(req.url);
  return json({ items: await listItems(sql, project, { kind: u.searchParams.get("kind"), status: u.searchParams.get("status") }) });
});

/** PUT /api/v1/items — upsert by key; all or nothing. What waits on Martin goes out as a push after the response. */
export const PUT = api(async (req, { sql, project }) => {
  const events: PushEvent[] = [];
  const results = await upsertItems(sql, project, await content(req), events);
  pushAfter(sql, project, events);
  return json({ results });
});
