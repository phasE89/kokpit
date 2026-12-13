/**
 * The second factor at login, database part (migration 030; the pure part is src/lib/auth/totp.ts): a code from an
 * authenticator app, asked with the password at every login while it is on, and ten one-time recovery codes.
 *
 *   off ──begin──▶ pending (a secret shown once) ──confirm(code)──▶ on ──disable(code)──▶ off
 *
 * Turning it on raises the session epoch: every session opened with the password alone ends, the browser that
 * confirmed gets a new one. A code is good once (`totp_last_step`, one conditional UPDATE); a recovery code is spent
 * by one conditional UPDATE. Wrong codes that came with the right password are counted (`login_attempts.code_fail`):
 * from CODE_BRAKE.threshold of them since the last login, codes of the app are refused for a doubling wait —
 * recovery codes (80 random bits) are not, so the owner is never locked out by somebody who knows the password.
 */
import type { Q, Sql } from "../db.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import { waitMs, type Brake } from "../auth/limits.ts";
import { RECOVERY_COUNT, cleanCode, cleanRecovery, matchStep, newRecoveryCode, newSecret, otpauthUri, recoveryHash, seal, unseal } from "../auth/totp.ts";
import { audit } from "./audit.ts";

export const CODE_BRAKE: Brake = { threshold: 5, dayThreshold: 10 };

export type SecondFactorState = {
  on: boolean;
  since: string | null;
  /** Recovery codes not spent yet. */
  codesLeft: number;
  /** On, but the stored secret cannot be read (KOKPIT_SESSION_SECRET changed): only recovery codes work. */
  unreadable: boolean;
  /** The last time the right password came with a wrong code (30 days back), or null. */
  lastWrongCode: string | null;
};

const sessionSecret = () => process.env.KOKPIT_SESSION_SECRET;
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

/** Is a code asked at login? One cheap read (the login page and the login itself). */
export async function secondFactorOn(sql: Q): Promise<boolean> {
  const [s] = await sql`select totp_secret is not null as on from settings where id = 1`;
  return !!s?.on;
}

export async function secondFactorState(sql: Q): Promise<SecondFactorState> {
  const [s] = await sql`select totp_secret, totp_on_at,
      (select count(*) from second_factor_codes where used_at is null)::int as left,
      (select max(at) from login_attempts where code_fail and at > now() - interval '30 days') as wrong
    from settings where id = 1`;
  const on = !!s?.totp_secret;
  return {
    on, since: on ? iso(s.totp_on_at) : null, codesLeft: on ? Number(s.left) : 0,
    unreadable: on && unseal(s.totp_secret as string, sessionSecret()) === null, lastWrongCode: iso(s?.wrong),
  };
}

/** Step one of turning it on: a new secret, kept as pending until a code from the app confirms it. Shown once. */
export async function beginSecondFactor(sql: Sql, host: string): Promise<{ secret: string; uri: string }> {
  const secret = newSecret();
  const stored = seal(secret, sessionSecret() ?? "");
  await sql.begin(async (tx) => {
    const [s] = await tx`select totp_secret from settings where id = 1 for update`;
    if (readable(s?.totp_secret)) throw new KokpitError(409, "second_factor_on", t("Druhý faktor už je zapnutý."));
    await tx`update settings set totp_pending = ${stored}, updated_at = now() where id = 1`;
  });
  return { secret, uri: otpauthUri(secret, host) };
}

/**
 * A stored secret that still works. One that cannot be read (KOKPIT_SESSION_SECRET changed) accepts no code ever
 * again, so the owner — in with a recovery code — may set a new one up over it without turning anything off first.
 */
const readable = (stored: unknown): boolean => unseal(stored as string | null, sessionSecret()) !== null;

async function freshRecoveryCodes(tx: Q): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
  await tx`delete from second_factor_codes`;
  for (const c of codes) await tx`insert into second_factor_codes (code_hash) values (${recoveryHash(cleanRecovery(c)!)})`;
  return codes;
}

const wrongCode = () => new KokpitError(400, "wrong_code", t("Kód nesedí. Zkus aktuální kód z aplikace."));

/**
 * Step two: the code proves the app has the secret. Turns the second factor on, makes the recovery codes (returned
 * once) and raises the session epoch — the caller gives this browser a new session. Returns the new epoch.
 */
export async function confirmSecondFactor(sql: Sql, typed: unknown, ip: string | null, nowMs = Date.now()): Promise<{ codes: string[]; epoch: number }> {
  return sql.begin(async (tx) => {
    const [s] = await tx`select totp_secret, totp_pending from settings where id = 1 for update`;
    if (readable(s?.totp_secret)) throw new KokpitError(409, "second_factor_on", t("Druhý faktor už je zapnutý."));
    const secret = unseal(s?.totp_pending as string | null, sessionSecret());
    if (!secret) throw new KokpitError(409, "no_pending", t("Nastavení druhého faktoru vypršelo. Začni znovu."));
    const code = cleanCode(typed);
    const step = code ? matchStep(secret, code, nowMs) : null;
    if (step === null) throw wrongCode();
    const [e] = await tx`update settings set totp_secret = totp_pending, totp_pending = null, totp_on_at = now(), totp_last_step = ${step},
        session_epoch = session_epoch + 1, updated_at = now() where id = 1 returning session_epoch`;
    const codes = await freshRecoveryCodes(tx);
    await audit(tx, { actor: "martin", action: "second_factor.on", ip });
    return { codes, epoch: Number(e.session_epoch) };
  }) as Promise<{ codes: string[]; epoch: number }>;
}

export type CodeCheck = "ok" | "wrong" | "locked";

/** Spends a recovery code: one conditional UPDATE, so two requests with the same code cannot both pass. */
async function spendRecovery(sql: Q, typed: unknown): Promise<boolean> {
  const clean = cleanRecovery(typed);
  if (!clean) return false;
  const r = await sql`update second_factor_codes set used_at = now() where code_hash = ${recoveryHash(clean)} and used_at is null returning id`;
  return r.length === 1;
}

/** Accepts a code of the app once: the step must be newer than the last one accepted (one conditional UPDATE). */
async function spendAppCode(sql: Q, typed: unknown, nowMs: number): Promise<boolean> {
  const code = cleanCode(typed);
  if (!code) return false;
  const [s] = await sql`select totp_secret from settings where id = 1`;
  const secret = unseal(s?.totp_secret as string | null, sessionSecret());
  if (!secret) return false; // unreadable: fail closed, recovery codes are the way in
  const step = matchStep(secret, code, nowMs);
  if (step === null) return false;
  const r = await sql`update settings set totp_last_step = ${step} where id = 1 and totp_secret is not null and totp_last_step < ${step} returning id`;
  return r.length === 1;
}

/** Milliseconds for which codes of the app are refused now (wrong codes with the right password since the last login). */
export async function codeWaitMs(sql: Q, nowMs = Date.now()): Promise<number> {
  const rows = await sql`select at from login_attempts
    where code_fail and at > now() - interval '24 hours'
      and at > coalesce((select max(at) from login_attempts where ok), '-infinity')
    order by at desc limit 200`;
  return waitMs(rows.map((r) => new Date(r.at as string).toISOString()), nowMs, CODE_BRAKE);
}

/**
 * The second factor of one login whose password was right (`attemptId`: its row in login_attempts). A recovery code
 * is always tried (it cannot be guessed); a code of the app only while the brake lets it. A wrong one is counted
 * under the same lock it was checked under — requests sent at once are checked one by one, each seeing the last.
 */
export async function checkLoginCode(sql: Sql, typed: unknown, attemptId: string, nowMs = Date.now()): Promise<CodeCheck> {
  if (await spendRecovery(sql, typed)) return "ok";
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('kokpit-second-factor'))`;
    if (cleanCode(typed) !== null) {
      if (await codeWaitMs(tx, nowMs)) return "locked";
      if (await spendAppCode(tx, typed, nowMs)) return "ok";
    }
    await tx`update login_attempts set code_fail = true where id = ${attemptId}`;
    return "wrong";
  }) as Promise<CodeCheck>;
}

/** For a change of the second factor by the logged-in owner: a code of the app or a recovery code, else an error. */
async function assertCode(tx: Q, typed: unknown, nowMs: number): Promise<void> {
  if (await spendRecovery(tx, typed)) return;
  if (await spendAppCode(tx, typed, nowMs)) return;
  throw wrongCode();
}

/** Turns it off (a code is needed: an open session alone must not be enough). Recovery codes are forgotten. */
export async function disableSecondFactor(sql: Sql, typed: unknown, ip: string | null, nowMs = Date.now()): Promise<void> {
  await sql.begin(async (tx) => {
    const [s] = await tx`select totp_secret from settings where id = 1 for update`;
    if (!s?.totp_secret) return;
    await assertCode(tx, typed, nowMs);
    await tx`update settings set totp_secret = null, totp_pending = null, totp_on_at = null, updated_at = now() where id = 1`;
    await tx`delete from second_factor_codes`;
    await audit(tx, { actor: "martin", action: "second_factor.off", ip });
  });
}

/** Ten new recovery codes (the old ones stop working); a code is needed. Returned once. */
export async function newRecoveryCodes(sql: Sql, typed: unknown, ip: string | null, nowMs = Date.now()): Promise<string[]> {
  return sql.begin(async (tx) => {
    const [s] = await tx`select totp_secret from settings where id = 1 for update`;
    if (!s?.totp_secret) throw new KokpitError(409, "second_factor_off", t("Druhý faktor není zapnutý."));
    await assertCode(tx, typed, nowMs);
    const codes = await freshRecoveryCodes(tx);
    await audit(tx, { actor: "martin", action: "second_factor.codes", ip });
    return codes;
  }) as Promise<string[]>;
}

/** The last resort (scripts/second-factor-off.ts, run by whoever holds the database): off, without a code. */
export async function forceSecondFactorOff(sql: Sql): Promise<boolean> {
  return sql.begin(async (tx) => {
    const r = await tx`update settings set totp_secret = null, totp_pending = null, totp_on_at = null, session_epoch = session_epoch + 1, updated_at = now()
      where id = 1 and (totp_secret is not null or totp_pending is not null) returning id`;
    await tx`delete from second_factor_codes`;
    if (r.length) await audit(tx, { actor: "martin", action: "second_factor.off", detail: { by: "script" } });
    return r.length > 0;
  }) as Promise<boolean>;
}
