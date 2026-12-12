/**
 * Server-side guard (defence in depth): every page load, server action and data function checks the session again
 * — signature (secret + password fingerprint), expiry and the session epoch in the database ("odhlásit všude").
 * The proxy checks only the signature. Login with the brakes from limits.ts.
 */
import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSql, type Sql } from "../db.ts";
import { COOKIE, DEVICE_COOKIE, cookieOptions, deviceCookieOptions, signDevice, signSession, verifyDevice, verifySession } from "./session.ts";
import { verifyPassword } from "./password.ts";
import { waitText } from "./limits.ts";
import { gate, withSlot } from "./brake.ts";
import { ipOf } from "./ip.ts";

export { ipOf };
import { audit } from "../data/audit.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";

export async function requestIp(): Promise<string> {
  return ipOf(await headers());
}

async function epoch(sql: Sql): Promise<number> {
  const [r] = await sql`select session_epoch from settings where id = 1`;
  return Number(r?.session_epoch ?? 1);
}

const secret = () => process.env.KOKPIT_SESSION_SECRET;
const pwHash = () => process.env.KOKPIT_PASSWORD_HASH;

/** Is the current request Martin's? Cached per request. */
export const isMartin = cache(async (): Promise<boolean> => {
  const token = (await cookies()).get(COOKIE)?.value;
  const p = await verifySession(secret(), pwHash(), token);
  if (!p) return false;
  try {
    return p.e === (await epoch(getSql()));
  } catch {
    return false;
  }
});

/** For pages: not logged in → login page. */
export async function requireMartin(): Promise<void> {
  if (!(await isMartin())) redirect("/prihlaseni");
}

/** For server actions: not logged in → an error the page shows (and it reloads to the login). */
export async function assertMartin(): Promise<void> {
  if (!(await isMartin())) throw new KokpitError(401, "unauthorized", t("Přihlášení vypršelo — přihlas se znovu."));
}

/** Password login with the brakes; on success sets the session and device cookies. Returns an error text or null. */
export async function login(password: string): Promise<string | null> {
  const sql = getSql();
  const ip = await requestIp();
  const jar = await cookies();
  const currentEpoch = await epoch(sql);
  const dev = await verifyDevice(secret(), pwHash(), jar.get(DEVICE_COOKIE)?.value);
  const knownDevice = !!dev && dev.e === currentEpoch;
  const g = await gate(sql, ip, knownDevice);
  if (g.kind === "blocked") {
    await audit(sql, { actor: "anon", action: "login.blocked", ip });
    return waitText(g.wait);
  }
  if (g.kind === "busy") {
    await audit(sql, { actor: "anon", action: "login.busy", ip });
    return t("Teď probíhá příliš mnoho pokusů o přihlášení. Zkus to za minutu.");
  }
  if (g.delay) await new Promise((r) => setTimeout(r, g.delay));
  let ok = false;
  try {
    ok = typeof password === "string" && password.length <= 1000 && (await withSlot(() => verifyPassword(password, pwHash())));
  } finally {
    await sql`update login_attempts set ok = ${ok} where id = ${g.id}`;
  }
  await audit(sql, { actor: ok ? "martin" : "anon", action: ok ? "login.ok" : "login.fail", ip, detail: { known_device: knownDevice } });
  if (!ok) return t("Heslo nesedí.");
  jar.set(COOKIE, await signSession(secret() ?? "", pwHash(), currentEpoch), cookieOptions);
  jar.set(DEVICE_COOKIE, await signDevice(secret() ?? "", pwHash(), currentEpoch), deviceCookieOptions);
  return null;
}

export async function logout(): Promise<void> {
  (await cookies()).set(COOKIE, "", { ...cookieOptions, maxAge: 0 });
}

/** Raises the session epoch: every session and device cookie issued so far stops working (including this one). */
export async function logoutEverywhere(): Promise<void> {
  const sql = getSql();
  await sql`update settings set session_epoch = session_epoch + 1, updated_at = now() where id = 1`;
  await audit(sql, { actor: "martin", action: "logout.all", ip: await requestIp() });
  const jar = await cookies();
  jar.set(COOKIE, "", { ...cookieOptions, maxAge: 0 });
  jar.set(DEVICE_COOKIE, "", { ...cookieOptions, maxAge: 0 });
}
