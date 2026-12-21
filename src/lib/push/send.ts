/**
 * Sending web push to Martin's devices after a session's write (route handlers call `pushAfter()`; the work runs
 * after the response). Keys from the environment: KOKPIT_VAPID_PUBLIC, KOKPIT_VAPID_PRIVATE (never leaves the server),
 * KOKPIT_VAPID_SUBJECT (optional). Without them nothing is sent. The payload is only {title, url, tag} — no content
 * of the item. A device that has Kokpit visible right now gets nothing; a gone subscription (404/410) is deleted.
 * What the 2-minute brake held back goes out when the window ends (`flushHeld`, called by `pushAfter` after a wait).
 */
import webpush from "web-push";
import type { Sql } from "../db.ts";
import type { Project } from "../model.ts";
import { BRAKE_MS, brake, notification, type PushEvent } from "./events.ts";
import { visibleHere } from "../quiet.ts";

/** The push contact (a URL of this Kokpit): KOKPIT_VAPID_SUBJECT, else the production address Vercel gives the build. */
const subjectOf = (host: string | undefined) => (host?.trim() ? `https://${host.trim().replace(/^https?:\/\//, "")}` : "mailto:kokpit@example.com");

export function vapid(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.KOKPIT_VAPID_PUBLIC?.trim();
  const privateKey = process.env.KOKPIT_VAPID_PRIVATE?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: process.env.KOKPIT_VAPID_SUBJECT?.trim() || subjectOf(process.env.VERCEL_PROJECT_PRODUCTION_URL) };
}

/**
 * Where a subscription may point: the browsers' push services over https. Plain http to localhost only when
 * KOKPIT_PUSH_ALLOW_LOCAL=1 (tests with a fake push service).
 */
export function endpointOk(endpoint: string): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return process.env.KOKPIT_PUSH_ALLOW_LOCAL === "1" && u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
}

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

/**
 * One device: the brake (row-locked), then the request. Returns what happened, for tests and logs. `flush` = nothing
 * new, only what the brake held back earlier (`events` then only word a single held thing); "none" = nothing was held.
 */
async function toDevice(sql: Sql, project: Project, sub: Sub, events: PushEvent[], keys: NonNullable<ReturnType<typeof vapid>>, flush = false): Promise<"sent" | "held" | "gone" | "failed" | "none"> {
  const decision = await sql.begin(async (tx) => {
    const [row] = await tx`select extract(epoch from last_at) * 1000 as last_ms, held from push_throttle
      where subscription_id = ${sub.id} and project_id = ${project.id} for update`;
    const state = row ? { lastAt: Number(row.last_ms), held: Number(row.held) } : null;
    if (flush && !(state && state.held > 0)) return null;
    const b = brake(state, Date.now(), flush ? 0 : events.length);
    await tx`insert into push_throttle (subscription_id, project_id, last_at, held)
      values (${sub.id}, ${project.id}, to_timestamp(${b.next.lastAt / 1000}), ${b.next.held})
      on conflict (subscription_id, project_id) do update set last_at = excluded.last_at, held = excluded.held`;
    return b;
  });
  if (!decision) return "none";
  if (!decision.send) return "held";
  const n = notification(project, events, decision.total);
  const req = webpush.generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify({ title: n.title, url: n.url, tag: project.slug }),
    { vapidDetails: keys, TTL: 6 * 3600, urgency: "high", topic: project.slug.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || undefined },
  );
  try {
    const r = await fetch(req.endpoint, { method: "POST", headers: req.headers as Record<string, string>, body: req.body ? new Uint8Array(req.body) : undefined, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404 || r.status === 410) {
      await sql`delete from push_subscriptions where id = ${sub.id}`;
      return "gone";
    }
    if (!r.ok) { console.error("push failed", r.status); return "failed"; }
    await sql`update push_subscriptions set last_sent_at = now() where id = ${sub.id}`;
    return "sent";
  } catch (e) {
    console.error("push failed", (e as Error).name);
    return "failed";
  }
}

/**
 * Sends the events of one write of `project` to every device that wants them. `flush` = nothing new happened: only
 * what the brake held back goes out (to a device that has Kokpit visible by now it is dropped — Martin is looking).
 */
export async function sendPush(sql: Sql, project: Project, events: PushEvent[], flush = false): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const keys = vapid();
  if (!keys || !events.length) return out;
  const [p] = await sql`select push, archived_at, (select push_messages from settings where id = 1) as messages from projects where id = ${project.id}`;
  if (!p || !p.push || p.archived_at) return out;
  // plain messages only when Martin wants them (migration 029)
  const wanted = p.messages === false ? events.filter((e) => e.kind !== "msg") : events;
  if (!wanted.length) return out;
  const subs = await sql`select id::text, endpoint, p256dh, auth, coalesce(visible_until > now(), false) as visible from push_subscriptions`;
  const seen = await visibleHere(subs.map((s) => String(s.id)));
  await Promise.all(subs.map(async (s) => {
    if (s.visible || seen.has(String(s.id))) {
      if (flush) await sql`update push_throttle set held = 0 where subscription_id = ${String(s.id)} and project_id = ${project.id}`;
      out[String(s.id)] = "visible";
      return;
    }
    if (!endpointOk(String(s.endpoint))) { out[String(s.id)] = "bad-endpoint"; return; }
    out[String(s.id)] = await toDevice(sql, project, { id: String(s.id), endpoint: String(s.endpoint), p256dh: String(s.p256dh), auth: String(s.auth) }, wanted, keys, flush);
  }));
  return out;
}

/** What the brake held back for a device whose window is over goes out now; `last` = the events of the write that waited for it. */
export const flushHeld = (sql: Sql, project: Project, last: PushEvent[]) => sendPush(sql, project, last, true);

/** Milliseconds until the brake's window of this project ends on every device that has something held back (0 = none). */
export async function heldWait(sql: Sql, projectId: string): Promise<number> {
  const [r] = await sql`select extract(epoch from max(last_at) - now()) * 1000 as ms from push_throttle where project_id = ${projectId} and held > 0`;
  return r?.ms === null || r?.ms === undefined ? 0 : Math.max(0, Number(r.ms) + BRAKE_MS);
}
