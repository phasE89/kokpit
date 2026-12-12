import { martinRoute } from "@/lib/push/route";
import { setVisible } from "@/lib/data/push";

export const dynamic = "force-dynamic";

/** POST /push/videt {id, visible} — the device has Kokpit visible now (pinged every 60 s) or not: nothing is sent to it meanwhile. */
export const POST = martinRoute(async (sql, body) => { await setVisible(sql, body); return {}; });
