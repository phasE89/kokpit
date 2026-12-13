/**
 * The second factor, pure part: a code from an authenticator app (TOTP, RFC 6238 — SHA-1, 6 digits, 30 s; what every
 * such app speaks) and recovery codes for the day the phone is gone. No database here (src/lib/data/secondFactor.ts).
 *
 * The app's secret is kept encrypted (AES-256-GCM, key from KOKPIT_SESSION_SECRET): a copy of the database alone
 * does not hold the second factor. A new session secret therefore makes the stored secret unreadable — codes from
 * the app stop working (never the other way round), recovery codes still do, and the owner sets it up again.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STEP_S = 30;
export const DIGITS = 6;
/** Steps accepted around now: the one before and the one after (a slow thumb, a clock a few seconds off). */
export const WINDOW = 1;
export const RECOVERY_COUNT = 10;

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1; // keep only the bits not written yet
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Bytes of a base32 text (spaces, hyphens and case do not matter); null when it is not base32. */
export function fromBase32(text: string): Uint8Array | null {
  const s = text.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!s || /[^A-Z2-7]/.test(s)) return null;
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const c of s) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Uint8Array.from(out);
}

/** A new secret for the app: 160 random bits, as base32 (32 characters). */
export const newSecret = (): string => base32(randomBytes(20));

export const stepOf = (nowMs: number): number => Math.floor(nowMs / 1000 / STEP_S);

/** The code of one 30-second step. */
export function codeAt(secret: string, step: number): string {
  const key = fromBase32(secret);
  if (!key) throw new Error("bad secret");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  const n = ((mac[at] & 127) << 24) | (mac[at + 1] << 16) | (mac[at + 2] << 8) | mac[at + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** What the owner typed, as a code of the app: six digits, spaces allowed ("123 456"); else null. */
export function cleanCode(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > 40) return null;
  const s = typed.replace(/\s/g, "");
  return /^[0-9]{6}$/.test(s) ? s : null;
}

/**
 * The step a typed code belongs to (now, the one before or the one after), or null. Every candidate is compared, in
 * constant time, so the answer does not come sooner for one of them.
 */
export function matchStep(secret: string, code: string, nowMs: number): number | null {
  const now = stepOf(nowMs);
  const typed = Buffer.from(code);
  let found: number | null = null;
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const want = Buffer.from(codeAt(secret, now + d));
    if (typed.length === want.length && timingSafeEqual(typed, want) && found === null) found = now + d;
  }
  return found;
}

/** What the app is given (a QR code or a tap): `otpauth://totp/Kokpit:<host>?secret=…&issuer=Kokpit`. */
export function otpauthUri(secret: string, host: string): string {
  const label = host.replace(/[^A-Za-z0-9.-]/g, "").slice(0, 80) || "kokpit";
  return `otpauth://totp/Kokpit:${label}?secret=${secret}&issuer=Kokpit&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;
}

// ---- the secret at rest ----

const sealKey = (sessionSecret: string) => createHash("sha256").update(`kokpit-totp-v1\u0000${sessionSecret}`).digest();

/** The secret as it is stored: `v1.<iv>.<ciphertext and tag>` (base64url). */
export function seal(secret: string, sessionSecret: string): string {
  if (sessionSecret.length < 32) throw new Error("KOKPIT_SESSION_SECRET chybí nebo je krátké (aspoň 32 znaků).");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sealKey(sessionSecret), iv);
  const body = Buffer.concat([c.update(secret, "utf8"), c.final(), c.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

/** The stored secret read back; null when it cannot be (another session secret, a damaged value). */
export function unseal(stored: string | null | undefined, sessionSecret: string | undefined): string | null {
  if (!stored || !sessionSecret || sessionSecret.length < 32) return null;
  const m = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,400})$/.exec(stored);
  if (!m) return null;
  try {
    const body = Buffer.from(m[2], "base64url");
    const d = createDecipheriv("aes-256-gcm", sealKey(sessionSecret), Buffer.from(m[1], "base64url"));
    d.setAuthTag(body.subarray(body.length - 16));
    const secret = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString("utf8");
    return fromBase32(secret) ? secret : null;
  } catch {
    return null;
  }
}

// ---- recovery codes ----

/** A recovery code: 80 random bits, written `XXXX-XXXX-XXXX-XXXX` (base32, so no 0/O or 1/l to mix up). */
export function newRecoveryCode(): string {
  return base32(randomBytes(10)).match(/.{4}/g)!.join("-");
}

/** What the owner typed, as a recovery code (case, spaces and hyphens do not matter); else null. */
export function cleanRecovery(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > 60) return null;
  const s = typed.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z2-7]{16}$/.test(s) ? s : null;
}

/** How a recovery code is stored: sha256 of its 16 characters (80 random bits need no slow hash and no key). */
export const recoveryHash = (clean: string): string => createHash("sha256").update(`kokpit-recovery-v1\u0000${clean}`).digest("hex");
