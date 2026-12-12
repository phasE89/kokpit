/**
 * Claude plan limits that ran out / came back (migration 015). Reported by the watcher (POST /api/v1/limit, fixed
 * kinds, validated values — never text: Kokpit words it); shown as a quiet system line in every project's Zprávy and
 * pushed once (exhausted; warning only with settings.limit_warn). docs/upozorneni.md "Limit Claude".
 */
import type { Sql } from "../db.ts";
import { bad } from "../errors.ts";
import { t } from "../i18n.ts";

export type LimitKind = "exhausted" | "restored" | "warning";
export type LimitWindow = "five_hour" | "week";
export type LimitEvent = { id: string; kind: LimitKind; window: LimitWindow; resetsAt: string | null; createdAt: string; resolvedAt: string | null };

const KINDS: LimitKind[] = ["exhausted", "restored", "warning"];
const WINDOWS: LimitWindow[] = ["five_hour", "week"];
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
/** Two reports of one limit window give reset times this close: the sources round differently (seconds, microseconds). */
const SAME_RESET_MS = 10 * 60_000;
const MINUTE = 60_000;

/** The watcher's report: {kind, window, resets_at?}; anything else = 400 invalid_limit. */
export function validateLimit(raw: unknown, now = Date.now()): { kind: LimitKind; window: LimitWindow; resetsAt: string | null } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("invalid_limit", t("Pošli {kind, window, resets_at}."));
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !["kind", "window", "resets_at"].includes(k));
  if (extra.length) throw bad("invalid_limit", t("Neznámé pole: {fields}.", { fields: extra.join(", ") }));
  if (!KINDS.includes(o.kind as LimitKind)) throw bad("invalid_limit", t("kind: exhausted, restored nebo warning."));
  if (!WINDOWS.includes(o.window as LimitWindow)) throw bad("invalid_limit", t("window: five_hour nebo week."));
  let resetsAt: string | null = null;
  if (o.resets_at !== undefined && o.resets_at !== null) {
    const ms = typeof o.resets_at === "string" && /[zZ]|[+-]\d\d:?\d\d$/.test(o.resets_at) ? Date.parse(o.resets_at) : NaN;
    if (!Number.isFinite(ms) || ms < now - 8 * 86_400_000 || ms > now + 8 * 86_400_000) throw bad("invalid_limit", t("resets_at: čas s pásmem, nejvýš týden od teď."));
    resetsAt = new Date(Math.round(ms / MINUTE) * MINUTE).toISOString(); // whole minutes: the sources differ by fractions of a second
  }
  return { kind: o.kind as LimitKind, window: o.window as LimitWindow, resetsAt };
}

/**
 * Stores a report. Returns whether it is new (a repeat from a second watcher or a restart is not) and whether to push.
 * `exhausted` / `warning` repeat while the window has an open one of that kind (reset not passed, or the same reset
 * time give or take a few minutes) — whatever the exact reset time sent. An open one whose reset passed without a
 * `restored` is closed by the next report. `restored` counts only when the window has an unresolved `exhausted`
 * (it then resolves it and its warning).
 */
export async function reportLimit(sql: Sql, raw: unknown): Promise<{ stored: boolean; push: boolean; event: LimitEvent | null }> {
  const v = validateLimit(raw);
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('kokpit.limit_events'))`; // two watchers at once: one after the other
    if (v.kind === "restored") {
      const open = await tx`update limit_events set resolved_at = now() where win = ${v.window} and kind in ('exhausted', 'warning') and resolved_at is null returning kind`;
      if (!open.some((r) => r.kind === "exhausted")) return { stored: false, push: false, event: null };
    } else {
      const open = await tx`select id, resets_at, resets_at is null or resets_at > now() as running from limit_events
        where win = ${v.window} and kind = ${v.kind} and resolved_at is null`;
      const same = (r: Record<string, unknown>) => !!r.running || !v.resetsAt || Math.abs(Date.parse(iso(r.resets_at) as string) - Date.parse(v.resetsAt)) <= SAME_RESET_MS;
      if (open.some(same)) return { stored: false, push: false, event: null };
      if (open.length) await tx`update limit_events set resolved_at = now() where id in ${tx(open.map((r) => r.id))}`;
    }
    const [r] = await tx`insert into limit_events (kind, win, resets_at) values (${v.kind}, ${v.window}, ${v.resetsAt})
      on conflict do nothing returning id::text, kind, win, resets_at, created_at, resolved_at`;
    if (!r) return { stored: false, push: false, event: null };
    const [s] = await tx`select limit_warn from settings where id = 1`;
    const event = toEvent(r);
    return { stored: true, push: v.kind === "exhausted" || (v.kind === "warning" && !!s?.limit_warn), event };
  });
}

function toEvent(r: Record<string, unknown>): LimitEvent {
  return { id: String(r.id), kind: r.kind as LimitKind, window: r.win as LimitWindow, resetsAt: iso(r.resets_at), createdAt: iso(r.created_at) as string, resolvedAt: iso(r.resolved_at) };
}

/**
 * One line per limit that ran out: a later `exhausted` / `warning` of the same window with the same reset time (give or
 * take a few minutes) is the same event reported again (rows stored before reports were told apart that way).
 */
export function withoutRepeats(events: LimitEvent[]): LimitEvent[] {
  const kept: LimitEvent[] = [];
  for (const e of events) {
    const repeat = e.kind !== "restored" && e.resetsAt !== null && kept.some((k) => k.kind === e.kind && k.window === e.window && k.resetsAt !== null
      && Math.abs(Date.parse(k.resetsAt) - Date.parse(e.resetsAt as string)) <= SAME_RESET_MS);
    if (!repeat) kept.push(e);
  }
  return kept;
}

/** Events of the last 14 days for Zprávy (warnings only when Martin wants them). */
export async function recentLimits(sql: Sql): Promise<LimitEvent[]> {
  const rows = await sql`select l.id::text, l.kind, l.win, l.resets_at, l.created_at, l.resolved_at from limit_events l
    where l.created_at > now() - interval '14 days'
      and (l.kind <> 'warning' or (select limit_warn from settings where id = 1))
    order by l.created_at limit 200`;
  return withoutRepeats(rows.map(toEvent));
}

export async function setLimitWarn(sql: Sql, on: boolean): Promise<void> {
  await sql`update settings set limit_warn = ${on} where id = 1`;
}

/** Push for a plain message from a session too (migration 029); off = only what waits on Martin. */
export async function setPushMessages(sql: Sql, on: boolean): Promise<void> {
  await sql`update settings set push_messages = ${on} where id = 1`;
}

export async function getLimitWarn(sql: Sql): Promise<boolean> {
  const [s] = await sql`select limit_warn from settings where id = 1`;
  return !!s?.limit_warn;
}
