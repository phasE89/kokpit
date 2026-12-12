import { body, errorJson, json, ownerLocale } from "@/lib/api";
import { getSql } from "@/lib/db";
import { KokpitError } from "@/lib/errors";
import { ipOf } from "@/lib/auth/ip";
import { createConnect } from "@/lib/data/connect";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** POST /api/connect — a client asks to connect a folder as a new project (no login; the owner confirms in Kokpit). */
export async function POST(req: Request): Promise<Response> {
  await ownerLocale();
  try {
    return json(await createConnect(getSql(), await body(req), ipOf(req.headers)), 201);
  } catch (e) {
    if (e instanceof KokpitError) return errorJson(e.status, e.code, e.message);
    console.error("connect error", e);
    return errorJson(500, "server_error", t("Chyba serveru."));
  }
}
