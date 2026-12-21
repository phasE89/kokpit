/** Shared guard of Martin's `/push/*` routes: his session (with epoch), same-origin JSON, errors as JSON. */
import "server-only";
import { isMartin, requestIp, signedIn } from "../auth/server.ts";
import { getSql, type Sql } from "../db.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import { ownerLocale } from "../api.ts";

const H = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };
const out = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: H });

/** `epoch: false` = the cookie's signature only, no database (`signedIn`): just for the visibility ping. */
export function martinRoute(fn: (sql: Sql, body: unknown, ip: string | null) => Promise<unknown>, o: { epoch?: boolean } = {}) {
  return async (req: Request): Promise<Response> => {
    await ownerLocale();
    if (!(await (o.epoch === false ? signedIn() : isMartin()))) return out(401, { error: { code: "unauthorized", message: t("Nepřihlášeno.") } });
    // the browser always sends Origin on fetch POST/DELETE; another site's form never gets here with the Lax cookie,
    // this is the second lock
    const origin = req.headers.get("origin");
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!origin || !host || new URL(origin).host !== host) return out(403, { error: { code: "origin", message: t("Jiný původ.") } });
    if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return out(415, { error: { code: "json", message: t("Pošli JSON.") } });
    let body: unknown;
    try { body = JSON.parse((await req.text()).slice(0, 10_000)); } catch { return out(400, { error: { code: "invalid_json", message: t("Neplatný JSON.") } }); }
    try {
      const r = await fn(getSql(), body, await requestIp());
      return out(200, r ?? {});
    } catch (e) {
      if (e instanceof KokpitError) return out(e.status, { error: { code: e.code, message: e.message } });
      console.error("push route error", (e as Error).message);
      return out(500, { error: { code: "server_error", message: t("Chyba serveru.") } });
    }
  };
}
