/** Client IP for the brakes and the audit log. */
import { ipAddress } from "@vercel/functions";

const clean = (v: string | null | undefined) => {
  const ip = (v ?? "").split(",")[0].trim().slice(0, 64);
  return /^[0-9a-fA-F:.]{2,64}$/.test(ip) ? ip : null;
};

/**
 * Client IP. On Vercel `ipAddress()` (the platform sets x-real-ip and drops what the client sent). Elsewhere client
 * headers are not trusted unless KOKPIT_TRUST_PROXY_HEADERS=1 (a trusted reverse proxy, or the local test servers);
 * otherwise every client counts as "local".
 */
export function ipOf(h: Headers): string {
  if (process.env.VERCEL === "1") return clean(ipAddress(h)) ?? "?";
  if (process.env.KOKPIT_TRUST_PROXY_HEADERS === "1") return clean(h.get("x-real-ip") ?? h.get("x-forwarded-for")) ?? "?";
  return "local";
}

