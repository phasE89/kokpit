import { body, errorJson, json, ownerLocale } from "@/lib/api";
import { getSql } from "@/lib/db";
import { KokpitError } from "@/lib/errors";
import { ipOf } from "@/lib/auth/ip";
import { hit } from "@/lib/data/audit";
import { pollConnect } from "@/lib/data/connect";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** POST /api/connect/poll {id, secret} — how the client's own request stands (it knows the poll secret). */
export async function POST(req: Request): Promise<Response> {
  await ownerLocale();
  try {
    const sql = getSql();
    const r = await hit(sql, `connect-poll:${ipOf(req.headers)}`, 600, 3600);
    if (!r.ok) return errorJson(429, "rate_limited", t("Příliš mnoho požadavků — zpomal."), undefined, { "Retry-After": String(r.retryAfter) });
    return json(await pollConnect(sql, await body(req)));
  } catch (e) {
    if (e instanceof KokpitError) return errorJson(e.status, e.code, e.message);
    console.error("connect poll error", e);
    return errorJson(500, "server_error", t("Chyba serveru."));
  }
}
