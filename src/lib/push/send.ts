/**
 * Sending web push to Martin's devices after a session's write (route handlers call `pushAfter()`; the work runs
 * after the response). Keys from the environment: KOKPIT_VAPID_PUBLIC, KOKPIT_VAPID_PRIVATE (never leaves the server),
 * KOKPIT_VAPID_SUBJECT (optional). Without them nothing is sent. The payload is only {title, url, tag} — no content
 * of the item. A device that has Kokpit visible right now gets nothing; a gone subscription (404/410) is deleted.
 */
import webpush from "web-push";
import type { Sql } from "../db.ts";
import type { Project } from "../model.ts";
import { brake, notification, type PushEvent } from "./events.ts";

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

/** One device: the brake (row-locked), then the request. Returns what happened, for tests and logs. */
async function toDevice(sql: Sql, project: Project, sub: Sub, events: PushEvent[], keys: NonNullable<ReturnType<typeof vapid>>): Promise<"sent" | "held" | "gone" | "failed"> {
  const decision = await sql.begin(async (tx) => {
    const [row] = await tx`select extract(epoch from last_at) * 1000 as last_ms, held from push_throttle
      where subscription_id = ${sub.id} and project_id = ${project.id} for update`;
    const b = brake(row ? { lastAt: Number(row.last_ms), held: Number(row.held) } : null, Date.now(), events.length);
    await tx`insert into push_throttle (subscription_id, project_id, last_at, held)
      values (${sub.id}, ${project.id}, to_timestamp(${b.next.lastAt / 1000}), ${b.next.held})
      on conflict (subscription_id, project_id) do update set last_at = excluded.last_at, held = excluded.held`;
    return b;
  });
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

/** Sends the events of one write of `project` to every device that wants them. */
export async function sendPush(sql: Sql, project: Project, events: PushEvent[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const keys = vapid();
  if (!keys || !events.length) return out;
  const [p] = await sql`select push, archived_at from projects where id = ${project.id}`;
  if (!p || !p.push || p.archived_at) return out;
  const subs = await sql`select id::text, endpoint, p256dh, auth, coalesce(visible_until > now(), false) as visible from push_subscriptions`;
  await Promise.all(subs.map(async (s) => {
    if (s.visible) { out[String(s.id)] = "visible"; return; }
    if (!endpointOk(String(s.endpoint))) { out[String(s.id)] = "bad-endpoint"; return; }
    out[String(s.id)] = await toDevice(sql, project, { id: String(s.id), endpoint: String(s.endpoint), p256dh: String(s.p256dh), auth: String(s.auth) }, events, keys);
  }));
  return out;
}
