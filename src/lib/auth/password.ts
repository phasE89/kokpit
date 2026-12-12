/**
 * Password hash: scrypt, stored as `scrypt:<N>:<r>:<p>:<salt base64url>:<hash base64url>` in KOKPIT_PASSWORD_HASH.
 * No `$` in the format — Next expands `$VAR` inside .env files. Verification is constant-time.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

const scrypt = (pw: string | Buffer, salt: Buffer, len: number, opt: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => scryptCb(pw, salt, len, opt, (e, k) => (e ? rej(e) : res(k))));

const N = 1 << 15;
const R = 8;
const P = 1;
const LEN = 32;
const maxmem = (n: number, r: number) => 128 * n * r * 2 + 1024 * 1024;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 10) throw new Error("Heslo musí mít aspoň 10 znaků."); // owner's choice 27 Nov 2026 (was 12); online guessing is throttled
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize("NFC"), salt, LEN, { N, r: R, p: P, maxmem: maxmem(N, R) });
  return `scrypt:${N}:${R}:${P}:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

/** Parsed hash or null when the format is wrong (then nobody can log in — fail closed). */
export function parseHash(stored: string | undefined) {
  const m = /^scrypt:(\d+):(\d+):(\d+):([A-Za-z0-9_-]{16,}):([A-Za-z0-9_-]{32,})$/.exec((stored ?? "").trim());
  if (!m) return null;
  const n = Number(m[1]), r = Number(m[2]), p = Number(m[3]);
  if (n < 1 << 14 || n > 1 << 20 || (n & (n - 1)) !== 0 || r < 8 || r > 32 || p < 1 || p > 4) return null;
  return { n, r, p, salt: Buffer.from(m[4], "base64url"), hash: Buffer.from(m[5], "base64url") };
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const h = parseHash(stored);
  // Still spend the time when the hash is missing, so a misconfiguration does not reveal itself by speed.
  const target = h ?? { n: N, r: R, p: P, salt: Buffer.alloc(16), hash: Buffer.alloc(LEN) };
  let key: Buffer;
  try {
    key = await scrypt(password.normalize("NFC"), target.salt, target.hash.length, { N: target.n, r: target.r, p: target.p, maxmem: maxmem(target.n, target.r) });
  } catch {
    return false;
  }
  return !!h && key.length === target.hash.length && timingSafeEqual(key, target.hash);
}
