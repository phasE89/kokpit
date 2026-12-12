/**
 * Login brake, database part (no Next.js imports — tested directly in test/int). Rules in limits.ts.
 */
import type { Sql } from "../db.ts";
import { GLOBAL_INFLIGHT_MAX, IP_BRAKE, globalDelayMs, waitMs } from "./limits.ts";

// At most two password checks (scrypt, ~32 MiB each) at once in this process.
const SCRYPT_SLOTS = 2;
let active = 0;
const waiting: (() => void)[] = [];
export async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= SCRYPT_SLOTS) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

export type Gate = { kind: "go"; id: string; delay: number } | { kind: "blocked"; wait: number } | { kind: "busy" };

/**
 * Decides under a per-IP advisory lock (and, without a device cookie, a global one) whether this attempt may be
 * checked, and records it as "being verified" BEFORE the password is checked — concurrent attempts from one IP
 * see each other, so 40 at once still verify at most 5.
 */
export async function gate(sql: Sql, ip: string, knownDevice: boolean): Promise<Gate> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`kokpit-login:${ip}`}))`;
    const rows = await tx`select at from login_attempts
      where ip = ${ip} and (ok = false or (ok is null and at > now() - interval '2 minutes'))
        and at > now() - interval '24 hours'
        and at > coalesce((select max(at) from login_attempts where ip = ${ip} and ok), '-infinity')
      order by at desc limit 200`;
    const wait = waitMs(rows.map((r) => String(r.at)), Date.now(), IP_BRAKE);
    if (wait) return { kind: "blocked", wait } as Gate;
    let delay = 0;
    if (!knownDevice) {
      await tx`select pg_advisory_xact_lock(hashtext('kokpit-login-global'))`;
      const [g] = await tx`select
          (select count(*) from login_attempts where ok = false and at > now() - interval '15 minutes'
             and at > coalesce((select max(at) from login_attempts where ok), '-infinity'))::int as fails,
          (select count(*) from login_attempts where ok is null and at > now() - interval '2 minutes')::int as inflight`;
      delay = globalDelayMs(Number(g.fails));
      if (delay && Number(g.inflight) >= GLOBAL_INFLIGHT_MAX) return { kind: "busy" } as Gate;
    }
    const [row] = await tx`insert into login_attempts (ip, ok) values (${ip}, null) returning id::text`;
    return { kind: "go", id: String(row.id), delay } as Gate;
  });
}

