/**
 * Martin's push settings: device subscriptions (from the browser's PushSubscription), "visible now" pings and the
 * per-project switch. Called only from his session (`/push/*` routes, server action) — never with a project token.
 */
import type { Sql } from "../db.ts";
import { bad, notFound } from "../errors.ts";
import { t } from "../i18n.ts";
import { cleanLine } from "../text.ts";
import { audit } from "./audit.ts";
import { endpointOk } from "../push/send.ts";

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;
/** Most devices kept; a new one beyond it drops the one that was notified longest ago. */
export const MAX_DEVICES = 10;
/** A device that pinged "visible" counts as looking at Kokpit for this long (it pings every 60 s). */
export const VISIBLE_SEC = 90;

export function validateSubscription(raw: unknown): { endpoint: string; p256dh: string; auth: string; label: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; label?: unknown };
  const endpoint = typeof o.endpoint === "string" ? o.endpoint.trim() : "";
  const p256dh = typeof o.keys?.p256dh === "string" ? o.keys.p256dh : "";
  const auth = typeof o.keys?.auth === "string" ? o.keys.auth : "";
  if (endpoint.length < 10 || endpoint.length > 1000 || !endpointOk(endpoint)) throw bad("invalid_endpoint", t("Adresa odběru není adresa push služby."));
  if (p256dh.length < 20 || p256dh.length > 200 || !B64URL.test(p256dh)) throw bad("invalid_keys", t("Klíč odběru není v pořádku."));
  if (auth.length < 8 || auth.length > 100 || !B64URL.test(auth)) throw bad("invalid_keys", t("Klíč odběru není v pořádku."));
  return { endpoint, p256dh, auth, label: cleanLine(o.label).slice(0, 80) };
}

/** Saves (or refreshes) this device's subscription; returns its id. */
export async function saveSubscription(sql: Sql, raw: unknown, ip: string | null): Promise<string> {
  const s = validateSubscription(raw);
  return sql.begin(async (tx) => {
    const [r] = await tx`insert into push_subscriptions (endpoint, p256dh, auth, label) values (${s.endpoint}, ${s.p256dh}, ${s.auth}, ${s.label})
      on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label
      returning id::text, (xmax = 0) as fresh`;
    await tx`delete from push_subscriptions where id in (select id from push_subscriptions
      order by coalesce(last_sent_at, created_at) desc offset ${MAX_DEVICES})`;
    if (r.fresh) await audit(tx, { actor: "martin", action: "push.device", detail: { label: s.label, on: true }, ip });
    return String(r.id);
  }) as Promise<string>;
}

export async function deleteSubscription(sql: Sql, raw: unknown, ip: string | null): Promise<boolean> {
  const o = (raw && typeof raw === "object" ? raw : {}) as { endpoint?: unknown; id?: unknown };
  const endpoint = typeof o.endpoint === "string" ? o.endpoint : null;
  const id = typeof o.id === "string" && /^[0-9a-f-]{36}$/.test(o.id) ? o.id : null;
  if (!endpoint && !id) throw bad("invalid_body", t("Chybí odběr."));
  const r = await sql`delete from push_subscriptions where ${endpoint ? sql`endpoint = ${endpoint}` : sql`id = ${id}`} returning label`;
  if (r.length) await audit(sql, { actor: "martin", action: "push.device", detail: { label: String(r[0].label), on: false }, ip });
  return r.length > 0;
}

/** The body of a visibility ping: `{ id, visible }`. */
export function visibleBody(raw: unknown): { id: string; visible: boolean } {
  const o = (raw && typeof raw === "object" ? raw : {}) as { id?: unknown; visible?: unknown };
  if (typeof o.id !== "string" || !/^[0-9a-f-]{36}$/.test(o.id) || typeof o.visible !== "boolean") throw bad("invalid_body", t("Chybí id nebo visible."));
  return { id: o.id, visible: o.visible };
}

/** This device has Kokpit open and visible (or not any more). Unknown id → 404 (the device drops its id). */
export async function setVisible(sql: Sql, raw: unknown): Promise<void> {
  const o = visibleBody(raw);
  const r = await sql`update push_subscriptions set visible_until = ${o.visible ? sql`now() + make_interval(secs => ${VISIBLE_SEC})` : null}
    where id = ${o.id} returning id`;
  if (!r.length) throw notFound(t("Odběr tu není."));
}

/** Martin's switch per project (all devices). */
export async function setProjectPush(sql: Sql, projectId: string, on: boolean, ip: string | null): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw notFound(t("Projekt tu není."));
  const r = await sql`update projects set push = ${on} where id = ${projectId} returning id`;
  if (!r.length) throw notFound(t("Projekt tu není."));
  await audit(sql, { actor: "martin", action: "project.push", projectId, detail: { on }, ip });
}
