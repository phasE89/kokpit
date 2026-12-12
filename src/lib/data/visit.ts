/**
 * "Od tvé poslední návštěvy" (migration 024): what changed since Martin last said "Mám přečteno". The mark is one value
 * in `settings` (all his devices agree) and moves only by `markVisit` — a page load never moves it (a reload would wipe
 * the block before he read it). The first load with no mark sets it to now and shows nothing. Looking back is capped at
 * VISIT_DAYS (after a long absence the block is "the last 7 days"). Only active projects; built only from what the
 * projects already send. Choice and wording on the page: src/lib/visit.ts. Called only after `requireMartin()`.
 */
import type { Sql } from "../db.ts";
import type { Visit, VisitItem } from "../model.ts";
import { bad } from "../errors.ts";
import { t } from "../i18n.ts";
import { VISIT_DAYS } from "../visit.ts";

export { VISIT_DAYS };
/** Rows of each list sent to the page (it shows 4, a phone 3; the rest is a count). */
export const VISIT_MAX = 20;
const TITLE_MAX = 140;
const RESULT_MAX = 160;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function toVisitItem(r: Record<string, unknown>): VisitItem {
  return {
    id: String(r.id), projectId: String(r.project_id), kind: r.kind as VisitItem["kind"], title: cut(String(r.title), TITLE_MAX),
    status: r.status as VisitItem["status"], answer: (r.answer as string | null) ?? null, priority: Number(r.priority ?? 0),
    due: (r.due as string | null) ?? null, body: (r.body as Record<string, unknown>) ?? {},
    result: typeof r.result === "string" ? cut(r.result, RESULT_MAX) : null, at: String(r.at),
  };
}

export const EMPTY_VISIT: Visit = { mark: null, since: null, capped: false, waiting: [], waitingTotal: 0, done: [], doneTotal: 0, messages: [] };

export async function loadVisit(sql: Sql): Promise<Visit> {
  const [s] = await sql`select visit_mark, greatest(visit_mark, now() - make_interval(days => ${VISIT_DAYS})) as since,
      visit_mark < now() - make_interval(days => ${VISIT_DAYS}) as capped from settings where id = 1`;
  if (!s) return EMPTY_VISIT;
  if (!s.visit_mark) {
    // the first visit: nothing is "new" yet — from now on it will be
    const [r] = await sql`update settings set visit_mark = coalesce(visit_mark, now()) where id = 1 returning visit_mark`;
    return { ...EMPTY_VISIT, mark: String(r.visit_mark) };
  }
  const since = String(s.since);
  const [waiting, done, messages] = await Promise.all([
    // open decisions, Martin's open tasks from Claude, open ideas — created after the mark (an idea awaiting a
    // verdict: changed after it, since that is when it began to wait)
    sql`select x.*, count(*) over () as total from (
          select i.id, i.project_id, i.kind, i.title, i.status, i.answer, i.priority, i.due, null::text as result,
                 jsonb_strip_nulls(jsonb_build_object('druh', i.body->'druh', 'volby', i.body->'volby')) as body,
                 case when i.kind = 'idea' and jsonb_typeof(i.body->'volby') = 'object' and i.body->'volby' <> '{}'::jsonb
                      then greatest(i.created_at, i.updated_at) else i.created_at end as at
          from items i join projects p on p.id = i.project_id and p.archived_at is null
          where (i.kind in ('decision', 'idea') and i.status = 'open')
             or (i.kind = 'todo' and i.owner = 'martin' and i.created_by = 'claude' and i.status in ('open', 'working'))
        ) x where x.at > ${since}
        order by x.at desc, x.id limit ${VISIT_MAX}`,
    // what Claude finished: decisions and ideas done, his own tasks done
    sql`select i.id, i.project_id, i.kind, i.title, i.status, i.answer, i.priority, i.due, i.result,
               jsonb_strip_nulls(jsonb_build_object('druh', i.body->'druh')) as body,
               coalesce(i.done_at, i.updated_at) as at, count(*) over () as total
        from items i join projects p on p.id = i.project_id and p.archived_at is null
        where i.status = 'done' and (i.kind in ('decision', 'idea') or (i.kind = 'todo' and i.owner = 'claude'))
          and coalesce(i.done_at, i.updated_at) > ${since}
        order by at desc, i.id limit ${VISIT_MAX}`,
    sql`select i.project_id, count(*)::int as n, max(i.created_at) as at
        from items i join projects p on p.id = i.project_id and p.archived_at is null
        where i.kind = 'msg' and i.created_by = 'claude' and i.created_at > ${since}
        group by i.project_id order by at desc`,
  ]);
  return {
    mark: String(s.visit_mark), since, capped: !!s.capped,
    waiting: waiting.map(toVisitItem), waitingTotal: Number(waiting[0]?.total ?? 0),
    done: done.map(toVisitItem), doneTotal: Number(done[0]?.total ?? 0),
    messages: messages.map((r) => ({ projectId: String(r.project_id), n: Number(r.n), at: String(r.at) })),
  };
}

/**
 * "Mám přečteno": the mark moves to `seen` — the time of the page data Martin was looking at (what came after it stays
 * new) — never into the future and never back (another device may have moved it further already).
 */
export async function markVisit(sql: Sql, seen: unknown): Promise<string> {
  if (typeof seen !== "string" || seen.length > 40 || !Number.isFinite(Date.parse(seen))) throw bad("invalid_mark", t("Obnov stránku a zkus to znovu."));
  const at = new Date(Date.parse(seen)).toISOString();
  const [r] = await sql`update settings set visit_mark = greatest(coalesce(visit_mark, '-infinity'::timestamptz), least(${at}::timestamptz, now()))
    where id = 1 returning visit_mark`;
  return String(r.visit_mark);
}
