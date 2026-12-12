/**
 * Signed cookies (Web Crypto only — the same code runs in the proxy and on the server).
 *
 * Session `__Host-kokpit`: `<payload base64url>.<HMAC-SHA256>`, payload `{v, e, i, x}` (version, session epoch,
 * issued, expires — seconds). 60 days, sliding (the proxy re-issues a cookie older than RENEW_AFTER).
 * Device `__Host-kokpit-dev`: the same format with its own signing context, 400 days — marks a browser where Martin
 * logged in successfully; such a device is not slowed down by the global login brake (docs/bezpecnost.md).
 *
 * The signing key mixes the secret, a context and a fingerprint of KOKPIT_PASSWORD_HASH — a new password (or a new
 * secret) invalidates every cookie; the epoch in the database ("odhlásit všude") is checked on the server.
 */

export const COOKIE = "__Host-kokpit";
export const DEVICE_COOKIE = "__Host-kokpit-dev";
export const MAX_AGE = 60 * 24 * 3600;
export const DEVICE_MAX_AGE = 400 * 24 * 3600;
export const RENEW_AFTER = 12 * 3600;

export type SessionPayload = { v: 1; e: number; i: number; x: number };
type Context = "session" | "device";

const enc = new TextEncoder();
const LIFETIME: Record<Context, number> = { session: MAX_AGE, device: DEVICE_MAX_AGE };

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The secret must be long enough; otherwise nothing is signed or accepted (fail closed). */
export function secretOk(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= 32;
}

async function key(secret: string, pwHash: string | undefined, context: Context) {
  const fp = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`kokpit-password\u0000${pwHash ?? ""}`)));
  const material = enc.encode(`kokpit-${context}-v1\u0000${secret}\u0000${b64url(fp)}`);
  const raw = new Uint8Array(await crypto.subtle.digest("SHA-256", material));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(context: Context, secret: string, pwHash: string | undefined, epoch: number, nowSec: number): Promise<string> {
  if (!secretOk(secret)) throw new Error("KOKPIT_SESSION_SECRET chybí nebo je krátké (aspoň 32 znaků).");
  const payload: SessionPayload = { v: 1, e: epoch, i: nowSec, x: nowSec + LIFETIME[context] };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret, pwHash, context), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

async function verify(context: Context, secret: string | undefined, pwHash: string | undefined, token: string | undefined, nowSec: number): Promise<SessionPayload | null> {
  if (!secretOk(secret) || !token || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const sig = fromB64url(parts[1]);
  const raw = fromB64url(parts[0]);
  if (!sig || !raw || sig.length !== 32) return null;
  const ok = await crypto.subtle.verify("HMAC", await key(secret, pwHash, context), sig as BufferSource, enc.encode(parts[0]));
  if (!ok) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(raw)) as SessionPayload;
    if (p.v !== 1 || !Number.isInteger(p.e) || !Number.isInteger(p.i) || !Number.isInteger(p.x)) return null;
    if (p.x <= nowSec || p.i > nowSec + 300 || p.x - p.i > LIFETIME[context]) return null;
    return p;
  } catch {
    return null;
  }
}

const now = () => Math.floor(Date.now() / 1000);

export const signSession = (secret: string, pwHash: string | undefined, epoch: number, nowSec = now()) => sign("session", secret, pwHash, epoch, nowSec);
export const verifySession = (secret: string | undefined, pwHash: string | undefined, token: string | undefined, nowSec = now()) => verify("session", secret, pwHash, token, nowSec);
export const signDevice = (secret: string, pwHash: string | undefined, epoch: number, nowSec = now()) => sign("device", secret, pwHash, epoch, nowSec);
export const verifyDevice = (secret: string | undefined, pwHash: string | undefined, token: string | undefined, nowSec = now()) => verify("device", secret, pwHash, token, nowSec);

export const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: MAX_AGE };
export const deviceCookieOptions = { ...cookieOptions, maxAge: DEVICE_MAX_AGE };
