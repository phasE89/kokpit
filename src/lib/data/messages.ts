/**
 * Messages between Martin and a project's Claude session (items of kind 'msg', text in body.text). Claude's are stored
 * closed ('done' — never open work); Martin's stay 'open' until the session marks them seen, which is what /pending
 * reads. The session guard (002, 005) refuses a session writing, changing or deleting Martin's messages.
 *
 * A question (migration 031): a session's message with quick replies (`body.odpovedi`) waits on Martin until
 * `answered_at` is set. Two things set it: his reply to it (a quick reply, or his own words sent as a reply — "Jinak…"
 * or "Odpovědět" on its bubble), and the session itself once it has judged a message of his an answer
 * (`markAnsweredByClaude`, migration 032) — a message he writes without picking the question closes nothing by
 * itself, and the session can close a question only after he wrote something since it was asked. More messages from
 * the session never close it (owner 15. 12. 2026: "má u té zprávy viset, dokud agent nevyhodnotí, že jsem mu
 * odpověděl, ať už zprávou, nebo tlačítkem").
 */
import { eventOfMessage, type PushEvent } from "../push/events.ts";
import type { Q, Sql } from "../db.ts";
import { ITEM_COLS, toItem } from "./rows.ts";
import { actorOf, asProject } from "./items.ts";
import { audit } from "./audit.ts";
import { bad, conflict, notFound } from "../errors.ts";
import { cleanLine, cleanText } from "../text.ts";
import { KEY_RE, MSG_MAX, validateMessage } from "../validate.ts";
import type { Item, Project } from "../model.ts";
import { parseSettings } from "../msgsettings.ts";
import { t } from "../i18n.ts";
import { answerableQuestions, checkReply, parseReplyId, replyPreviews, withReplies } from "./replies.ts";
import { settleWaiting } from "./progress.ts";

/** Messages kept per project and author (older ones are deleted when a new one arrives). */
export const MSG_KEEP = 1000;
export const MSG_PAGE = 50;
const UUID = /^[0-9a-f-]{36}$/;

const titleOf = (text: string) => {
  const first = cleanLine(text.split("\n").find((l) => l.trim()) ?? text);
  return first.length > 120 ? `${first.slice(0, 119)}…` : first || t("Zpráva");
};

/** The item a message is about (`body.souvisi` = its key): only an item of the same project, never a message. */
export type MsgRel = { key: string; id: string; title: string; kind: string; jira: string | null };

async function relOf(tx: Q, projectId: string, key: string): Promise<MsgRel> {
  const [r] = await tx`select id::text, key, title, kind, body->>'jira' as jira from items
    where project_id = ${projectId} and key = ${key} and kind <> 'msg'`;
  if (!r) throw bad("unknown_item", t("Položka „{key}“ v projektu není — zpráva jde navázat jen na položku téhož projektu.", { key }), [{ path: "souvisi", message: t("klíč položky v tomto projektu") }]);
  return { key: String(r.key), id: String(r.id), title: String(r.title), kind: String(r.kind), jira: r.jira ? String(r.jira) : null };
}

/**
 * Adds `body._rel` (the linked item's id, title, kind, Jira key) to messages that have `souvisi` — for the chip and the
 * thread — and `body._odpoved_na` (the preview of the message it answers) to replies.
 */
async function withRel(sql: Q, projectId: string, list: Item[]): Promise<Item[]> {
  const items = await withReplies(sql, projectId, list);
  const keys = [...new Set(items.map((i) => i.body.souvisi).filter((k): k is string => typeof k === "string"))];
  if (!keys.length) return items;
  const rows = await sql`select id::text, key, title, kind, body->>'jira' as jira from items
    where project_id = ${projectId} and kind <> 'msg' and key = any(${keys}::text[])`;
  const by = new Map(rows.map((r) => [String(r.key), { key: String(r.key), id: String(r.id), title: String(r.title), kind: String(r.kind), jira: r.jira ? String(r.jira) : null }]));
  return items.map((i) => (typeof i.body.souvisi === "string" && by.has(i.body.souvisi) ? { ...i, body: { ...i.body, _rel: by.get(i.body.souvisi) } } : i));
}

/** A question of the session that still waits on Martin, as a condition on `items` (matches the index of 031). */
const OPEN_QUESTION = (sql: Q, projectId: string) => sql`project_id = ${projectId} and kind = 'msg' and created_by = 'claude'
  and answered_at is null and body->'odpovedi'->0 is not null`;

/** The questions of a project that wait on Martin, oldest first (the newest 50): `{id, at}`. */
export async function openQuestions(sql: Q, projectId: string): Promise<{ id: string; at: string }[]> {
  if (!UUID.test(projectId)) throw notFound();
  const rows = await sql`select id::text, created_at from items where ${OPEN_QUESTION(sql, projectId)} order by created_at desc limit 50`;
  return rows.map((r) => ({ id: String(r.id), at: new Date(r.created_at as string).toISOString() })).reverse();
}

/**
 * POST /api/v1/messages/{id}/answered — the session has judged that Martin answered its question in his own words
 * (a message that is no reply to it): the question stops waiting on him. Refused (409) while he has written nothing in
 * the project since the question was asked — a session cannot take a question back unanswered. Idempotent (the audit
 * notes only the time it really closed); a message that is not a question of this project = 404.
 */
export async function markAnsweredByClaude(sql: Sql, project: Project, id: string) {
  if (!UUID.test(id)) throw notFound();
  return asProject(sql, project, async (tx) => {
    const [q] = await tx`select q.answered_at is null as waits,
        exists (select 1 from items m where m.project_id = q.project_id and m.kind = 'msg' and m.created_by = 'martin'
                and m.created_at > q.created_at) as said
      from items q where q.id = ${id}::uuid and q.project_id = ${project.id} and q.kind = 'msg' and q.created_by = 'claude'
        and q.body->'odpovedi'->0 is not null`;
    if (!q) throw notFound(t("Taková otázka tu není."));
    if (q.waits) {
      if (!q.said) throw conflict("not_answered", t("Majitel od té otázky nic nenapsal — zavře ji až jeho odpověď."));
      const closed = await tx`update items set answered_at = now() where id = ${id}::uuid and ${OPEN_QUESTION(tx, project.id)} returning id`;
      if (closed.length) await audit(tx, { actor: actorOf(project), action: "msg.question_answered", projectId: project.id });
    }
    return { id, answered: true };
  });
}

/** POST /api/v1/messages — Claude writes to Martin. */
export async function postClaudeMessage(sql: Sql, project: Project, raw: unknown, events?: PushEvent[]) {
  const v = validateMessage(raw);
  if (!v.body) throw bad("invalid_message", t("Zpráva není v pořádku — nic se nezapsalo."), v.errors);
  const body = v.body;
  return asProject(sql, project, async (tx) => {
    if (typeof body.souvisi === "string") await relOf(tx, project.id, body.souvisi);
    if (typeof body.odpoved_na === "string") {
      await checkReply(tx, project.id, body.odpoved_na);
      // answering the owner's message means the session read it: it leaves /pending (a session without a watcher
      // picks messages up with `pending`, which marks nothing — found 12. 12. 2026: it got the same message every turn)
      await tx`update items set status = 'done', done_at = now() where id = ${body.odpoved_na}::uuid and project_id = ${project.id}
        and kind = 'msg' and created_by = 'martin' and status = 'open'`;
    }
    const refs = Array.isArray(body.obrazky) ? (body.obrazky as { asset: string }[]).map((o) => o.asset) : [];
    if (refs.length) {
      const found = new Set((await tx`select id::text from assets where project_id = ${project.id} and id = any(${refs}::uuid[])`).map((r) => String(r.id)));
      const missing = refs.filter((r) => !found.has(r));
      if (missing.length) throw conflict("unknown_asset", t("Obrázek s tímhle id v projektu není — nahraj ho přes POST /api/v1/assets."), missing);
    }
    const [r] = await tx`insert into items (project_id, kind, title, body, status, done_at, created_by)
      values (${project.id}, 'msg', ${titleOf(String(body.text))}, ${tx.json(body as never)}, 'done', now(), 'claude')
      returning id::text, created_at`;
    await tx`delete from items where id in (select id from items where project_id = ${project.id} and kind = 'msg' and created_by = 'claude'
      order by created_at desc offset ${MSG_KEEP})`;
    events?.push(eventOfMessage(String(r.id), body));
    // its questions he has written after and that still wait: the client reminds the session of them (replies.ts)
    const asks = await answerableQuestions(tx, project.id);
    return { id: String(r.id), created_at: String(r.created_at), ...(asks.length ? { otazky: asks } : {}) };
  });
}

/** POST /api/v1/messages/{id}/seen — the session has read Martin's message (it leaves /pending). Idempotent. */
export async function markSeenByClaude(sql: Sql, project: Project, id: string) {
  if (!UUID.test(id)) throw notFound();
  return asProject(sql, project, async (tx) => {
    const [r] = await tx`select status from items where id = ${id} and project_id = ${project.id} and kind = 'msg' and created_by = 'martin'`;
    if (!r) throw notFound(t("Taková zpráva od majitele tu není."));
    if (r.status === "open") await tx`update items set status = 'done', done_at = now() where id = ${id}`;
    return { id, seen: true };
  });
}

/**
 * Martin writes from the Zprávy tab or an item's thread (a short text; the session sees it in /pending).
 * `rawSettings` = the message settings (`{model, effort}`, msgsettings.ts): who should do it and how thoroughly; missing = Auto.
 * `rawReply` = the id of the message this one answers (`body.odpoved_na`; a message of the same project, else 400).
 */
export async function postMartinMessage(sql: Sql, projectId: string, rawText: unknown, ip: string | null, rawImages: unknown = [], rawSouvisi: unknown = null, rawSettings: unknown = null, rawReply: unknown = null): Promise<Item> {
  if (!UUID.test(projectId)) throw notFound();
  const ps = parseSettings(rawSettings);
  if (ps.error) throw bad("invalid_model", ps.error);
  const { model, effort } = ps.settings;
  const text = typeof rawText === "string" ? cleanText(rawText).trim() : "";
  const images = Array.isArray(rawImages) ? [...new Set(rawImages.filter((x): x is string => typeof x === "string"))] : [];
  if (images.length > MSG_MAX.images) throw bad("invalid_message", t("Nejvýš {n} obrázky na zprávu.", { n: MSG_MAX.images }));
  if (images.some((x) => !UUID.test(x))) throw bad("invalid_message", t("Obrázek není v pořádku."));
  if (!text && !images.length) throw bad("invalid_message", t("Napiš text zprávy."));
  if (text.length > MSG_MAX.martin) throw bad("invalid_message", t("Zpráva má nejvýš {max} znaků.", { max: MSG_MAX.martin }));
  const souvisi = rawSouvisi === null || rawSouvisi === undefined || rawSouvisi === "" ? null : rawSouvisi;
  if (souvisi !== null && (typeof souvisi !== "string" || !KEY_RE.test(souvisi))) throw bad("invalid_message", t("Položka zprávy není v pořádku."));
  const replyTo = parseReplyId(rawReply);
  return sql.begin(async (tx) => {
    const [p] = await tx`select id from projects where id = ${projectId} and archived_at is null`;
    if (!p) throw notFound(t("Projekt tu není."));
    if (images.length) {
      const found = new Set((await tx`select id::text from assets where project_id = ${projectId} and id = any(${images}::uuid[])`).map((r) => String(r.id)));
      if (images.some((x) => !found.has(x))) throw bad("invalid_message", t("Obrázek se nenašel — nahraj ho znovu."));
    }
    const rel = souvisi ? await relOf(tx, projectId, souvisi) : null;
    if (replyTo) {
      await checkReply(tx, projectId, replyTo);
      // a reply to a question of the session answers it: it stops waiting on him (migration 031)
      await tx`update items set answered_at = now() where id = ${replyTo}::uuid and ${OPEN_QUESTION(tx, projectId)}`;
    }
    const body = { text, ...(images.length ? { obrazky: images.map((asset) => ({ popis: "", asset })) } : {}), ...(rel ? { souvisi: rel.key } : {}), ...(replyTo ? { odpoved_na: replyTo } : {}) };
    const [r] = await tx`insert into items (project_id, kind, title, body, status, model, effort, created_by)
      values (${projectId}, 'msg', ${text ? titleOf(text) : t("Obrázek")}, ${tx.json(body as never)}, 'open', ${model}, ${effort}, 'martin') returning ${tx(ITEM_COLS)}`;
    await tx`delete from items where id in (select id from items where project_id = ${projectId} and kind = 'msg' and created_by = 'martin'
      order by created_at desc offset ${MSG_KEEP})`;
    // reading the tab and writing in it means everything before is read
    await tx`update projects set messages_seen_at = now() where id = ${projectId}`;
    // he wrote again, so he has seen what waited on him: it no longer shines as "Čeká na tebe"
    await settleWaiting(tx, { projectId });
    await audit(tx, { actor: "martin", action: "msg.send", projectId, itemKey: rel?.key ?? null, detail: { chars: text.length, images: images.length, model: model ?? undefined, effort: effort ?? undefined }, ip });
    const it = toItem(r);
    const reply = replyTo ? (await replyPreviews(tx, projectId, [replyTo])).get(replyTo) : undefined;
    return { ...it, body: { ...it.body, ...(rel ? { _rel: rel } : {}), ...(reply ? { _odpoved_na: reply } : {}) } };
  }) as Promise<Item>;
}

/**
 * Messages of a project, oldest first: the newest page, an older page (`before`), or only what is newer than
 * `after` (the poll of an open Zprávy tab — usually nothing).
 */
export async function listMessages(sql: Sql, projectId: string, opt: { before?: string | null; after?: string | null } = {}): Promise<{ items: Item[]; more: boolean }> {
  if (!UUID.test(projectId)) throw notFound();
  if (opt.after) {
    const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${projectId} and kind = 'msg' and created_at > ${opt.after}::timestamptz
      order by created_at limit 200`;
    return { items: await withRel(sql, projectId, rows.map(toItem)), more: false };
  }
  const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${projectId} and kind = 'msg'
    ${opt.before ? sql`and created_at < ${opt.before}::timestamptz` : sql``}
    order by created_at desc limit ${MSG_PAGE + 1}`;
  return { items: await withRel(sql, projectId, rows.slice(0, MSG_PAGE).map(toItem).reverse()), more: rows.length > MSG_PAGE };
}

/**
 * The poll's second question: which of Martin's messages the open tab still shows as waiting (`ids`) has the session
 * read since — `{id, at}` each (the 👍 under his bubble). Only his messages of this project; at most 200 ids.
 */
export async function seenMessages(sql: Sql, projectId: string, ids: unknown): Promise<{ id: string; at: string }[]> {
  if (!UUID.test(projectId)) throw notFound();
  const list = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, 200) : [];
  if (!list.length) return [];
  const rows = await sql`select id::text, coalesce(done_at, updated_at) as at from items
    where project_id = ${projectId} and kind = 'msg' and created_by = 'martin' and status <> 'open' and id = any(${list}::uuid[])`;
  return rows.map((r) => ({ id: String(r.id), at: String(r.at) }));
}

/** The thread of one item: every message (Martin's and Claude's) with `souvisi` = its key, oldest first (the newest 100). */
export async function itemThread(sql: Sql, projectId: string, key: string): Promise<Item[]> {
  if (!UUID.test(projectId) || !KEY_RE.test(key)) throw notFound();
  const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${projectId} and kind = 'msg' and body->>'souvisi' = ${key}
    order by created_at desc limit 100`;
  return withRel(sql, projectId, rows.map(toItem).reverse());
}

/** Martin opened the Zprávy tab: Claude's messages until now are read. */
/**
 * Martin has seen the project's messages. `upTo` = the id of the newest message his page has shown: read reaches to
 * that message and never back — not to "now". The call may arrive late (the page's requests queue up, a slow
 * network), and a message that came meanwhile was never on his screen: with "now" it counted as read and nothing
 * told him about it (owner 15. 12. 2026: "jako by se ty nové zprávy hned přečetly"). Without `upTo`: now, as before.
 */
export async function markMessagesRead(sql: Sql, projectId: string, upTo: unknown = null) {
  if (!UUID.test(projectId)) throw notFound();
  if (upTo === null || upTo === undefined) {
    await sql`update projects set messages_seen_at = now() where id = ${projectId}`;
    return {};
  }
  if (typeof upTo !== "string" || !UUID.test(upTo)) throw notFound();
  await sql`update projects p set messages_seen_at = m.created_at from items m
    where p.id = ${projectId} and m.id = ${upTo}::uuid and m.project_id = p.id and m.kind = 'msg'
      and (p.messages_seen_at is null or p.messages_seen_at < m.created_at)`;
  return {};
}

/** A project's unread messages (the session's, after Martin's last look) — the same count as the page data carries. */
export async function unreadMessages(sql: Q, projectId: string): Promise<number> {
  if (!UUID.test(projectId)) throw notFound();
  const [r] = await sql`select count(*)::int as n from items m join projects p on p.id = m.project_id
    where p.id = ${projectId} and m.kind = 'msg' and m.created_by = 'claude'
      and m.created_at > coalesce(p.messages_seen_at, '-infinity'::timestamptz)`;
  return Number(r?.n ?? 0);
}

/**
 * Unread messages of every active project and the database's time of the count — asked every 15 s by the open page
 * (with the work settings), so a message in a project he has left shows on that project within seconds, not with
 * the page data two minutes later. `asks`: how many questions wait on his answer (the dot on the messages' badge) —
 * only projects that have one are listed. `newest`: the time of the newest message of an agent in any active project
 * ("" = none) — what the page's sound goes by: it moves even when the message opens in front of him, already read.
 * `newestAsk`: the same for what waits on him — a question with quick replies or an open decision.
 */
export async function unreadByProject(sql: Q): Promise<{ now: string; unread: Record<string, number>; asks: Record<string, number>; newest: string; newestAsk: string }> {
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : "");
  const [r] = await sql`select now() as now, coalesce(jsonb_object_agg(x.id, x.n), '{}'::jsonb) as unread,
      coalesce(jsonb_object_agg(x.id, x.a) filter (where x.a > 0), '{}'::jsonb) as asks, max(x.last) as newest, max(x.ask) as newest_ask from (
      select p.id::text as id,
        (select count(*)::int from items m where m.project_id = p.id and m.kind = 'msg' and m.created_by = 'claude'
           and m.created_at > coalesce(p.messages_seen_at, '-infinity'::timestamptz)) as n,
        (select count(*)::int from items m where m.project_id = p.id and m.kind = 'msg' and m.created_by = 'claude'
           and m.answered_at is null and m.body->'odpovedi'->0 is not null) as a,
        (select max(m.created_at) from items m where m.project_id = p.id and m.kind = 'msg' and m.created_by = 'claude') as last,
        (select max(m.created_at) from items m where m.project_id = p.id and m.created_by = 'claude'
           and ((m.kind = 'msg' and m.body->'odpovedi'->0 is not null) or (m.kind = 'decision' and m.status = 'open'))) as ask
      from projects p where p.archived_at is null) x`;
  return { now: new Date(r.now as string).toISOString(), unread: r.unread as Record<string, number>, asks: r.asks as Record<string, number>,
    newest: iso(r.newest), newestAsk: iso(r.newest_ask) };
}
