import { api, content, json } from "@/lib/api";
import { createPermit } from "@/lib/data/permits";
import { pushAfter } from "@/lib/push/after";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/permits {nonce, tool, kind, summary} — the project's Claude Code hook (`kokpit.py permit`) asks the owner
 * to allow one tool call. 201 {id, status: "pending"} — no deadline: it waits while the hook keeps asking (GET = seen);
 * 403 permits_off while the owner's switch is off; 429 too_many_permits.
 * The push says only "<project>: Claude čeká na povolení" — never the command.
 */
export const POST = api(async (req, { sql, project }) => {
  const r = await createPermit(sql, project.id, await content(req, ["nonce"]));
  pushAfter(sql, project, [{ kind: "permit", itemId: r.id }]);
  return json(r, 201);
});
