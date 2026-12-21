import { martinRoute } from "@/lib/push/route";
import { setVisible, visibleBody } from "@/lib/data/push";
import { isMartin } from "@/lib/auth/server";
import { quietOn, quietVisible } from "@/lib/quiet";
import { KokpitError } from "@/lib/errors";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

const inDb = martinRoute(async (sql, body) => { await setVisible(sql, body); return {}; });

/**
 * With the quiet polls' cache the ping is kept there (src/lib/quiet.ts `quietVisible`) and checked by the cookie's
 * signature alone: a page on screen pings every 60 s, and a database query for each kept a serverless database awake.
 * A cookie logged out everywhere could at most keep one device it knows the id of quiet for 90 s. The cache failing:
 * the full check and the database, as without it.
 */
const inCache = martinRoute(async (sql, body) => {
  const o = visibleBody(body);
  if (await quietVisible(o.id, o.visible)) return {};
  if (!(await isMartin())) throw new KokpitError(401, "unauthorized", t("Nepřihlášeno."));
  await setVisible(sql, o);
  return {};
}, { epoch: false });

/** POST /push/videt {id, visible} — the device has Kokpit visible now (pinged every 60 s) or not: nothing is sent to it meanwhile. */
export async function POST(req: Request): Promise<Response> {
  return (await quietOn()) ? inCache(req) : inDb(req);
}
