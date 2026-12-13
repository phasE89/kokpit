import { api, content, json, keyParam } from "@/lib/api";
import { setFields } from "@/lib/data/items";
import { pushAfter } from "@/lib/push/after";
import type { PushEvent } from "@/lib/push/events";

export const dynamic = "force-dynamic";

/** POST /api/v1/items/{key}/set {status?, result?, priority?, due?, title?, sort?, owner?, area?, grp?} */
export const POST = api(async (req, { sql, project }, p) => {
  const events: PushEvent[] = [];
  const item = await setFields(sql, project, keyParam(p), await content(req), events);
  pushAfter(sql, project, events);
  return json({ item });
});
