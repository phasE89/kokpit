/*
 * Kokpit's service worker: only push notifications (no caching, no fetch handler — pages always come from the server).
 * The payload is {title, url, tag}; a tap focuses an open Kokpit window and goes to `url`, or opens one.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const sameSite = (u) => (typeof u === "string" && u.startsWith("/") && !u.startsWith("//") ? u : "/");

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  const title = typeof d.title === "string" && d.title ? d.title.slice(0, 120) : "Kokpit";
  // the app icon gets a badge (a dot — the push carries no count; the page sets the exact number when it opens)
  const badge = self.navigator && typeof self.navigator.setAppBadge === "function" ? self.navigator.setAppBadge().catch(() => {}) : Promise.resolve();
  e.waitUntil(Promise.all([badge, self.registration.showNotification(title, {
    tag: typeof d.tag === "string" ? d.tag.slice(0, 64) : undefined,
    renotify: typeof d.tag === "string",
    icon: "/icon-192.png",
    data: { url: sameSite(d.url) },
  })]));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(sameSite(e.notification.data && e.notification.data.url), self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      try {
        await w.focus();
        if ("navigate" in w) { await w.navigate(url); return; }
      } catch { /* not controlled: open a new one below */ }
    }
    await self.clients.openWindow(url);
  })());
});
