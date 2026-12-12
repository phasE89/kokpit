"use client";
/**
 * The chosen look (Klasický, Klubovna or a scene on it) and app icon for the whole signed-in app. Kept with the account on the server
 * (settings.appearance, migration 014) — the server renders the right look before the first paint and an update or
 * Safari's 7-day limit on cookies written by JavaScript cannot undo it. The cookie stays only as a quick copy (the
 * page used it before the account had a value; that value is uploaded once). Switching changes <html data-look> (and data-tema) at once.
 * The same account value carries where a project's row in the left menu leads (`menu`, Nastavení → Levé menu).
 */
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { LOOK_COOKIE, lookAttrs, type Look } from "@/lib/look";
import { DEFAULT_ICON, menuOf, type Appearance, type IconId } from "@/lib/appearance";
import type { Tab } from "@/lib/model";
import { setAppearanceAction } from "@/app/actions";

/** `menu`: the tabs a click on a project's name / elsewhere in its row of the left menu opens (settings.appearance). */
type Menu = { name: Tab; row: Tab };
type Ctx = { look: Look; setLook: (l: Look) => void; icon: IconId; setIcon: (i: IconId) => void; menu: Menu; setMenu: (m: Partial<Menu>) => void };
const LookCtx = createContext<Ctx>({ look: "klasicky", setLook: () => {}, icon: DEFAULT_ICON, setIcon: () => {}, menu: menuOf(null), setMenu: () => {} });

export function LookProvider({ initial, stored = null, children }: { initial: Look; stored?: Appearance | null; children: ReactNode }) {
  const [look, set] = useState<Look>(initial);
  const [icon, setIconState] = useState<IconId>(stored?.icon ?? DEFAULT_ICON);
  const copy = (l: Look) => {
    try {
      document.cookie = l !== "klasicky"
        ? `${LOOK_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax; secure`
        : `${LOOK_COOKIE}=; path=/; max-age=0; samesite=lax; secure`;
    } catch { /* no cookies: the account keeps it */ }
  };
  const setLook = (l: Look) => {
    set(l);
    const a = lookAttrs(l), d = document.documentElement.dataset;
    if (a.look) d.look = a.look; else delete d.look;
    if (a.tema) d.tema = a.tema; else delete d.tema;
    copy(l);
    void setAppearanceAction({ look: l });
  };
  const setIcon = (i: IconId) => { setIconState(i); void setAppearanceAction({ icon: i }); };
  const [menu, setMenuState] = useState<Menu>(() => menuOf(stored));
  const setMenu = (m: Partial<Menu>) => {
    setMenuState((x) => ({ ...x, ...m }));
    void setAppearanceAction({ ...(m.name ? { menuName: m.name } : {}), ...(m.row ? { menuRow: m.row } : {}) });
  };

  // A page brought back from the browser's back-forward cache (a swipe back on a phone) still wears the look it had
  // when it was left: if another look was chosen since (the cookie is its quick copy), load it anew.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      const c = document.cookie.split("; ").find((x) => x.startsWith(`${LOOK_COOKIE}=`))?.split("=")[1];
      if ((c || "klasicky") !== look) location.reload();
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, [look]);

  // The account has no look / theme yet (before migration 014): upload what this device remembered, once.
  useEffect(() => {
    if (!stored) return; // the database could not be read: do not guess
    const patch: { look?: Look; theme?: string } = {};
    if (!stored.look && initial !== "klasicky") patch.look = initial;
    if (!stored.theme) {
      let t: string | null = null;
      try { t = localStorage.getItem("kokpit-theme"); } catch { /* private mode */ }
      if (t === "light" || t === "dark") patch.theme = t;
    }
    if (patch.look || patch.theme) void setAppearanceAction(patch);
  }, [stored, initial]);

  return <LookCtx value={{ look, setLook, icon, setIcon, menu, setMenu }}>{children}</LookCtx>;
}

export const useLook = () => use(LookCtx);
