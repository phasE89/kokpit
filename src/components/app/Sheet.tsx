"use client";
/**
 * The frame of the Tabulka look (src/app/looks/tabulka.css): the Klasický board inside a spreadsheet window, rendered
 * only while that look is on. Top (fixed): the title bar with the workbook name and Obnovit / Nastavení / Odhlásit,
 * the row of tabs ("Soubor" opens a real menu; inside a project the project's own cards sit here — the stylesheet
 * moves `nav.tabs` into this row), a toolbar (decoration), the formula bar (the row under the pointer or with the
 * focus: its cell reference and its full text) and the column letters. Bottom (fixed): sheet tabs = Přehled and the
 * projects (waiting count, unread messages, "+" = add project) and the status bar (the agent, what waits, the
 * usage limits). In the page: empty numbered rows after the content (`SheetFill`), so the sheet never ends in a void.
 * Everything drawn only for the look is aria-hidden and never focusable; everything that can be clicked does something.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useBoard } from "./state";
import { useLook } from "./look";
import { NavLink, SoundButton, UnreadMsgs } from "./Shell";
import { asksLabel } from "./common";
import { UsageMeter } from "./Usage";
import { tabPath } from "./ProjectView";
import { openDrawer } from "./drawer";
import { IconLogout, IconPlus, IconRefresh, IconSettings } from "../Icons";
import { logoutAction } from "@/app/actions";
import { TAB_LABEL, menuTab, nowList, projectTabs, sessionOf, setupOf, urgencyOf, type ProjectData } from "@/lib/model";
import { t } from "@/lib/i18n";
import { SHEET_DOC, SHEET_EXT } from "@/lib/look";
import { agentOf, agentVars } from "@/lib/agent";
import { ago } from "@/lib/time";


/**
 * What counts as one row of the sheet: each gets a row number (CSS counter `xr` in tabulka.css — keep the two lists
 * the same) and the formula bar names it by that number.
 */
export const SHEET_LINES = [
  ".phead:not(.phead-row) > *", ".headline", "li.row", ".rows ~ .btn-t", ".msg-notice", ".glabel", "h2.h2", "details.fold > summary",
  ".pcard", ".next-item", ".ov-row", ".tl", ".toast", ".empty", ".msg", ".msg-day", ".msg-sys", ".msg-new", ".tl-item", ".add-todo",
  "[role=\"tabpanel\"] > div > .seg", ".vs-h", ".vs-more", ".vs-foot", ".session-line", "ul.links", ".tile", ".plan-card", ".filters",
  ".dgroup", ".dtiles", ".cal", ".cal-mails > li", ".cal-done > li", ".idea-tools", ".isb-bar", ".idea-grid", ".matrix", ".msgs-older",
  ".msgs-empty", ".msgs-note", ".page-narrow > .section > :not(h2, ul, details)", ".page-narrow > .section > ul > li", ".xl-fill > i",
].join(", ");

const useOn = () => useLook().look === "tabulka";

export function SheetMark({ size = 18 }: { size?: number }) {
  return (
    <svg className="xl-mark" width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="16" height="16" rx="2.5" fill="#1f7a4a" />
      <rect x="4" y="4" width="10" height="10" rx="0.5" fill="#fff" />
      <path d="M4 7.4h10M4 10.6h10M7.6 4v10" stroke="#1f7a4a" strokeWidth="1.1" />
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Top
// ---------------------------------------------------------------------------------------------------------------

export function SheetTop() {
  return useOn() ? <Top /> : null;
}

function pageName(route: ReturnType<typeof useBoard>["route"], p: ProjectData | undefined): string {
  if (route.view === "settings") return t("Nastavení");
  if (route.view === "new") return t("Nový projekt");
  if (route.view === "project" && p) return p.project.name;
  return t("Přehled");
}

function Top() {
  const { route, projects, refresh, refreshing } = useBoard();
  const p = route.view === "project" ? projects.find((x) => x.project.slug === route.slug) : undefined;
  const name = pageName(route, p);
  return (
    <div className="xl-top">
      <div className="xl-title">
        {/* phone: the menu button opens the left panel (every project, settings, usage) */}
        <button type="button" className="xl-ic xl-burger" onClick={openDrawer} aria-label={t("{title} — přepnout projekt", { title: name })}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false"><path d="M3 5h12M3 9h12M3 13h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <SheetMark />
        <span className="xl-doc"><span className="xl-doc-name">{t(SHEET_DOC)}{SHEET_EXT}</span><span className="xl-doc-dash"> — </span><span className="xl-doc-sheet">{name}</span></span>
        <span className="xl-title-end">
          <SoundButton className="xl-ic" size={16} />
          <button type="button" className="xl-ic" onClick={refresh} disabled={refreshing} aria-label={t("Obnovit")} title={t("Obnovit")}>
            <IconRefresh size={16} style={refreshing ? { opacity: 0.5 } : undefined} />
          </button>
          <NavLink href="/nastaveni" className="xl-ic xl-desk" aria-label={t("Nastavení")} title={t("Nastavení")} current={route.view === "settings"}>
            <IconSettings size={16} />
          </NavLink>
          <form action={logoutAction} className="xl-desk">
            <button type="submit" className="xl-ic" aria-label={t("Odhlásit")} title={t("Odhlásit")}><IconLogout size={16} /></button>
          </form>
        </span>
      </div>
      <div className="xl-tabsrow">
        <FileMenu />
        {/* inside a project its cards are here (nav.tabs, moved by the stylesheet); elsewhere the page's own tab */}
        {!p && <span className="xl-ptab" aria-hidden="true">{name}</span>}
      </div>
      <Toolbar />
      <FormulaBar />
      <Columns />
    </div>
  );
}

/** "Soubor": a real menu — Přehled, Přidat projekt, Obnovit, Nastavení, Odhlásit (popover: Esc and a click outside close it). */
const noSubscribe = () => () => {};

function FileMenu() {
  const { refresh, route } = useBoard();
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // the Popover API where the browser has it (light dismiss, top layer); otherwise a plain toggled list
  const native = useSyncExternalStore(noSubscribe, () => "togglePopover" in HTMLElement.prototype, () => false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || !native) return;
    const onToggle = (ev: Event) => {
      const opened = (ev as ToggleEvent).newState === "open";
      setOpen(opened);
      if (opened && btn.current) {
        const r = btn.current.getBoundingClientRect();
        el.style.left = `${Math.round(r.left)}px`;
        el.style.top = `${Math.round(r.bottom)}px`;
        el.querySelector<HTMLElement>("a, button")?.focus();
      }
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, [native]);
  const close = () => { try { box.current?.hidePopover(); } catch { /* closed */ } setOpen(false); };
  const item = (href: string, label: string, icon: ReactNode, current: boolean) => (
    <NavLink href={href} className="xl-mi" current={current} onNavigate={close}>{icon}<span>{label}</span></NavLink>
  );
  return (
    <>
      <button ref={btn} type="button" className="xl-file" aria-expanded={open} aria-controls={id}
              {...(native ? { popoverTarget: id } : { onClick: () => setOpen((o) => !o) })}>
        {t("Soubor")}
      </button>
      <div ref={box} id={id} className="xl-menu" role="group" aria-label={t("Soubor")} {...(native ? { popover: "auto" as const } : { hidden: !open })}
           onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); close(); btn.current?.focus(); } }}>
        {item("/", t("Přehled"), <span className="xl-mi-ic" aria-hidden="true"><SheetMark size={14} /></span>, route.view === "overview")}
        {item("/novy-projekt", t("Přidat projekt"), <IconPlus size={15} />, route.view === "new")}
        <button type="button" className="xl-mi" onClick={() => { refresh(); close(); }}><IconRefresh size={15} /><span>{t("Obnovit")}</span></button>
        <span className="xl-mi-sep" aria-hidden="true" />
        {item("/nastaveni", t("Nastavení"), <IconSettings size={15} />, route.view === "settings")}
        <form action={logoutAction}><button type="submit" className="xl-mi"><IconLogout size={15} /><span>{t("Odhlásit")}</span></button></form>
      </div>
    </>
  );
}

/** Pure decoration: a spreadsheet's formatting toolbar. aria-hidden, not focusable, no hover — nothing looks pressable. */
function Toolbar() {
  const s = { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true, focusable: false, fill: "none", stroke: "currentColor", strokeWidth: 1.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  const sep = (k: string) => <i key={k} className="xl-sep" />;
  return (
    <div className="xl-tools" aria-hidden="true">
      <span className="xl-tb"><svg {...s}><rect x="3.5" y="2.5" width="9" height="11.5" rx="1" /><path d="M6 2.5h4v2H6z" /><path d="M5.5 8h5M5.5 10.5h3.5" /></svg></span>
      <span className="xl-tb"><svg {...s}><circle cx="4.5" cy="12" r="2" /><circle cx="11.5" cy="12" r="2" /><path d="M5.8 10.4 11 2.5M10.2 10.4 5 2.5" /></svg></span>
      <span className="xl-tb"><svg {...s}><rect x="5.5" y="5.5" width="8" height="8.5" rx="1" /><path d="M10.5 5.5V3a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" /></svg></span>
      {sep("a")}
      <span className="xl-tb"><svg {...s}><path d="M5.5 10.5 2.5 7.5l3-3" /><path d="M2.5 7.5h7a4 4 0 0 1 0 8H7" /></svg></span>
      <span className="xl-tb"><svg {...s}><path d="m10.5 10.5 3-3-3-3" /><path d="M13.5 7.5h-7a4 4 0 0 0 0 8H9" /></svg></span>
      {sep("b")}
      <span className="xl-drop xl-font">{t("Bezpatkové")}<b /></span>
      <span className="xl-drop xl-size">10<b /></span>
      {sep("c")}
      <span className="xl-tb xl-txt" style={{ fontWeight: 700 }}>B</span>
      <span className="xl-tb xl-txt" style={{ fontStyle: "italic", fontFamily: "Georgia, serif" }}>I</span>
      <span className="xl-tb xl-txt" style={{ textDecoration: "underline" }}>U</span>
      <span className="xl-tb xl-txt xl-color">A<i style={{ background: "#c0392b" }} /></span>
      <span className="xl-tb xl-color"><svg {...s}><path d="M3 8.5 8 3.5l4.5 4.5-5 5H5z" /><path d="M13 10.5c.7 1 1 1.6 1 2a1 1 0 0 1-2 0c0-.4.3-1 1-2Z" fill="currentColor" stroke="none" /></svg><i style={{ background: "#f4d03f" }} /></span>
      <span className="xl-tb"><svg {...s}><rect x="2.5" y="2.5" width="11" height="11" /><path d="M2.5 8h11M8 2.5v11" strokeDasharray="1.2 1.4" /></svg></span>
      {sep("d")}
      <span className="xl-tb"><svg {...s}><path d="M2.5 3.5h11M2.5 6.5h7M2.5 9.5h11M2.5 12.5h7" /></svg></span>
      <span className="xl-tb"><svg {...s}><path d="M2.5 3.5h11M4.5 6.5h7M2.5 9.5h11M4.5 12.5h7" /></svg></span>
      <span className="xl-tb"><svg {...s}><path d="M2.5 3.5h11M6.5 6.5h7M2.5 9.5h11M6.5 12.5h7" /></svg></span>
      <span className="xl-tb"><svg {...s}><path d="M2.5 3.5h11M2.5 7.5h9a2 2 0 0 1 0 4H9" /><path d="m10.5 10-1.5 1.5 1.5 1.5M2.5 11.5h4" /></svg></span>
      <span className="xl-tb"><svg {...s}><rect x="1.5" y="3.5" width="13" height="9" /><path d="M4 8h8M5.5 6.5 4 8l1.5 1.5M10.5 6.5 12 8l-1.5 1.5" /></svg></span>
      {sep("e")}
      <span className="xl-tb xl-txt">%</span>
      <span className="xl-tb xl-txt xl-small">0,0</span>
      <span className="xl-tb xl-txt xl-small">,00</span>
      {sep("f")}
      <span className="xl-tb"><svg {...s}><path d="M4.5 2.5v11M2.5 11.5l2 2 2-2" /><path d="M9 3.5h4.5M9 7h3.5M9 10.5h2.5" /></svg></span>
      <span className="xl-tb"><svg {...s}><path d="M2.5 3h11l-4.2 5v4.5l-2.6 1.3V8z" /></svg></span>
      <span className="xl-tb xl-txt">Σ</span>
      <span className="xl-tb"><svg {...s}><path d="M2.5 13.5h11" /><rect x="3.5" y="8" width="2" height="5.5" /><rect x="7" y="4.5" width="2" height="9" /><rect x="10.5" y="6.5" width="2" height="7" /></svg></span>
      <span className="xl-tb"><svg {...s}><rect x="2.5" y="2.5" width="11" height="11" rx="1" /><path d="M2.5 6h11M6 6v7.5" /></svg></span>
    </div>
  );
}

/** The letters of the columns the stylesheet draws (--xl-tpl: A–F, G and H only in a wide window). */
const COLS = ["A", "B", "C", "D", "E", "F", "G", "H"];

function Columns() {
  return (
    <div className="xl-cols" aria-hidden="true">
      <span className="xl-corner" />
      {COLS.map((c, i) => <span key={c} className={`xl-col xl-col-${c}`} style={{ gridColumn: i + 2 }}>{c}</span>)}
    </div>
  );
}

/** Cell reference and text of the row under the pointer or with the focus; the page's heading when there is none. */
function FormulaBar() {
  const { route } = useBoard();
  const [cur, setCur] = useState<{ ref: string; text: string } | null>(null);
  const key = JSON.stringify(route);
  useEffect(() => {
    const main = document.getElementById("obsah");
    if (!main) return;
    // only what is drawn counts (a hidden element takes no row number in the stylesheet either)
    const lines = () => [...main.querySelectorAll(SHEET_LINES)].filter((x) => x.getClientRects().length > 0);
    // a tag ("spěchá") is its own word, though no space separates it from the title in the markup
    const words = (el: Element) => {
      const c = el.cloneNode(true) as Element;
      c.querySelectorAll(".tag").forEach((x) => x.append(" "));
      return c.textContent?.replace(/\s+/g, " ").trim() ?? "";
    };
    const textOf = (line: Element) => words(line.querySelector(".row-title, .msg-text, .ov-t, .next-title, .pcard-name, .tl-text") ?? line);
    const first = () => {
      const all = lines();
      const head = main.querySelector(".headline") ?? main.querySelector(".phead h1, h1");
      const line = head?.closest(SHEET_LINES) ?? all[0];
      const n = line ? all.indexOf(line) + 1 : 1;
      setCur({ ref: `B${Math.max(1, n)}`, text: head ? words(head) : "" });
    };
    const pick = (e: Event) => {
      const el = e.target as Element | null;
      const line = el?.closest?.(SHEET_LINES);
      if (!line || !main.contains(line) || line.matches(".xl-fill > i")) return;
      const sub = el?.closest(".row-sub, .ov-when, .next-when");
      const col = sub ? "C" : el?.closest(".row-actions") ? "D" : el?.closest(".check, .kind") ? "A" : "B";
      setCur({ ref: `${col}${lines().indexOf(line) + 1}`, text: (sub && words(sub)) || textOf(line) });
    };
    const mark = (e: Event) => {
      const line = (e.target as Element | null)?.closest?.(SHEET_LINES);
      if (!line || !main.contains(line)) return;
      main.querySelectorAll("[data-xl-sel]").forEach((x) => x.removeAttribute("data-xl-sel"));
      line.setAttribute("data-xl-sel", "");
    };
    const raf = requestAnimationFrame(first);
    main.addEventListener("pointerover", pick);
    main.addEventListener("focusin", pick);
    main.addEventListener("focusin", mark);
    main.addEventListener("pointerdown", mark);
    return () => {
      cancelAnimationFrame(raf);
      main.removeEventListener("pointerover", pick);
      main.removeEventListener("focusin", pick);
      main.removeEventListener("focusin", mark);
      main.removeEventListener("pointerdown", mark);
    };
  }, [key]);
  return (
    <div className="xl-fbar" aria-hidden="true">
      <span className="xl-namebox">{cur?.ref ?? "A1"}<b /></span>
      <span className="xl-fx"><i>f</i>x</span>
      <span className="xl-fx-sum">Σ</span>
      <span className="xl-fx-text">{cur?.text ?? ""}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Bottom
// ---------------------------------------------------------------------------------------------------------------

export function SheetBottom() {
  return useOn() ? <Bottom /> : null;
}

function useWaiting(p: ProjectData) {
  const { today } = useBoard();
  const list = nowList(p.items, today);
  return { n: list.length, hot: list.filter((i) => urgencyOf(i, today).stripe === "red").length };
}

function SheetTab({ p, current }: { p: ProjectData; current: boolean }) {
  const { now, unreadMsgs, permitsWaiting, asksWaiting } = useBoard();
  const { menu } = useLook();
  const asks = asksWaiting(p.project.id);
  const shown = projectTabs(p.project, p.items, now);
  const tab = setupOf(p.project, now) ? "ted" : menuTab(menu.name, shown);
  return (
    <span className={`xl-sheet-wrap${current ? " is-current" : ""}`}>
      <NavLink href={tabPath(p.project.slug, tab)} className="xl-sheet" current={current}>
        <span className="xl-sheet-name">{p.project.name}</span>
        <span className="sr-only"> — {t(TAB_LABEL[tab])}</span>
        {/* as in the left menu (17. 12. 2026): no count of what waits on Teď here, an amber dot while a question waits on him */}
        {asks > 0 && <span className="xl-ask"><span className="sr-only">{asksLabel(asks)}</span></span>}
      </NavLink>
      <UnreadMsgs n={unreadMsgs(p.project.id)} permits={permitsWaiting(p.project.id)} slug={p.project.slug} pid={p.project.id} />
    </span>
  );
}

function Bottom() {
  const { active, route, today, items } = useBoard();
  const ids = new Set(active.map((p) => p.project.id));
  const all = nowList(items.filter((i) => ids.has(i.projectId)), today);
  const hotAll = all.filter((i) => urgencyOf(i, today).stripe === "red").length;
  const list = useRef<HTMLDivElement>(null);
  const cur = route.view === "project" ? active.find((p) => p.project.slug === route.slug) : undefined;
  // the current sheet tab stays in view (many projects scroll the strip)
  useEffect(() => { list.current?.querySelector(".is-current")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [route]);
  const scroll = (d: number) => list.current?.scrollBy({ left: d * 160, behavior: "smooth" });
  return (
    <div className="xl-bottom">
      <nav className="xl-sheets" aria-label={t("Projekty")}>
        <span className="xl-arrows">
          <button type="button" className="xl-arrow" tabIndex={-1} aria-hidden="true" onClick={() => scroll(-1)}><svg width="10" height="10" viewBox="0 0 10 10"><path d="M6.5 2 3.5 5l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>
          <button type="button" className="xl-arrow" tabIndex={-1} aria-hidden="true" onClick={() => scroll(1)}><svg width="10" height="10" viewBox="0 0 10 10"><path d="m3.5 2 3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>
        </span>
        <NavLink href="/novy-projekt" className="xl-add" current={route.view === "new"} aria-label={t("Přidat projekt")} title={t("Přidat projekt")}>
          <IconPlus size={14} />
        </NavLink>
        <div className="xl-sheet-list" ref={list}>
          <span className={`xl-sheet-wrap${route.view === "overview" ? " is-current" : ""}`}>
            <NavLink href="/" className="xl-sheet" current={route.view === "overview"}>
              <span className="xl-sheet-name">{t("Přehled")}</span>
              {all.length > 0 && <span className={`xl-n${hotAll ? " hot" : ""}`}><span className="sr-only">{t("čeká {n}", { n: all.length })}</span><span aria-hidden="true">{all.length}</span></span>}
            </NavLink>
          </span>
          {active.map((p) => <SheetTab key={p.project.id} p={p} current={p === cur} />)}
        </div>
      </nav>
      <Status p={cur} n={cur ? undefined : all.length} hot={cur ? undefined : hotAll} />
    </div>
  );
}

/** The status bar: which sheet, the agent's state, the counts where a spreadsheet shows Sum / Count, the usage limits. */
function Status({ p, n, hot }: { p?: ProjectData; n?: number; hot?: number }) {
  const { now, active, route } = useBoard();
  const own = p ? <ProjectCounts p={p} /> : <Counts n={n ?? 0} hot={hot ?? 0} />;
  const idx = route.view === "overview" ? 1 : p ? active.indexOf(p) + 2 : 0;
  return (
    <div className="xl-status">
      {idx > 0
        ? <span className="xl-st xl-st-sheet">{t("List {i} z {n}", { i: idx, n: active.length + 1 })}</span>
        : <span className="xl-st xl-st-sheet">{t("Připraven")}</span>}
      {p ? <AgentState p={p} now={now} /> : <AgentsState />}
      <span className="xl-st-grow" />
      {own}
      <UsageMeter where="status" />
      <span className="xl-zoom" aria-hidden="true"><i className="xl-zoom-m">−</i><i className="xl-zoom-bar"><i /></i><i className="xl-zoom-m">+</i>100 %</span>
    </div>
  );
}

function ProjectCounts({ p }: { p: ProjectData }) {
  const w = useWaiting(p);
  return <Counts n={w.n} hot={w.hot} />;
}

function Counts({ n, hot }: { n: number; hot: number }) {
  return (
    <>
      <span className="xl-st">{t("Čeká: {n}", { n })}</span>
      <span className={`xl-st${hot ? " hot" : ""}`}>{t("Spěchá: {n}", { n: hot })}</span>
    </>
  );
}

function AgentState({ p, now }: { p: ProjectData; now: string }) {
  const s = sessionOf(p.project.heartbeatAt, now);
  const a = agentVars(agentOf(p.project));
  const text = !s ? t("Relace se zatím nepřihlásila") : s.live ? t("{Agent} je u toho", a) : t("{Agent} teď neběží · naposledy {when}", { ...a, when: ago(p.project.heartbeatAt as string, now) });
  return <span className={`xl-st xl-agent${s?.live ? " on" : ""}`}><i aria-hidden="true" />{text}</span>;
}

function AgentsState() {
  const { active, now } = useBoard();
  const live = active.filter((p) => sessionOf(p.project.heartbeatAt, now)?.live).length;
  return <span className={`xl-st xl-agent${live ? " on" : ""}`}><i aria-hidden="true" />{t("Běží {n} z {m}", { n: live, m: active.length })}</span>;
}
