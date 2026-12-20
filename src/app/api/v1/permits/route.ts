import { api, content, json } from "@/lib/api";
import { createPermit } from "@/lib/data/permits";
import { pushAfter } from "@/lib/push/after";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/permits {nonce, tool, kind, summary} — the project's Claude Code hook (`kokpit.py permit`) asks the owner
 * to allow one tool call. 201 {id, status: "pending"} — no deadline: it waits while the hook keeps asking (GET = seen);
 * 403 permits_off while the owner's switch is off; 429 too_many_permits.
 * With `terminal` (why) it is a prompt the hook keeps for the terminal: filed so that the owner learns the session
 * waits, and can deny it — it can never be allowed from here (migration 033).
 * The push says only "<project>: Claude čeká na povolení" (or "… čeká v terminálu") — never the command.
 */
export const POST = api(async (req, { sql, project }) => {
  const r = await createPermit(sql, project.id, await content(req, ["nonce"]));
  pushAfter(sql, project, [{ kind: "permit", itemId: r.id, ...(r.terminal ? { terminal: true } : {}) }]);
  return json({ id: r.id, status: r.status }, 201);
});
