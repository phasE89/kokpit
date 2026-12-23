"use client";
/**
 * The frame: on a computer a dark rail on the left (Přehled, projects with their mark, waiting count and session dot,
 * Přidat projekt; at the bottom Claude usage, Nastavení, Odhlásit — data and new versions load by themselves, the theme
 * lives in Nastavení); on a phone a top bar with the project switcher and, inside a project, a bottom bar with
 * the most used tabs (thumb reach) and "Víc" for the rest.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { openDrawer, usePhoneDrawer } from "./drawer";
import { RAIL_COOKIE, RAIL_FOLDED, isRailKey } from "@/lib/rail";
import { useBoard } from "./state";
import { useLook } from "./look";
import { ProjectMark, asksLabel, sessionText, useAgent } from "./common";
import { UsageMeter } from "./Usage";
import { useSocialNews } from "./Site";
import { tabPath } from "./ProjectView";
import { IconCalendar, IconChart, IconClose, IconLog, IconLogout, IconMore, IconNow, IconOverview, IconPlan, IconChat, IconIdea, IconPlus, IconPulse, IconRefresh, IconSettings, IconSidebar, IconTicket, IconTodo, Logo, IconMenu, IconMegaphone, IconSound, IconSoundOff, IconMail, IconReply, IconAsk } from "../Icons";
import { useSound } from "./sound";
import { logoutAction } from "@/app/actions";
import { TAB_LABEL, barTabs, menuTab, nowList, projectTabs, setupOf, tabCounts, urgencyOf, type ProjectData, type Tab } from "@/lib/model";
import { dayDiff } from "@/lib/time";
import { t, tn } from "@/lib/i18n";

function useCounts(p: ProjectData) {
  const { today } = useBoard();
  const list = nowList(p.items, today);
  return { n: list.length, hot: list.some((i) => urgencyOf(i, today).stripe === "red") };
}

/** Link that navigates by pushState (no request); modifier keys keep the browser's behaviour. */
export function NavLink({ href, className, children, current, onNavigate, ...rest }: {
  href: string; className?: string; children: ReactNode; current?: boolean; onNavigate?: () => void; "aria-label"?: string; title?: string;
}) {
  const { go } = useBoard();
  return (
    <a href={href} className={className} aria-current={current ? "page" : undefined} {...rest}
       onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(href); onNavigate?.(); }}>
      {children}
    </a>
  );
}

/**
 * Claude's unread messages next to the project: a small speech bubble with the number — its own link straight to the
 * project's Zprávy, whatever the row opens. Red while Claude waits there for a permission
 * (`permits`, counted in): the card is pinned above the message field.
 */
export function UnreadMsgs({ n, permits = 0, slug, pid, onNavigate }: { n: number; permits?: number; slug: string; pid: string; onNavigate?: () => void }) {
  const a = useAgent(pid);
  if (!n && !permits) return null;
  const unread = n ? tn(n, "Zprávy: {n} nepřečtená|Zprávy: {n} nepřečtené|Zprávy: {n} nepřečtených") : "";
  const label = permits ? [t("{Agent} čeká na povolení", a), unread].filter(Boolean).join(" · ") : unread;
  return (
    <NavLink href={`/p/${slug}/zpravy`} className={`msg-unread${permits ? " hot" : ""}`} aria-label={label} title={label} onNavigate={onNavigate}>
      <IconChat size={13} />{n + permits}
    </NavLink>
  );
}

/** Touch screens: the name in a menu row is too small a target of its own, so the whole row is one target there. */
const COARSE = "(pointer: coarse)";
function useCoarsePointer() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(COARSE); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(COARSE).matches,
    () => false,
  );
}

/**
 * A project in the menu: the row link covers the whole row (`.proj-link::after`) and opens the row's tab (Zprávy by
 * default); the name is a separate link above it to the name's tab (Teď by default) — both chosen in Nastavení, a tab
 * the project does not show falls back to its first (`menuTab`). With touch, or folded to a strip, the whole row is the
 * row link. The unread bubble keeps its own link to Zprávy and is the only indicator beside the name (the name wraps to
 * two lines, nothing shortens it). On the mark's corner an amber dot while a question of the project waits on his
 * answer — where the count of what waits on Teď used to be (the owner, 17. 12. 2026: "tyhle čísla v kolečkách
 * odstraň, upozornění na Teď nepotřebujeme. Místo toho tam dej ty oranžový kolečka, ať nejsou u těch zpráv").
 */
function RailProject({ p, current, folded }: { p: ProjectData; current: boolean; folded: boolean }) {
  const { now, unreadMsgs, permitsWaiting, asksWaiting } = useBoard();
  const { menu } = useLook();
  const coarse = useCoarsePointer();
  const asks = asksWaiting(p.project.id);
  const st = sessionText(p.project, now);
  const { slug, name } = p.project;
  const shown = projectTabs(p.project, p.items, now);
  // a project in its first setup has one thing to say: the setup panel on Teď
  const inSetup = !!setupOf(p.project, now);
  const rowTab = inSetup ? "ted" : menuTab(menu.row, shown);
  const nameTab = inSetup ? "ted" : menuTab(menu.name, shown);
  const rowHref = tabPath(slug, rowTab);
  const split = !coarse && !folded;
  return (
    <div className={`rail-item proj-row${current ? " is-current" : ""}`}>
      <NavLink href={rowHref} className="proj-link" current={current} title={folded ? `${name}${asks ? ` · ${asksLabel(asks)}` : ""}` : undefined}>
        {/* a question waits on him: the amber dot on the mark's corner (an app's badge without a number) */}
        <span className="proj-mark">
          <ProjectMark project={p.project} size={24} />
          {asks > 0 && <span className="proj-ask" aria-hidden />}
        </span>
        <span className="sr-only">{name} — {t(TAB_LABEL[rowTab])}</span>
        {asks > 0 && <span className="sr-only"> {asksLabel(asks)}</span>}
        {setupOf(p.project, now) && <span className="sr-only"> {t("Kokpit projekt nastavuje")}</span>}
        <span className="sr-only"> {st}</span>
      </NavLink>
      {split
        ? <NavLink href={tabPath(slug, nameTab)} className="proj-name grow">{name}<span className="sr-only"> — {t(TAB_LABEL[nameTab])}</span></NavLink>
        : <span className="proj-name grow" aria-hidden>{name}</span>}
      <UnreadMsgs n={unreadMsgs(p.project.id)} permits={permitsWaiting(p.project.id)} slug={slug} pid={p.project.id} />
    </div>
  );
}

/** Fold the left panel to a strip (`[` too); the cookie lets the server render it folded before the first paint. */
function useRailFold(initial: boolean) {
  const [folded, set] = useState(initial);
  const toggle = useCallback(() => {
    set((f) => {
      const next = !f;
      if (next) document.documentElement.dataset.rail = RAIL_FOLDED; else delete document.documentElement.dataset.rail;
      try {
        document.cookie = next ? `${RAIL_COOKIE}=${RAIL_FOLDED}; path=/; max-age=31536000; samesite=lax; secure` : `${RAIL_COOKIE}=; path=/; max-age=0; samesite=lax; secure`;
      } catch { /* no cookies: holds until reload */ }
      return next;
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isRailKey(e, e.target as HTMLElement | null) || document.querySelector("dialog[open]") || !window.matchMedia("(min-width: 1024px)").matches) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
  return { folded, toggle };
}

export function Rail({ folded0 = false }: { folded0?: boolean }) {
  const { folded, toggle } = useRailFold(folded0);
  const { active, route, today, items } = useBoard();
  const panel = useRef<HTMLElement>(null);
  const drawer = usePhoneDrawer(panel, JSON.stringify(route));
  const activeIds = new Set(active.map((p) => p.project.id));
  const total = nowList(items.filter((i) => activeIds.has(i.projectId)), today);
  const hot = total.some((i) => urgencyOf(i, today).stripe === "red");
  return (
    <>
    <aside ref={panel} className="rail" aria-label={t("Navigace")} {...(drawer.open ? { role: "dialog", "aria-modal": true } : {})}>
      <div className="rail-brand">
        <Logo /><span className="rail-brand-name">Kokpit</span>
        <button type="button" className="rail-fold" onClick={toggle} aria-expanded={!folded} aria-label={folded ? t("Rozbalit levý panel") : t("Sbalit levý panel")}
                title={folded ? t("Rozbalit panel ( [ )") : t("Sbalit panel ( [ )")}>
          <IconSidebar size={17} />
        </button>
        {/* phone: the panel is a drawer — closes here, by a drag back, a tap beside it or Esc */}
        <button type="button" className="icon-btn rail-close" onClick={drawer.close} aria-label={t("Zavřít panel")}><IconClose size={20} /></button>
      </div>
      <nav aria-label={t("Hlavní")}>
        <NavLink href="/" className="rail-item" current={route.view === "overview"} title={folded ? `${t("Přehled")}${total.length ? ` · ${t("čeká {n}", { n: total.length })}` : ""}` : undefined}>
          <IconOverview size={18} /><span className="grow">{t("Přehled")}</span>
          {total.length > 0 && <span className={`rail-count${hot ? " hot" : ""}`}>{total.length}</span>}
        </NavLink>
        {/* "Přidat projekt" is a small + beside the heading, not a row of its own (the owner 22. 12. 2026: "zabírá místo celý řádek") */}
        <div className="rail-head">
          <div className="rail-label">{t("Projekty")}</div>
          <NavLink href="/novy-projekt" className="rail-add" current={route.view === "new"} aria-label={t("Přidat projekt")} title={t("Přidat projekt")}>
            <IconPlus size={17} />
          </NavLink>
        </div>
        {active.map((p) => <RailProject key={p.project.id} p={p} current={route.view === "project" && route.slug === p.project.slug} folded={folded} />)}
      </nav>
      <div style={{ marginTop: "auto", paddingTop: 16 }}>
        <UsageMeter where="rail" folded={folded} />
        {/* Zvuk · Nastavení · Odhlásit: three signs side by side, the name only as a tooltip (the owner 22. 12. 2026:
            "není třeba mít žádný text u těch piktogramů dole, dát to vedle sebe a text jen při hoveru") */}
        <div className="rail-actions">
          <SoundButton className="rail-act" size={18} />
          <NavLink href="/nastaveni" className="rail-act" current={route.view === "settings"} aria-label={t("Nastavení")} title={t("Nastavení")}>
            <IconSettings size={18} />
          </NavLink>
          <form action={logoutAction}>
            <button type="submit" className="rail-act" aria-label={t("Odhlásit")} title={t("Odhlásit")}><IconLogout size={18} /></button>
          </form>
        </div>
      </div>
    </aside>
    <div className="drawer-scrim" aria-hidden="true" onClick={drawer.close} />
    </>
  );
}

/** The header button on a phone opens the left panel as a drawer (drawer.ts) — the one place to go anywhere (it replaced
 *  the "Kam" sheet, 4. 12. 2026). `sheet` stays for the callers' markup and is empty. */
export function useSwitcher() {
  return { open: openDrawer, sheet: null };
}

/** Phone top bar outside a project (Přehled, Nastavení, Nový projekt); a project's header band is its own switcher. */
export function TopBar() {
  const { projects, route, refresh, refreshing } = useBoard();
  const sw = useSwitcher();
  if (route.view === "project" && projects.some((p) => p.project.slug === route.slug)) return null;
  const title = route.view === "settings" ? t("Nastavení") : route.view === "new" ? t("Nový projekt") : t("Přehled");
  return (
    <>
      <header className="topbar">
        <button type="button" className="switcher" aria-haspopup="dialog" onClick={sw.open} aria-label={t("{title} — přepnout projekt", { title })}>
          <Logo size={22} />
          <span className="name">{title}</span>
          <IconMenu size={18} style={{ marginLeft: "auto", opacity: 0.75 }} />
        </button>
        <SoundButton />
        <RefreshButton refresh={refresh} refreshing={refreshing} />
      </header>
      {sw.sheet}
    </>
  );
}

/** The loudspeaker: the sound of a new message on / off at this device (sound.ts). In the left panel's row of signs or a header; on or off shows in the sign and the tooltip. */
export function SoundButton({ className = "icon-btn", size = 20 }: { className?: string; size?: number }) {
  const { soundHash } = useBoard();
  const { on, toggle } = useSound(soundHash);
  const I = on ? IconSound : IconSoundOff;
  const state = on ? t("zapnutý") : t("vypnutý");
  return (
    <button type="button" className={className} onClick={toggle} aria-pressed={on} aria-label={t("Zvuk zpráv")} title={`${t("Zvuk zpráv")}: ${state}`}>
      <I size={size} style={on ? undefined : { opacity: 0.6 }} />
    </button>
  );
}

export function RefreshButton({ refresh, refreshing, className = "icon-btn" }: { refresh: () => void; refreshing: boolean; className?: string }) {
  return (
    <button type="button" className={className} onClick={refresh} disabled={refreshing} aria-label={t("Obnovit")}>
      <IconRefresh size={20} style={refreshing ? { opacity: 0.5 } : undefined} />
    </button>
  );
}

function SheetLink({ href, current, onNavigate, children }: { href: string; current: boolean; onNavigate: () => void; children: ReactNode }) {
  return <NavLink href={href} className="sheet-item" current={current} onNavigate={onNavigate}>{children}</NavLink>;
}

// Zprávy right after Teď: away from the computer it is the channel to the session; the bar takes Teď and the next three
// tabs the project shows (barTabs), the rest are under Víc.
const TAB_ICON: Record<Tab, (p: { size?: number }) => ReactNode> = {
  ted: IconNow, zpravy: IconChat, ukoly: IconTodo, jira: IconTicket, prispevky: IconMegaphone, fb: IconMail, skupiny: IconOverview, komentare: IconReply, poptavky: IconAsk, rust: IconChart, plan: IconPlan, navrhy: IconIdea, cisla: IconChart, terminy: IconCalendar, stav: IconPulse, zaznam: IconLog,
};

/** Phone bottom bar inside a project. */
export function BottomBar({ p, tab }: { p: ProjectData; tab: Tab }) {
  const { today, now, unreadMsgs, permitsWaiting } = useBoard();
  const dlg = useRef<HTMLDialogElement>(null);
  const counts = tabCounts(p.items, today);
  const c = useCounts(p);
  const lateEvents = p.items.some((i) => i.kind === "event" && i.due && i.status === "open" && dayDiff(today, i.due) < 0);
  const asks = permitsWaiting(p.project.id);
  // Zprávy: unread messages + permission prompts waiting there (red while Claude waits for a permission)
  const badge = (t: Tab) => (news[t] ?? (t === "zpravy" ? { n: unreadMsgs(p.project.id) + asks, hot: asks > 0 } : t === "ted" ? { n: counts.ted, hot: c.hot } : t === "ukoly" ? { n: counts.ukoly, hot: false } : t === "terminy" ? { n: counts.terminy, hot: lateEvents } : { n: 0, hot: false }));
  const { bar: BAR, more: MORE } = barTabs(projectTabs(p.project, p.items, now));
  const news = useSocialNews(p, tab);
  const moreNews = MORE.map((tb) => news[tb]).filter((x) => !!x);
  const moreN = (MORE.includes("terminy") ? counts.terminy : 0) + moreNews.reduce((n, x) => n + x.n, 0);
  const moreHot = (MORE.includes("terminy") && lateEvents) || moreNews.some((x) => x.hot);
  const inMore = MORE.includes(tab);
  return (
    <>
      <nav className="bottombar" aria-label={t("Karty projektu")}>
        {BAR.map((tb) => {
          const I = TAB_ICON[tb];
          const b = badge(tb);
          return (
            <NavLink key={tb} href={tabPath(p.project.slug, tb)} className="bb-item" current={tb === tab}>
              <I size={22} />
              <span>{t(TAB_LABEL[tb])}</span>
              {b.n > 0 && <span className={`bb-badge${b.hot ? " hot" : ""}`}>{b.n}</span>}
            </NavLink>
          );
        })}
        {MORE.length > 0 && (
          <button type="button" className="bb-item" aria-current={inMore ? "page" : undefined} aria-haspopup="dialog" onClick={() => dlg.current?.showModal()}>
            <IconMore size={22} />
            <span>{inMore ? t(TAB_LABEL[tab]) : t("Víc")}</span>
            {moreN > 0 && <span className={`bb-badge${moreHot ? " hot" : ""}`}>{moreN}</span>}
          </button>
        )}
      </nav>
      <dialog ref={dlg} className="sheet" aria-label={t("Další karty")} onClick={(e) => { if (e.target === e.currentTarget) dlg.current?.close(); }}>
        <div className="sheet-grab" aria-hidden />
        <div className="sheet-head">
          <strong style={{ fontSize: 15 }}>{p.project.name}</strong>
          <button type="button" className="icon-btn" onClick={() => dlg.current?.close()} aria-label={t("Zavřít")}><IconClose size={20} /></button>
        </div>
        <nav aria-label={t("Další karty")}>
          {MORE.map((tb) => {
            const I = TAB_ICON[tb];
            const b = badge(tb);
            return (
              <SheetLink key={tb} href={tabPath(p.project.slug, tb)} current={tb === tab} onNavigate={() => dlg.current?.close()}>
                <I size={20} /><span style={{ flex: 1 }}>{t(TAB_LABEL[tb])}</span>
                {b.n > 0 && <span className={`count${b.hot ? " hot" : ""}`}>{b.n}</span>}
              </SheetLink>
            );
          })}
        </nav>
      </dialog>
    </>
  );
}
