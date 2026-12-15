/**
 * Replies between messages (`body.odpoved_na` = the id of another message of the same project, src/lib/msgreply.ts):
 * the check on write and the resolved previews on read. Never across projects: every query is bound to the project.
 */
import type { Q } from "../db.ts";
import { bad } from "../errors.ts";
import type { Item } from "../model.ts";
import { MSG_ID_RE, replySnippet, type ReplyPreview } from "../msgreply.ts";
import { t } from "../i18n.ts";

/**
 * `odpoved_na` as sent: missing / null / "" = no reply; otherwise a message id (else 400 `invalid_message`), lowered.
 * The message itself is checked by `checkReply` inside the writing transaction.
 */
export function parseReplyId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || !MSG_ID_RE.test(raw)) {
    throw bad("invalid_message", t("Odpověď musí odkazovat na id zprávy (UUID)."), [{ path: "odpoved_na", message: t("id zprávy téhož projektu") }]);
  }
  return raw.toLowerCase();
}

/** The message a reply points to must be a message of this project (another project's, an item, a gone one = 400). */
export async function checkReply(tx: Q, projectId: string, id: string): Promise<void> {
  const [r] = await tx`select 1 from items where id = ${id}::uuid and project_id = ${projectId} and kind = 'msg'`;
  if (!r) {
    throw bad("unknown_message", t("Zpráva „{id}“ v projektu není — odpovědět jde jen na zprávu téhož projektu.", { id }),
      [{ path: "odpoved_na", message: t("id zprávy téhož projektu") }]);
  }
}

/** Previews of the given message ids (only messages of this project; the others come back as unavailable). */
export async function replyPreviews(sql: Q, projectId: string, ids: string[]): Promise<Map<string, ReplyPreview>> {
  const want = [...new Set(ids.filter((x) => MSG_ID_RE.test(x)).map((x) => x.toLowerCase()))];
  const out = new Map<string, ReplyPreview>();
  if (!want.length) return out;
  const rows = await sql`select id::text, created_by, title, body->>'text' as text,
      case when jsonb_typeof(body->'obrazky') = 'array' then jsonb_array_length(body->'obrazky') else 0 end as images
    from items where project_id = ${projectId} and kind = 'msg' and id = any(${want}::uuid[])`;
  for (const r of rows) {
    const by = r.created_by === "martin" ? "martin" : "claude";
    out.set(String(r.id), { id: String(r.id), created_by: by, text: replySnippet(r.text ?? (Number(r.images) ? "" : r.title), Number(r.images)) });
  }
  for (const id of want) if (!out.has(id)) out.set(id, { id, created_by: null, text: null });
  return out;
}

/** The id a stored message body replies to, or null. */
export const replyIdOf = (body: Record<string, unknown>): string | null =>
  typeof body.odpoved_na === "string" && MSG_ID_RE.test(body.odpoved_na) ? body.odpoved_na.toLowerCase() : null;

/** Adds `body._odpoved_na` (the resolved preview) to messages that reply to another one — for the page. */
export async function withReplies(sql: Q, projectId: string, items: Item[]): Promise<Item[]> {
  const ids = items.map((i) => replyIdOf(i.body)).filter((x): x is string => !!x);
  if (!ids.length) return items;
  const by = await replyPreviews(sql, projectId, ids);
  return items.map((i) => {
    const id = replyIdOf(i.body);
    return id && by.has(id) ? { ...i, body: { ...i.body, _odpoved_na: by.get(id) } } : i;
  });
}

const ASK_HINTS = 3;

/**
 * The session's own questions that still wait on Martin, for each of his messages not yet seen by it (/pending):
 * `{<message id>: [{id, text}]}` — the questions asked before that message, oldest first, the newest ASK_HINTS of
 * them. The watcher shows them with the message, so the session can say whether it has its answer.
 */
export async function waitingQuestionsFor(sql: Q, projectId: string, messageIds: string[]): Promise<Map<string, { id: string; text: string }[]>> {
  const out = new Map<string, { id: string; text: string }[]>();
  const ids = messageIds.filter((x) => MSG_ID_RE.test(x));
  if (!ids.length) return out;
  const rows = await sql`select m.id::text as mid, q.id::text as qid, q.title, q.body->>'text' as text
    from items m join items q on q.project_id = m.project_id and q.kind = 'msg' and q.created_by = 'claude' and q.answered_at is null
      and q.body->'odpovedi'->0 is not null and q.created_at < m.created_at
    where m.project_id = ${projectId} and m.id = any(${ids}::uuid[]) and m.kind = 'msg' and m.created_by = 'martin'
    order by q.created_at`;
  for (const r of rows) {
    const list = out.get(String(r.mid)) ?? [];
    list.push({ id: String(r.qid), text: replySnippet(r.text ?? r.title) });
    out.set(String(r.mid), list.slice(-ASK_HINTS));
  }
  return out;
}

/**
 * The session's questions that still wait although Martin has written in the project since — the ones the session may
 * close (the same condition as `markAnsweredByClaude`): oldest first, the newest ASK_HINTS of them. They come back with
 * every message the session sends (POST /messages `otazky`), so a session that answered him and left its question open
 * is asked once more: a question he had reacted to in his own words stayed highlighted, because the session had kept
 * it for a later "yes" (owner 15. 12. 2026: "pořád to tam visí").
 */
export async function answerableQuestions(sql: Q, projectId: string): Promise<{ id: string; text: string }[]> {
  const rows = await sql`select q.id::text, q.title, q.body->>'text' as text from items q
    where q.project_id = ${projectId} and q.kind = 'msg' and q.created_by = 'claude' and q.answered_at is null
      and q.body->'odpovedi'->0 is not null
      and exists (select 1 from items m where m.project_id = q.project_id and m.kind = 'msg' and m.created_by = 'martin'
                  and m.created_at > q.created_at)
    order by q.created_at desc limit ${ASK_HINTS}`;
  return rows.reverse().map((r) => ({ id: String(r.id), text: replySnippet(r.text ?? r.title) }));
}
