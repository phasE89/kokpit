/**
 * Login brake (pure part). Failures counted since the last successful login, at most 24 h back.
 *  - per IP: 5 failures (attempts being verified count too) within 15 minutes, or 15 within 24 h, lock the IP; the
 *    wait doubles with every further failure: 1, 2, 4, 8 … minutes, at most 60, counted from the newest failure.
 *    Refused attempts are not recorded, so they never extend the wait.
 *  - globally (all IPs, only browsers without a valid device cookie): from 20 failures within 15 minutes every
 *    attempt waits on the server before its password is checked (1, 2, 4 … at most 30 s) and at most
 *    GLOBAL_INFLIGHT_MAX such attempts run at once. It slows a distributed guess down; it never refuses the right
 *    password for good.
 */
import { t } from "../i18n.ts";

export type Brake = { threshold: number; dayThreshold: number };
export const IP_BRAKE: Brake = { threshold: 5, dayThreshold: 15 };
export const GLOBAL_THRESHOLD = 20;
export const GLOBAL_INFLIGHT_MAX = 2;
export const GLOBAL_MAX_DELAY_MS = 30_000;

/** Server-side delay before checking a password when the whole site sees many failures (n = failures in 15 min). */
export function globalDelayMs(n: number): number {
  if (n < GLOBAL_THRESHOLD) return 0;
  return Math.min(GLOBAL_MAX_DELAY_MS, 1000 * 2 ** Math.min(n - GLOBAL_THRESHOLD, 10));
}
export const MAX_WAIT_MS = 60 * 60_000;

/**
 * Milliseconds until another attempt is allowed (0 = allowed). `fails` are ISO times of failures since the last
 * success within 24 h, any order.
 */
export function waitMs(fails: string[], now: number, b: Brake): number {
  const times = fails.map((f) => Date.parse(f)).filter((t) => Number.isFinite(t) && t <= now + 1000 && t > now - 24 * 3600_000);
  if (!times.length) return 0;
  const recent = times.filter((t) => t > now - 15 * 60_000).length;
  if (recent < b.threshold && times.length < b.dayThreshold) return 0;
  const over = Math.max(0, times.length - b.threshold);
  const wait = Math.min(MAX_WAIT_MS, 60_000 * 2 ** Math.min(over, 10));
  return Math.max(0, Math.max(...times) + wait - now);
}

/** "Zkus to znovu za 4 min." */
export function waitText(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  return t("Příliš mnoho pokusů. Zkus to znovu za {min} min.", { min });
}
