/**
 * Permission prompts of Claude Code answered from Kokpit (migrations 022, 023). The session's hook creates a request
 * with its project token, polls it and takes the answer exactly once; only the owner's session answers. Every state
 * change is a single conditional UPDATE (never read-then-write).
 *
 *   pending ──owner──▶ answered ──hook GET──▶ consumed
 *      │                  │
 *      └──hook DELETE / switch off──▶ withdrawn       (past expires_at: expired, whatever the column still says)
 *
 * No answer deadline: a request waits as long as its hook asks. Liveness instead — every GET of the hook sets
 * `seen_at`; a pending request not seen for PERMIT_SEEN_SEC is gone (the terminal prompt was answered there, Claude
 * exited, the computer sleeps): the page does not show it and the owner cannot answer it. It is not a state: once the
 * hook asks again (the computer woke up), it is live again. `expires_at` is only a 7-day backstop.
 */
import type { Q, Sql } from "../db.ts";
import { KokpitError, notFound } from "../errors.ts";
import { t } from "../i18n.ts";
import { PERMIT_PENDING_MAX, PERMIT_SEEN_SEC, PERMIT_TTL_SEC, validatePermit, type PermitAnswer, type PermitView } from "../permits.ts";
import { audit, type Actor } from "./audit.ts";
import { trimLog } from "./items.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const gone = () => notFound(t("Taková žádost o povolení tu není."));

export type PermitStatus = "pending" | "answered" | "consumed" | "withdrawn" | "expired";

/** Rows of this project still marked pending/answered but past their time get the status they already count as. */
async function markExpired(sql: Q, projectId: string): Promise<void> {
  await sql`update permit_requests set status = 'expired'
    where project_id = ${projectId} and status in ('pending', 'answered') and expires_at <= now()`;
  await sql`delete from permit_requests where project_id = ${projectId} and created_at < now() - interval '7 days'`;
}

export async function remotePermitsOn(sql: Q): Promise<boolean> {
  const [s] = await sql`select remote_permits from settings where id = 1`;
  return !!s?.remote_permits;
}

/**
 * POST /api/v1/permits: a new request of the token's project (seen now). Refused while the owner's switch is off
 * (403 permits_off) and over PERMIT_PENDING_MAX live waiting ones (429 too_many_permits).
 */
export async function createPermit(sql: Sql, projectId: string, raw: unknown): Promise<{ id: string; status: "pending"; terminal: boolean }> {
  const v = validatePermit(raw);
  return sql.begin(async (tx) => {
    // one writer per project at a time, so the cap holds under concurrent hooks
    await tx`select pg_advisory_xact_lock(hashtext(${"permit:" + projectId}))`;
    if (!(await remotePermitsOn(tx))) throw new KokpitError(403, "permits_off", t("Povolování příkazů z Kokpitu je vypnuté (Nastavení). Zeptej se v terminálu."));
    await markExpired(tx, projectId);
    const [{ n }] = await tx`select count(*)::int as n from permit_requests
      where project_id = ${projectId} and status = 'pending' and expires_at > now()
        and seen_at > now() - make_interval(secs => ${PERMIT_SEEN_SEC})`;
    if (Number(n) >= PERMIT_PENDING_MAX) throw new KokpitError(429, "too_many_permits", t("V projektu čeká už {n} žádostí o povolení — počkej na odpověď.", { n: PERMIT_PENDING_MAX }));
    const [r] = await tx`insert into permit_requests (project_id, nonce, tool, summary, kind, terminal, expires_at)
      select ${projectId}, ${v.nonce}, ${v.tool}, ${v.summary}, ${v.kind}, ${v.terminal}, now() + make_interval(secs => ${PERMIT_TTL_SEC})
      where (select remote_permits from settings where id = 1)
      returning id::text`;
    if (!r) throw new KokpitError(403, "permits_off", t("Povolování příkazů z Kokpitu je vypnuté (Nastavení). Zeptej se v terminálu."));
    return { id: String(r.id), status: "pending" as const, terminal: v.terminal !== null };
  }) as Promise<{ id: string; status: "pending"; terminal: boolean }>;
}

/**
 * GET /api/v1/permits/{id}: how the request stands — and the hook's sign of life (a pending request is seen now).
 * An answered, unexpired request moves to `consumed` in the same statement that returns its answer — so the answer
 * leaves the server exactly once; later calls say `consumed` without it. Another project's id = 404.
 */
export async function readPermit(sql: Sql, projectId: string, id: string): Promise<{ id: string; status: PermitStatus; nonce: string; answer?: PermitAnswer; back?: true }> {
  if (!UUID.test(id)) throw gone();
  const [taken] = await sql`update permit_requests set status = 'consumed', consumed_at = now()
    where id = ${id} and project_id = ${projectId} and status = 'answered' and expires_at > now()
    returning id::text, nonce, answer`;
  if (taken) return { id: String(taken.id), status: "answered", nonce: String(taken.nonce), answer: taken.answer as PermitAnswer };
  // `back` = it had dropped off the page (its hook was silent) and is live again: the route wakes the owner's page
  const [seen] = await sql`update permit_requests r set seen_at = now()
    from (select id, seen_at as before from permit_requests where id = ${id}) o
    where r.id = o.id and r.project_id = ${projectId} and r.status = 'pending' and r.expires_at > now()
    returning r.id::text, r.nonce, o.before <= now() - make_interval(secs => ${PERMIT_SEEN_SEC}) as back`;
  if (seen) return { id: String(seen.id), status: "pending", nonce: String(seen.nonce), ...(seen.back ? { back: true as const } : {}) };
  const [r] = await sql`select id::text, nonce, status, expires_at > now() as live from permit_requests where id = ${id} and project_id = ${projectId}`;
  if (!r) throw gone();
  const st = String(r.status) as PermitStatus;
  // answered between the two statements: not delivered yet — the next call takes it
  const status: PermitStatus = (st === "pending" || st === "answered") ? (r.live ? "pending" : "expired") : st;
  return { id: String(r.id), status, nonce: String(r.nonce) };
}

/** DELETE /api/v1/permits/{id}: the hook gives up (it ends, a signal, a local cap). Never undoes a consumed answer. */
export async function withdrawPermit(sql: Sql, projectId: string, id: string): Promise<{ id: string; status: PermitStatus }> {
  if (!UUID.test(id)) throw gone();
  const [w] = await sql`update permit_requests set status = 'withdrawn'
    where id = ${id} and project_id = ${projectId} and status in ('pending', 'answered') and expires_at > now()
    returning id::text`;
  if (w) return { id: String(w.id), status: "withdrawn" };
  const [r] = await sql`select id::text, status, expires_at > now() as live from permit_requests where id = ${id} and project_id = ${projectId}`;
  if (!r) throw gone();
  const st = String(r.status) as PermitStatus;
  return { id: String(r.id), status: (st === "pending" || st === "answered") && !r.live ? "expired" : st };
}

/** For the owner's page: live requests waiting on an answer, of projects in Kokpit, only while the switch is on. */
export async function listPermits(sql: Sql): Promise<PermitView[]> {
  const rows = await sql`select r.id::text, r.project_id::text, r.tool, r.kind, r.summary, r.created_at, r.terminal
    from permit_requests r join projects p on p.id = r.project_id
    where r.status = 'pending' and r.expires_at > now() and p.archived_at is null
      and r.seen_at > now() - make_interval(secs => ${PERMIT_SEEN_SEC})
      and (select remote_permits from settings where id = 1)
    order by r.created_at limit 50`;
  return rows.map((r) => ({
    id: String(r.id), projectId: String(r.project_id), tool: String(r.tool), kind: r.kind as PermitView["kind"], summary: String(r.summary),
    createdAt: new Date(String(r.created_at)).toISOString(), terminal: (r.terminal as PermitView["terminal"]) ?? null,
  }));
}

/**
 * The owner's answer (server action, signed-in session only). Takes only while the request is pending and live (its
 * hook asked within PERMIT_SEEN_SEC — someone still waits for the answer), its project is in Kokpit and the switch is
 * on — one UPDATE. A prompt kept for the terminal (`terminal`, migration 033) takes a deny only: an allow for it is
 * refused here and by the table's own check. Writes one log line (tool name only) and the audit.
 * Returns whether it took.
 */
export async function answerPermit(sql: Sql, id: string, answer: PermitAnswer, ip: string | null, actor: Actor = "martin"): Promise<boolean> {
  if (!UUID.test(id) || (answer !== "allow" && answer !== "deny")) return false;
  return sql.begin(async (tx) => {
    const [r] = await tx`update permit_requests r set status = 'answered', answer = ${answer}, answered_at = now()
      where r.id = ${id} and r.status = 'pending' and r.expires_at > now()
        and r.seen_at > now() - make_interval(secs => ${PERMIT_SEEN_SEC})
        and (r.terminal is null or ${answer} = 'deny')
        and (select remote_permits from settings where id = 1)
        and exists (select 1 from projects p where p.id = r.project_id and p.archived_at is null)
      returning r.project_id::text, r.tool`;
    if (!r) return false;
    const pid = String(r.project_id);
    const title = (answer === "allow" ? t("Povoleno z Kokpitu: {tool}", { tool: String(r.tool) }) : t("Zamítnuto z Kokpitu: {tool}", { tool: String(r.tool) })).slice(0, 300);
    await tx`insert into items (project_id, kind, title, status, created_by) values (${pid}, 'log', ${title}, 'done', 'martin')`;
    await trimLog(tx, pid);
    await audit(tx, { actor, action: "permit.answer", projectId: pid, detail: { answer, tool: String(r.tool) }, ip });
    return true;
  }) as Promise<boolean>;
}

/** The owner's switch. Off withdraws every request still waiting (pending or answered and not yet taken). */
export async function setRemotePermits(sql: Sql, on: boolean, ip: string | null): Promise<{ withdrawn: number }> {
  return sql.begin(async (tx) => {
    await tx`update settings set remote_permits = ${on} where id = 1`;
    const w = on ? [] : await tx`update permit_requests set status = 'withdrawn' where status in ('pending', 'answered') returning id`;
    await audit(tx, { actor: "martin", action: "settings.permits", detail: { on, withdrawn: w.length }, ip });
    return { withdrawn: w.length };
  }) as Promise<{ withdrawn: number }>;
}
