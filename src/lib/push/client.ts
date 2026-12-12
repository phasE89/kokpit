/**
 * Browser side of push: can this device take notifications (iPhone only from the home screen), subscribe /
 * unsubscribe with the server, and the device's subscription id for the "visible now" pings. Every storage access guarded.
 */
import { t } from "../i18n.ts";

export type PushSupport = "ok" | "ios-home" | "unsupported" | "no-server";

/** Pure: what the Settings section offers on this device. */
export function pushSupport(e: { ua: string; touchPoints: number; standalone: boolean; sw: boolean; push: boolean; notification: boolean; key: string | null }): PushSupport {
  if (!e.key) return "no-server";
  const ios = /iPhone|iPad|iPod/.test(e.ua) || (/Macintosh/.test(e.ua) && e.touchPoints > 1);
  if (ios && !e.standalone) return "ios-home";
  return e.sw && e.push && e.notification ? "ok" : "unsupported";
}

/** Short name of the device for the audit log ("iPhone", "Android", "Mac", …). */
export function deviceLabel(ua: string, touchPoints = 0): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return t("Zařízení");
}

/** The public VAPID key (base64url) as the bytes PushManager wants. */
export function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const ID_KEY = "kokpit-push-id";
export function readPushId(): string | null {
  try { return window.localStorage.getItem(ID_KEY); } catch { return null; }
}
export function writePushId(id: string | null): void {
  try { if (id) window.localStorage.setItem(ID_KEY, id); else window.localStorage.removeItem(ID_KEY); } catch { /* no storage: no "visible" pings */ }
}

export function detectSupport(key: string | null): PushSupport {
  const nav = navigator as Navigator & { standalone?: boolean };
  return pushSupport({
    ua: nav.userAgent, touchPoints: nav.maxTouchPoints ?? 0,
    standalone: window.matchMedia?.("(display-mode: standalone)").matches || nav.standalone === true,
    sw: "serviceWorker" in nav, push: "PushManager" in window, notification: "Notification" in window, key,
  });
}

async function send(method: "POST" | "DELETE", body: unknown): Promise<Response> {
  return fetch("/push/odber", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

/** This device's subscription, if the service worker and a subscription exist. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Asks for permission (must run from a tap), subscribes and tells the server. */
export async function enablePush(key: string): Promise<"on" | "denied" | "error"> {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "denied";
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe(); // a fresh one: the server's key may have changed
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    const r = await send("POST", { ...sub.toJSON(), label: deviceLabel(navigator.userAgent, navigator.maxTouchPoints ?? 0) });
    if (!r.ok) { await sub.unsubscribe(); return "error"; }
    writePushId(String((await r.json()).id));
    return "on";
  } catch {
    return "error";
  }
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription().catch(() => null);
  const id = readPushId();
  if (sub || id) await send("DELETE", sub ? { endpoint: sub.endpoint } : { id }).catch(() => null);
  await sub?.unsubscribe().catch(() => false);
  writePushId(null);
}

/** "Kokpit is visible on this device" (or not any more) — the server sends nothing here meanwhile. */
export function pingVisible(visible: boolean): void {
  const id = readPushId();
  if (!id) return;
  fetch("/push/videt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, visible }), keepalive: true })
    .then((r) => { if (r.status === 404) writePushId(null); })
    .catch(() => { /* offline: the server's window runs out by itself */ });
}
