import { martinRoute } from "@/lib/push/route";
import { deleteSubscription, saveSubscription } from "@/lib/data/push";

export const dynamic = "force-dynamic";

/** POST /push/odber {endpoint, keys: {p256dh, auth}, label} — this device wants notifications; returns {id}. */
export const POST = martinRoute(async (sql, body, ip) => ({ id: await saveSubscription(sql, body, ip) }));

/** DELETE /push/odber {endpoint} or {id} — this device stops. */
export const DELETE = martinRoute(async (sql, body, ip) => ({ deleted: await deleteSubscription(sql, body, ip) }));
