/** Audit log and rate buckets. */
import type { Q, Sql } from "../db.ts";

export type Actor = "martin" | "anon" | `project:${string}`;

export async function audit(
  sql: Q,
  e: { actor: Actor; action: string; projectId?: string | null; itemKey?: string | null; detail?: Record<string, unknown>; ip?: string | null },
): Promise<void> {
  const detail = JSON.stringify(e.detail ?? {}).length > 3800 ? { cut: true } : e.detail ?? {};
  await sql`insert into audit_log (actor, project_id, action, item_key, detail, ip)
    values (${e.actor}, ${e.projectId ?? null}, ${e.action.slice(0, 60)}, ${e.itemKey?.slice(0, 200) ?? null},
            ${sql.json(detail as never)}, ${e.ip?.slice(0, 64) ?? null})`;
}

export type AuditEntry = { id: string; at: string; actor: string; project: string | null; action: string; itemKey: string | null; detail: Record<string, unknown>; ip: string | null };

export async function auditList(sql: Sql, limit = 150): Promise<AuditEntry[]> {
  const rows = await sql`select a.id::text, a.at, a.actor, p.name as project, a.action, a.item_key, a.detail, a.ip
    from audit_log a left join projects p on p.id = a.project_id order by a.at desc, a.id desc limit ${limit}`;
  return rows.map((r) => ({
    id: String(r.id), at: String(r.at), actor: String(r.actor), project: (r.project as string) ?? null, action: String(r.action),
    itemKey: (r.item_key as string) ?? null, detail: (r.detail as Record<string, unknown>) ?? {}, ip: (r.ip as string) ?? null,
  }));
}

/**
 * Fixed-window counter: +1 in the bucket's current window; `ok` false once over `limit`. Old windows are removed now
 * and then (2 % of calls) together with old login attempts.
 */
export async function hit(sql: Sql, bucket: string, limit: number, windowSec: number): Promise<{ ok: boolean; retryAfter: number }> {
  const [r] = await sql`
    insert into rate_buckets (bucket, window_start, hits)
    values (${bucket}, to_timestamp(floor(extract(epoch from now()) / ${windowSec}) * ${windowSec}), 1)
    on conflict (bucket, window_start) do update set hits = rate_buckets.hits + 1
    returning hits, ceil(extract(epoch from (window_start + make_interval(secs => ${windowSec}) - now())))::int as left_s`;
  if (Math.random() < 0.02) {
    await sql`delete from rate_buckets where window_start < now() - interval '1 day'`;
    await sql`delete from login_attempts where at < now() - interval '30 days'`;
  }
  const hits = Number(r.hits);
  return { ok: hits <= limit, retryAfter: Math.max(1, Number(r.left_s)) };
}
