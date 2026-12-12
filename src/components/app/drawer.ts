"use client";
/**
 * On a phone the left panel is a drawer (zakladatel 4. 12. 2026: "na mobilu swipnutelnou lištu vlevo, ať je to podobné
 * jako na desktopu") — the same panel as on a computer, slid in from the left. It replaces the "Kam" sheet: only the
 * header button opens it — and a swipe right from the screen's left edge (zakladatel 11. 12. 2026: "swipe je aktuálně
 * Zpět, to nechci, chci aby se zobrazilo menu vlevo"). That edge is the system's "back" on iOS even in the installed
 * app, and the two ran at once (5. 12. 2026), so the touch that starts on the edge is taken away from the system
 * (preventDefault on touchstart) and the panel opens once the finger has gone right; a tap there is passed on as a
 * click. It closes by a drag back inside the open panel, a tap beside it, Esc, or going anywhere.
 * While open the rest of the page is inert and the focus stays in the panel; reduced motion = no slide.
 */
import { useEffect, useState, type RefObject } from "react";

const EVENT = "kokpit:drawer";
const PHONE = "(max-width: 1023px)";
const EDGE = 22; // a touch starting this close to the left edge: ours (opens the panel), not the system's "back"

export const openDrawer = () => window.dispatchEvent(new CustomEvent(EVENT, { detail: true }));

export function usePhoneDrawer(panel: RefObject<HTMLElement | null>, routeKey: string) {
  const [open, setOpen] = useState(false);

  // open from the header button (any component), close on Esc
  useEffect(() => {
    const onOpen = () => { if (window.matchMedia(PHONE).matches) setOpen(true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener(EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(EVENT, onOpen); window.removeEventListener("keydown", onKey); };
  }, []);

  // going anywhere closes it
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reacts to navigation (the route changed)
  useEffect(() => { setOpen(false); }, [routeKey]);

  // open: the page beside it inert, focus inside, back to the opener on close
  useEffect(() => {
    const root = document.documentElement;
    const el = panel.current;
    if (!open || !el) { delete root.dataset.drawer; return; }
    root.dataset.drawer = "";
    const opener = document.activeElement as HTMLElement | null;
    const others = [...document.querySelectorAll<HTMLElement>(".app > *:not(.rail), body > .bottombar")].filter((x) => x !== el && !x.classList.contains("drawer-scrim"));
    others.forEach((x) => { x.inert = true; });
    el.querySelector<HTMLElement>("a[aria-current], a, button")?.focus({ preventScroll: true });
    return () => {
      delete root.dataset.drawer;
      others.forEach((x) => { x.inert = false; });
      opener?.focus?.({ preventScroll: true });
    };
  }, [open, panel]);

  // drag from the left edge to open, drag the panel back to close
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    let x0 = 0, y0 = 0, t0 = 0, mode: "close" | "open" | null = null, decided = false, dx = 0, dy = 0;
    const width = () => el.getBoundingClientRect().width || 300;
    const set = (px: number | null) => {
      if (px === null) { el.style.removeProperty("--drag"); el.classList.remove("dragging"); return; }
      el.classList.add("dragging");
      el.style.setProperty("--drag", `${px}px`);
    };
    const start = (e: TouchEvent) => {
      if (!window.matchMedia(PHONE).matches || e.touches.length !== 1) return;
      const t = e.touches[0];
      const isOpen = document.documentElement.hasAttribute("data-drawer");
      if (!isOpen && t.clientX > EDGE) return;
      if (isOpen && t.clientX <= EDGE) return;
      // closed and on the edge: ours, so the system's back gesture does not start
      if (!isOpen) { if (!e.cancelable) return; e.preventDefault(); }
      mode = isOpen ? "close" : "open";
      x0 = t.clientX; y0 = t.clientY; t0 = performance.now(); decided = false; dx = 0; dy = 0;
    };
    const move = (e: TouchEvent) => {
      if (!mode) return;
      const t = e.touches[0];
      dx = t.clientX - x0;
      dy = t.clientY - y0;
      if (mode === "open") {
        // the finger went right far enough: the panel slides in (its own transition), the rest of the touch is done
        if (dx > 36 && Math.abs(dy) < dx) { mode = null; setOpen(true); }
        else if (Math.abs(dy) > 60) mode = null;
        return;
      }
      if (!decided) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        decided = true;
        if (Math.abs(dy) > Math.abs(dx)) { mode = null; return; } // a vertical scroll, not ours
      }
      set(Math.min(0, dx));
    };
    const end = () => {
      if (!mode) return;
      if (mode === "open") {
        // a tap on the edge (its default was prevented): pass it on to what lies there
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8 && performance.now() - t0 < 600) {
          const hit = document.elementFromPoint(x0, y0) as HTMLElement | null;
          hit?.closest<HTMLElement>("a, button, input, textarea, select, label, summary, [role=button], [tabindex]")?.focus?.({ preventScroll: true });
          hit?.click?.();
        }
        mode = null;
        return;
      }
      const w = width(), v = dx / Math.max(1, performance.now() - t0); // px per ms
      if (decided && (dx < -w * 0.3 || v < -0.5)) setOpen(false);
      set(null);
      mode = null;
    };
    document.addEventListener("touchstart", start, { passive: false }); // not passive: the edge touch is prevented
    document.addEventListener("touchmove", move, { passive: true });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
  }, [panel]);

  return { open, close: () => setOpen(false) };
}
