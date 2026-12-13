import { api, content, json } from "@/lib/api";
import { postClaudeMessage } from "@/lib/data/messages";
import { pushAfter } from "@/lib/push/after";
import type { PushEvent } from "@/lib/push/events";

export const dynamic = "force-dynamic";

/** POST /api/v1/messages {text, obrazky?, odkaz?, souvisi?, odpovedi?, odpoved_na?} — a message from the session to Martin (with answers = a push; `odpoved_na` = the id of the message it answers, same project). */
export const POST = api(async (req, { sql, project }) => {
  const events: PushEvent[] = [];
  const r = await postClaudeMessage(sql, project, await content(req), events);
  pushAfter(sql, project, events);
  return json(r, 201);
});
