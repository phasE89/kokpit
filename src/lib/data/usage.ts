/**
 * Claude plan usage in the one settings row (`settings.claude_usage`, migration 010). Written by any project's token
 * (`POST /api/v1/usage`), read by the page loader. Only the newest measurement wins: several watchers on the computer
 * may send, and an older reading never overwrites a newer one.
 */
import type { Sql } from "../db.ts";
import { bad } from "../errors.ts";
import { t } from "../i18n.ts";
import { OTHERS_KEEP_H, knownAccounts, validateUsage, type StoredOther, type StoredUsage } from "../usage.ts";

/** Per-model limits stay this long over figures that carry none. */
export const LIMITS_KEEP_MIN = 60;

/** `at` = when the figure arrived, for one that waited in the cache (src/lib/quiet.ts); default now. */
export async function saveUsage(sql: Sql, raw: unknown, at?: number): Promise<{ stored: boolean; measured_at: string }> {
  const now = at ?? Date.now();
  const { usage, errors } = validateUsage(raw, now);
  if (!usage) throw bad("invalid_usage", t("Údaj o spotřebě není v pořádku — nic se nezapsalo."), errors);
  return sql.begin(async (tx) => {
    const [row] = await tx`select claude_usage from settings where id = 1 for update`;
    const prev = (row?.claude_usage ?? null) as Partial<StoredUsage> | null;
    const prevAt = typeof prev?.measured_at === "string" ? Date.parse(prev.measured_at) : NaN;
    // only other tools (a computer without Claude): they join the stored figure, Claude's part stays as it was
    if (!usage.five_hour && !usage.week) {
      const sent = usage.others ?? [];
      const kept = (Array.isArray(prev?.others) ? prev.others as StoredOther[] : []).filter((o) =>
        !sent.some((n) => n.tool === o.tool) && now - Date.parse(o.measured_at) < OTHERS_KEEP_H * 3_600_000);
      const base: StoredUsage = prev && typeof prev.measured_at === "string"
        ? { ...(prev as StoredUsage), accounts: knownAccounts(prev.accounts, null) }
        : { five_hour: null, week: null, account: null, source: null, measured_at: usage.measured_at, received_at: new Date(now).toISOString(), accounts: [] };
      await tx`update settings set claude_usage = ${tx.json({ ...base, others: [...sent, ...kept] } as never)} where id = 1`;
      return { stored: true, measured_at: usage.measured_at };
    }
    if (Number.isFinite(prevAt) && prevAt > Date.parse(usage.measured_at)) return { stored: false, measured_at: prev!.measured_at as string };
    // A watcher with an older client sends no per-model limits: the ones measured a while ago for the same account
    // stay (owner 8. 12. 2026: Fable vanished from the detail whenever an old watcher sent its figure).
    const keepAt = typeof prev?.limits_at === "string" ? Date.parse(prev.limits_at) : NaN;
    const keep = !usage.limits?.length && prev?.limits?.length && prev.account === usage.account
      && Date.parse(usage.measured_at) - keepAt < LIMITS_KEEP_MIN * 60_000;
    const limits = usage.limits?.length ? { limits: usage.limits, limits_at: usage.measured_at }
      : keep ? { limits: prev!.limits, limits_at: prev!.limits_at } : {};
    // other tools: each one's newest figure; one the watcher no longer sends (logged out, not installed any more) stays
    // OTHERS_KEEP_H hours, then goes
    const sent = usage.others ?? [];
    const kept = (Array.isArray(prev?.others) ? prev.others as StoredOther[] : []).filter((o) =>
      !sent.some((n) => n.tool === o.tool) && now - Date.parse(o.measured_at) < OTHERS_KEEP_H * 3_600_000);
    const { others: _o, ...rest } = usage;
    void _o;
    const others = [...sent, ...kept];
    const next: StoredUsage = { ...rest, ...limits, ...(others.length ? { others } : {}), received_at: new Date(now).toISOString(), accounts: knownAccounts(prev?.accounts, usage.account) };
    await tx`update settings set claude_usage = ${tx.json(next as never)} where id = 1`;
    return { stored: true, measured_at: usage.measured_at };
  });
}

/** The stored figure without the remembered fingerprints and without the e-mail (what `GET /api/v1/usage` returns to
 *  any project's token — the account's e-mail goes only to the signed-in owner's page). */
export async function readUsage(sql: Sql): Promise<Omit<StoredUsage, "accounts" | "email"> | null> {
  const [row] = await sql`select claude_usage from settings where id = 1`;
  const u = (row?.claude_usage ?? null) as StoredUsage | null;
  if (!u) return null;
  const { accounts: _a, email: _e, ...rest } = u;
  void _a; void _e;
  return rest;
}
