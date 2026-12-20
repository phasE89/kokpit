"use client";
/** The whole signed-in app on one page: frame + the view chosen by the address. */
import { useEffect, useRef, useState } from "react";
import { BoardProvider, useBoard } from "./state";
import { BottomBar, Rail, TopBar } from "./Shell";
import { Overview } from "./Overview";
import { ProjectView } from "./ProjectView";
import { NewProject, Settings, forgetNewProject, forgetSettings } from "./Settings";
import { Empty } from "./common";
import { DetailHost } from "./Detail";
import { LookProvider, useLook } from "./look";
import { SheetBottom, SheetTop } from "./Sheet";
import { SheetFill } from "./SheetFill";
import type { Dashboard } from "@/lib/model";
import { SHEET_DOC, SHEET_EXT, SHEET_ICON, type Look } from "@/lib/look";
import type { Appearance } from "@/lib/appearance";
import { t } from "@/lib/i18n";
import { TAB_BLINK_MS, tabCall, tabCallText, tabTitle, type TabCall, type TabCounts } from "@/lib/tabcall";

/** ms a pressed pointer keeps the bottom bar from coming back under it (see `held` in useKeyboardInset). */
const HELD_MS = 800;

/**
 * --kb on <html>: how much of the layout viewport the on-screen keyboard covers (visualViewport), so a docked field
 * (Zprávy) sits right above the keyboard, not behind it; 0 without a keyboard.
 */
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const touch = window.matchMedia("(pointer: coarse)");
    // a field that brings up the on-screen keyboard has the focus (an installed iPhone app shrinks the whole window, so
    // the viewport difference alone does not tell)
    const typing = () => {
      const a = document.activeElement;
      return touch.matches && !!a && (a instanceof HTMLTextAreaElement
        || (a instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "range", "file", "color"].includes(a.type))
        || (a instanceof HTMLElement && a.isContentEditable));
    };
    // A pressed pointer: the bottom bar does not come back under it. A mouse press on "Odeslat" takes the focus from
    // the field at once (a finger's tap only after it is lifted), the bar came back with the next frame and moved the
    // dock up by its height — the release then missed the button: no click, nothing sent (found 15. 12. 2026 in
    // browser scenarios that lost a tap now and then; a hand on a touch laptop presses longer than a frame every
    // time). So while a pointer is held the bar's return waits for the release, HELD_MS at most — a release that never
    // comes (a pointer let go outside the window) must not hide the bar for good.
    let heldAt = 0;
    let later = false;
    let lateTimer = 0;
    const held = () => heldAt > 0 && performance.now() - heldAt < HELD_MS;
    const set = () => {
      const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
      root.style.setProperty("--kb", `${kb > 80 ? kb : 0}px`);
      // keyboard open: the bottom bar steps aside and the field sits right on the keyboard (zakladatel 4. 12. 2026)
      if (kb > 80 || typing()) { later = false; root.setAttribute("data-kb", ""); }
      else if (held() && root.hasAttribute("data-kb")) {
        later = true;
        window.clearTimeout(lateTimer);
        lateTimer = window.setTimeout(set, HELD_MS + 50);
      } else { later = false; root.removeAttribute("data-kb"); }
    };
    const onDown = () => { heldAt = performance.now(); };
    // the click follows the release in the same task: the bar comes back with the next frame, after it
    const onUp = () => { heldAt = 0; if (later) requestAnimationFrame(set); };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onUp, true);
    set();
    vv?.addEventListener("resize", set);
    vv?.addEventListener("scroll", set);
    // A page shorter than the window (a new project's Zprávy with a message or two): iOS still pans it up to bring the
    // focused field into view, the header leaves the screen and the field hangs in the middle (zakladatel 11. 12. 2026).
    // Such a page has nowhere to scroll, so the pan is undone and --kb alone lifts the field onto the keyboard.
    const settle = () => {
      if (vv && vv.offsetTop > 1 && typing() && document.documentElement.scrollHeight - window.innerHeight < 4) window.scrollTo(0, 0);
      set();
    };
    let timers: number[] = [];
    const onFocus = () => {
      requestAnimationFrame(set);
      timers.forEach((x) => window.clearTimeout(x));
      timers = [80, 300, 600].map((ms) => window.setTimeout(settle, ms)); // the keyboard's slide takes a while
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onFocus);
    return () => {
      vv?.removeEventListener("resize", set); vv?.removeEventListener("scroll", set);
      document.removeEventListener("focusin", onFocus); document.removeEventListener("focusout", onFocus);
      document.removeEventListener("pointerdown", onDown, true); document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
      timers.forEach((x) => window.clearTimeout(x));
      window.clearTimeout(lateTimer);
    };
  }, []);
}

/**
 * Unread messages and waiting permission prompts across projects (the same numbers as on the left panel's bubbles) in
 * the browser tab's title — "(3) Kokpit" — and on the installed app's icon (Badging API: Android Chrome, iOS 16.4+
 * with notifications; elsewhere nothing). What comes while he is not looking at Kokpit makes the tab call for him:
 * the title blinks with "● Nová zpráva" and the icon wears a red dot until he is back (src/lib/tabcall.ts).
 */
/** The tab's icon follows the look without a reload: Tabulka swaps the page's icon links for a plain sheet and puts
 *  them back when another look is chosen. The apple-touch-icon and the manifest are not touched. */
function sheetIcon(on: boolean) {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]')];
  for (const l of links) {
    if (on) {
      if (!l.dataset.href) l.dataset.href = l.getAttribute("href") ?? "";
      if (!l.dataset.type) l.dataset.type = l.getAttribute("type") ?? "";
      l.setAttribute("href", SHEET_ICON);
      l.setAttribute("type", "image/svg+xml");
      l.removeAttribute("sizes");
    } else if (l.dataset.href !== undefined) {
      l.setAttribute("href", l.dataset.href);
      if (l.dataset.type) l.setAttribute("type", l.dataset.type); else l.removeAttribute("type");
    }
  }
}

/** The page's icon with a red dot in its corner (drawn once per icon), or null where it cannot be drawn. */
let dotted: { from: string; url: string } | null = null;
async function dottedIcon(href: string): Promise<string | null> {
  if (dotted?.from === href) return dotted.url;
  try {
    const img = new Image();
    img.src = href;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    if (!g) return null;
    g.drawImage(img, 0, 0, 64, 64);
    g.beginPath(); g.arc(46, 18, 17, 0, 2 * Math.PI); g.fillStyle = "#ffffff"; g.fill();
    g.beginPath(); g.arc(46, 18, 13.5, 0, 2 * Math.PI); g.fillStyle = "#e5484d"; g.fill();
    dotted = { from: href, url: c.toDataURL("image/png") };
    return dotted.url;
  } catch { return null; }
}

/** While the tab calls for the owner, its icon wears the red dot; afterwards the page's own icon links are back. */
function callIcon(on: boolean): () => void {
  if (!on) return () => {};
  let off = false;
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]')];
  const was = links.map((l) => ({ l, href: l.getAttribute("href"), type: l.getAttribute("type"), sizes: l.getAttribute("sizes") }));
  const base = (links.find((l) => l.getAttribute("type") === "image/png") ?? links[0])?.href;
  if (base) void dottedIcon(base).then((url) => {
    if (off || !url) return;
    for (const l of links) { l.setAttribute("href", url); l.setAttribute("type", "image/png"); l.removeAttribute("sizes"); }
  });
  return () => {
    off = true;
    for (const w of was) for (const [k, v] of [["href", w.href], ["type", w.type], ["sizes", w.sizes]] as const) {
      if (v === null) w.l.removeAttribute(k); else if (w.l.getAttribute(k) !== v) w.l.setAttribute(k, v);
    }
  };
}

const lookingNow = () => document.visibilityState === "visible" && document.hasFocus();

function UnreadBadge() {
  const { active, unreadMsgs, permitsWaiting } = useBoard();
  const msgs = active.reduce((s, p) => s + unreadMsgs(p.project.id), 0);
  const waits = active.reduce((s, p) => s + permitsWaiting(p.project.id), 0);
  const n = msgs + waits;
  const sheet = useLook().look === "tabulka";
  // Tabulka: a workbook's name, "*" (unsaved changes) instead of the count; the app badge still counts
  const doc = `${t(SHEET_DOC)}${SHEET_EXT}`;
  // The tab calls for him (src/lib/tabcall.ts): something came while he was not looking at Kokpit.
  const [call, setCall] = useState<TabCall | null>(null);
  const [lit, setLit] = useState(false);
  const before = useRef<TabCounts | null>(null);
  useEffect(() => {
    const was = before.current;
    const now = { msgs, permits: waits };
    before.current = now;
    if (!was) return; // what was there when the page loaded is no news
    setCall((cur) => (lookingNow() ? null : tabCall(was, now, cur)));
  }, [msgs, waits]);
  useEffect(() => {
    const back = () => { if (lookingNow()) setCall(null); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, []);
  const calling = !!call && !sheet;
  useEffect(() => {
    if (!calling) return;
    const iv = setInterval(() => setLit((v) => !v), TAB_BLINK_MS);
    return () => { clearInterval(iv); setLit(false); };
  }, [calling]);
  useEffect(() => callIcon(calling), [calling]);
  const want = calling && call && !lit ? tabCallText(call) : tabTitle(n, sheet, doc);
  useEffect(() => {
    document.title = want;
    // a navigation may put the page's own title back: keep the number in it
    const t = document.querySelector("title");
    const mo = t ? new MutationObserver(() => { if (document.title !== want) document.title = want; }) : null;
    if (t && mo) mo.observe(t, { childList: true, characterData: true, subtree: true });
    return () => mo?.disconnect();
  }, [want]);
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    try {
      if (n > 0) void nav.setAppBadge?.(n)?.catch(() => {});
      else void nav.clearAppBadge?.()?.catch(() => {});
    } catch { /* not supported */ }
  }, [n]);
  useEffect(() => sheetIcon(sheet), [sheet]);
  return null;
}

export function App({ data, look, stored = null, railFolded = false }: { data: Dashboard; look: Look; stored?: Appearance | null; railFolded?: boolean }) {
  useKeyboardInset();
  return (
    <LookProvider initial={look} stored={stored}>
    <BoardProvider data={data}>
      <UnreadBadge />
      <div className="app">
        <Rail folded0={railFolded} />
        <div style={{ minWidth: 0 }}>
          <SheetTop />
          <TopBar />
          <main className="main" id="obsah">
            <View />
            <SheetFill />
          </main>
          <SheetBottom />
          <DetailHost />
          <NewVersionBar />
        </div>
      </div>
    </BoardProvider>
    </LookProvider>
  );
}

/** „Je tu nová verze · Načíst“ — only when a newer build could not be loaded by itself (something was being written). */
function NewVersionBar() {
  const { newVersion, loadNewVersion } = useBoard();
  return (
    <div role="status" aria-live="polite">
      {newVersion && (
        <div className="newver">
          <span>{t("Je tu nová verze")}</span>
          <button type="button" className="btn btn-p" onClick={() => loadNewVersion()}>{t("Načíst")}</button>
        </div>
      )}
    </div>
  );
}

function View() {
  const { route, projects, go } = useBoard();
  const inSettings = route.view === "settings";
  useEffect(() => { if (!inSettings) forgetSettings(); }, [inSettings]);
  // Nový projekt keeps a folder chosen or a token just made while it is on the screen (a fresh page may mount it anew)
  const inNew = route.view === "new";
  useEffect(() => { if (!inNew) forgetNewProject(); }, [inNew]);
  if (route.view === "overview") return <Overview />;
  if (route.view === "settings") return <Settings />;
  if (route.view === "new") return <NewProject />;
  if (route.view === "project") {
    const p = projects.find((x) => x.project.slug === route.slug);
    if (p) return (<><ProjectView p={p} tab={route.tab} /><BottomBar p={p} tab={route.tab} /></>);
  }
  return (
    <div className="wrap" style={{ paddingTop: 32 }}>
      <Empty title={t("Tady nic není.")}>
        <button type="button" className="link" style={{ display: "block", margin: "8px auto 0" }} onClick={() => go("/")}>{t("Zpět na přehled")}</button>
      </Empty>
    </div>
  );
}
