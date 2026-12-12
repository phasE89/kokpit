"use client";
/**
 * Klubovna: Teď (and Přehled) as a desk of panels — each panel has its title in a strip, things on it are drawn as
 * objects: the nearest dated thing as a ticket, open decisions as a pile of cards (height = count), Claude's last
 * message as a newspaper clipping, the project's countries as collectible cards, the numbers as a scoreboard.
 * The hierarchy stays: "Čeká na tebe" is first and biggest; on a phone everything else folds into its strip, which
 * still says the key fact (date, count, +N today). Only rendered in Klubovna — Klasický keeps its Teď untouched.
 */
import { useEffect, useId, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useBoard } from "./state";
import { ProjectMark, useAgent } from "./common";
import { KindIcon, kindOf } from "./kinds";
import { AreaMark, Flag } from "../Flag";
import { IconChevron } from "../Icons";
import { messagesAction } from "@/app/actions";
import { tabPath } from "./ProjectView";
import { decisionOf, planLive, planOf, urgencyOf, type Item, type Project, type ProjectData } from "@/lib/model";
import { changeOver, changeTone, currentValue, findSeries, metricDefs, totalSeries, withCurrent, type MetricDef } from "@/lib/metrics";
import { dailyIncrements, weekCompare } from "@/lib/daily";
import { clipping, pileDepth, pileOf, upcoming } from "@/lib/desk";
import { ago, dayDiff, dowShort, dueInfo, pragueDay, pragueTime, whenText } from "@/lib/time";
import { czTypo, num, signed } from "@/lib/text";
import { getLang, t, tn } from "@/lib/i18n";

// ---------------------------------------------------------------------------------------------------------------
// Panel: title strip + body; on a phone a folded panel shows only its strip (with the key fact) until tapped.
// ---------------------------------------------------------------------------------------------------------------

const FOLD_KEY = "kokpit-klubovna-otevrene";
const foldListeners = new Set<() => void>();
let foldCache: string | null = null;
const readOpen = (): string => {
  if (foldCache === null) { try { foldCache = localStorage.getItem(FOLD_KEY) ?? "[]"; } catch { foldCache = "[]"; } }
  return foldCache;
};
const openIds = (raw: string): string[] => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; } };
function setOpenId(id: string, on: boolean) {
  const s = new Set(openIds(readOpen()));
  if (on) s.add(id); else s.delete(id);
  foldCache = JSON.stringify([...s]);
  try { localStorage.setItem(FOLD_KEY, foldCache); } catch { /* private mode: holds until reload */ }
  foldListeners.forEach((l) => l());
}
const subscribeFold = (cb: () => void) => { foldListeners.add(cb); return () => { foldListeners.delete(cb); }; };

const PHONE = "(max-width: 719px)";
const subscribePhone = (cb: () => void) => { const mq = window.matchMedia(PHONE); mq.addEventListener("change", cb); return () => mq.removeEventListener("change", cb); };

/**
 * `aside` stands beside the title always; `asideFolded` only in the folded strip of a phone — for what the open panel
 * says itself (the ticket's day, the clipping's dateline), so that nothing is written twice.
 */
export function Panel({ id, title, aside, asideFolded, className = "", fold, level = 2, children }: {
  id: string; title: string; aside?: ReactNode; asideFolded?: ReactNode; className?: string; fold?: boolean; level?: 1 | 2; children: ReactNode;
}) {
  // the server and the first paint know nothing of the screen: folded panels hide their body by CSS on a phone
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  const open = useSyncExternalStore(subscribeFold, () => openIds(readOpen()).includes(id), () => false);
  const uid = useId();
  const H = level === 1 ? "h1" : "h2";
  const toggle = () => setOpenId(id, !open);
  const beside = aside ?? (fold && phone && !open ? asideFolded : undefined);
  const head = <><span className="kp-title">{title}</span>{beside && <span className="kp-aside">{beside}</span>}</>;
  return (
    <section className={`kp ${className}${fold ? " kp-fold" : ""}`} data-open={!fold || open ? "" : undefined} aria-labelledby={`${uid}h`}>
      <H className="kp-head" id={`${uid}h`}>
        {fold && phone
          ? <button type="button" className="kp-toggle" aria-expanded={open} aria-controls={`${uid}b`} onClick={toggle}>{head}<IconChevron size={16} className="kp-chev" /></button>
          : head}
      </H>
      <div className="kp-body" id={`${uid}b`}>{children}</div>
    </section>
  );
}

/** "11 · 5 spěchá" in a panel strip. */
export function Counts({ n, hot }: { n: number; hot: number }) {
  if (!n) return null;
  return (
    <>
      <span className="kp-n tnum" aria-label={tn(n, "{n} věc|{n} věci|{n} věcí")}>{n}</span>
      {hot > 0 && <span className="kp-hot">{tn(hot, "{n} spěchá|{n} spěchají|{n} spěchá")}</span>}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Ticket: the nearest dated thing as an admission ticket (stub = the date), fixture lines for the next few.
// ---------------------------------------------------------------------------------------------------------------

const casOf = (it: Item) => (typeof it.body.cas === "string" && /^\d{1,2}:\d{2}/.test(it.body.cas) ? it.body.cas.slice(0, 5).replace(/^0/, "") : null);
const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "4. 12." / "4 Dec" (spaces non-breaking). */
const dm = (day: string) => getLang() === "en"
  ? `${Number(day.slice(8))} ${MONTH_EN[Number(day.slice(5, 7)) - 1]}`
  : `${Number(day.slice(8))}. ${Number(day.slice(5, 7))}.`;

function Where({ it, project }: { it: Item; project?: Project }) {
  const { byId } = useBoard();
  const area = it.area ? byId.get(it.projectId)?.project.areas.find((a) => a.code === it.area) : undefined;
  return (
    <span className="tk-where">
      {project && <ProjectMark project={project} size={16} />}
      {area && <AreaMark area={area.code} flag={area.flag} label={area.label} />}
    </span>
  );
}

export function TicketPanel({ items, showProject, id = "termin" }: { items: Item[]; showProject?: boolean; id?: string }) {
  const { today, byId, openDetail } = useBoard();
  const next = upcoming(items, today, 5);
  const first = next[0];
  if (!first) return null;
  const k = kindOf(first);
  const cas = casOf(first);
  const rel = dueInfo(first.due as string, today).text;
  const proj = showProject ? byId.get(first.projectId)?.project : undefined;
  return (
    <Panel id={id} title={t("Příští termín")} fold className="kp-ticket" asideFolded={<span className="tnum">{whenText(first.due as string, cas, today)}</span>}>
      <div className="tk-wrap">
      <button type="button" className="ticket" onClick={() => openDetail(first.id)}
              aria-label={`${k.label}: ${first.title}, ${whenText(first.due as string, cas, today)}`}>
        <span className="tk-main">
          <span className="tk-kind"><KindIcon kind={k.k} size={14} />{k.label}</span>
          <span className="tk-title">{czTypo(first.title)}</span>
          <Where it={first} project={proj} />
        </span>
        <span className="tk-stub" aria-hidden>
          <span className="tk-dow">{dowShort(first.due as string)}</span>
          <span className="tk-day tnum">{dm(first.due as string)}</span>
          {cas && <span className="tk-time tnum">{cas}</span>}
          <span className={`tk-rel${dayDiff(today, first.due as string) === 0 ? " today" : ""}`}>{rel}</span>
        </span>
      </button>
      </div>
      {next.length > 1 && (
        <ul className="fixtures">
          {next.slice(1).map((it) => {
            const kk = kindOf(it);
            const c = casOf(it);
            return (
              <li key={it.id}>
                <button type="button" className="fx" onClick={() => openDetail(it.id)}>
                  <span className="fx-when tnum">{dowShort(it.due as string)} {dm(it.due as string)}{c ? ` ${c}` : ""}</span>
                  <span className="fx-kind" aria-hidden title={kk.label}><KindIcon kind={kk.k} size={14} /></span>
                  <span className="fx-title"><span className="sr-only">{kk.label}: </span>{czTypo(it.title)}</span>
                  <Where it={it} project={showProject ? byId.get(it.projectId)?.project : undefined} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Pile: open decisions as a stack of cards — one card drawn per extra decision (capped), the top one readable.
// ---------------------------------------------------------------------------------------------------------------

export function PilePanel({ list, showProject }: { list: Item[]; showProject?: boolean }) {
  const { today, byId, openDetail } = useBoard();
  const pile = pileOf(list);
  if (!pile.length) return null;
  const top = pile[0];
  const depth = pileDepth(pile.length);
  const hot = pile.filter((i) => urgencyOf(i, today).stripe === "red").length;
  const u = urgencyOf(top, today);
  const k = kindOf(top);
  const d = decisionOf(top);
  const proj = showProject ? byId.get(top.projectId)?.project : undefined;
  const word = tn(pile.length, "rozhodnutí|rozhodnutí|rozhodnutí");
  return (
    <Panel id="hromadka" title={t("K rozhodnutí")} fold className="kp-pile" aside={<Counts n={pile.length} hot={hot} />}>
      {/* the header names the pile and counts it: the card carries no second "rozhodnutí" and no second number */}
      <div className="pile">
        <div className="pile-stack" style={{ "--depth": depth } as CSSProperties}>
          {Array.from({ length: depth }, (_, i) => <span key={i} className="pile-card back" aria-hidden style={{ "--i": depth - i } as CSSProperties} />)}
          <button type="button" className={`pile-card top${u.stripe === "red" ? " hot" : ""}`} onClick={() => openDetail(top.id)}
                  aria-label={t("{n} {word} čeká; nahoře {kind}: {title}", { n: pile.length, word, kind: k.label.toLowerCase(), title: top.title })}>
            {(u.tag || proj) && (
              <span className="pile-band">
                {u.tag && <span className={`tag ${u.stripe === "red" ? "red" : "amber"}`}>{t(u.tag)}</span>}
                {proj && <ProjectMark project={proj} size={16} />}
              </span>
            )}
            <span className="pile-title">{czTypo(top.title)}</span>
            {(d.dopad || d.lead) && <span className="pile-dopad">{czTypo(d.dopad ?? d.lead ?? "")}</span>}
          </button>
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Clipping: Claude's last message as a newspaper cutting (headline = first sentence). Loaded only here, on demand.
// ---------------------------------------------------------------------------------------------------------------

export function ClippingPanel({ p }: { p: ProjectData }) {
  const { now, today, go, unreadMsgs, loadedAt } = useBoard();
  const pid = p.project.id;
  const a = useAgent(pid);
  const unread = unreadMsgs(pid);
  const [msg, setMsg] = useState<Item | null | undefined>(undefined);
  useEffect(() => {
    let off = false;
    void messagesAction(pid).then((r) => {
      if (off) return;
      const mine = r.ok ? r.items.filter((m) => m.createdBy === "claude") : [];
      setMsg(mine.length ? mine[mine.length - 1] : null);
    }, () => { if (!off) setMsg(null); });
    return () => { off = true; };
  }, [pid, loadedAt]);
  if (msg === null) return null;
  const href = tabPath(p.project.slug, "zpravy");
  const text = msg ? (typeof msg.body.text === "string" ? msg.body.text : msg.title) : "";
  const c = clipping(text);
  return (
    <Panel id="claude" title={t("Od {agent2}", a)} fold className="kp-clip" aside={unread > 0 ? <span className="kp-new">{tn(unread, "{n} nová|{n} nové|{n} nových")}</span> : undefined}
           asideFolded={msg ? <span className="tnum">{pragueDay(msg.createdAt) === today ? `${t("dnes")} ${pragueTime(msg.createdAt)}` : ago(msg.createdAt, now)}</span> : undefined}>
      {msg === undefined ? (
        <div className="clip clip-skel" aria-busy="true" aria-label={t("Načítám zprávu")}><span /><span /><span /></div>
      ) : (
        <div className="clip-wrap">
        <a href={href} className="clip" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>
          <span className="clip-date tnum">{pragueDay(msg.createdAt) === today ? `${t("dnes")} ${pragueTime(msg.createdAt)}` : ago(msg.createdAt, now)}</span>
          <span className="clip-head">{czTypo(c.head)}</span>
          {c.rest && <span className="clip-rest">{czTypo(c.rest)}</span>}
          <span className="clip-more">{t("Zprávy ›")}</span>
        </a>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Countries: each area of the plan as a collectible card — big flag, state word, done/open bar, next milestone.
// ---------------------------------------------------------------------------------------------------------------

export function CountriesPanel({ p }: { p: ProjectData }) {
  const { today, openDetail } = useBoard();
  const areas = p.project.areas;
  if (!areas.length) return null;
  const plans = p.items.filter((i) => i.kind === "plan" && i.status !== "dropped");
  const cards = areas.map((a) => {
    const plan = planOf(plans.find((i) => i.area === a.code));
    const open = p.items.filter((i) => i.kind === "todo" && i.area === a.code && i.status !== "done" && i.status !== "dropped").length;
    return { a, plan, open, done: plan.hotovo.length, live: planLive(plan.stav) };
  });
  const live = cards.filter((c) => c.live).length;
  return (
    <Panel id="zeme" title={t("Země")} fold className="kp-countries"
           aside={<span className="kp-flags" aria-label={t("{n} z {total} naostro", { n: live, total: cards.length })}>{cards.map((c) => <span key={c.a.code} className={c.live ? "on" : ""}><AreaMark area={c.a.code} flag={c.a.flag} /></span>)}</span>}>
      <div className="cc-row">
        {cards.map(({ a, plan, open, done, live: on }) => {
          const total = done + open;
          const state = plan.stav ? plan.stav.split(/\s(?:od|\(|—|-)\s?/)[0] : null;
          return (
            <button key={a.code} type="button" className={`cc${on ? " live" : ""}`} onClick={() => openDetail(`plan-${a.code}`)}
                    aria-label={`${a.label}${state ? `: ${state}` : ""}${total ? `, ${t("hotovo {done} z {total}", { done, total })}` : ""}`}>
              <span className="cc-flag">{a.flag ? <Flag code={a.flag} height={30} /> : <span className="areacode">{a.code}</span>}</span>
              <span className="cc-name">{a.label}</span>
              {state && <span className="cc-state">{state}</span>}
              {total > 0 && (
                <span className="cc-bar" aria-hidden><span style={{ width: `${(done / total) * 100}%` }} /></span>
              )}
              {plan.milnikDatum && <span className={`cc-next tnum${dayDiff(today, plan.milnikDatum) < 0 ? " late" : ""}`}>→ {dm(plan.milnikDatum)}</span>}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Scoreboard: up to four numbers — today's increment big (running totals) or the current value with its 7-day change.
// ---------------------------------------------------------------------------------------------------------------

type Cell = { def: MetricDef; big: string; zero: boolean; total: string | null; trend: { text: string; tone: string; title: string } | null };

function cellOf(p: ProjectData, def: MetricDef, today: string): Cell | null {
  const cur = currentValue(p.metrics, def.key);
  if (cur === null) return null;
  const ser = withCurrent(totalSeries(p.series, def.key) ?? findSeries(p.series, def.key), cur, today);
  const unit = def.unit ? ` ${def.unit}` : "";
  if (def.cumulative) {
    const inc = dailyIncrements(ser, today, today)[0];
    const t0 = inc?.known ? inc.raw : null;
    const w = weekCompare(ser, today);
    const wd = w ? w.last - w.prev : null;
    return {
      def, big: t0 === null ? "—" : signed(t0), zero: !t0, total: `${num(cur)}${unit}`,
      trend: w && wd !== null && (w.last || w.prev) ? {
        text: `${wd > 0 ? "↑" : wd < 0 ? "↓" : "→"} ${w.pct !== null ? t("{n} %", { n: num(Math.abs(w.pct)) }) : num(Math.abs(wd))}`,
        tone: changeTone(wd, def.good), title: t("7 dní {last} · 7 předtím {prev}", { last: signed(w.last), prev: signed(w.prev) }),
      } : null,
    };
  }
  const d7 = changeOver(ser, cur, today, 7);
  return {
    def, big: `${num(cur)}${unit}`, zero: false, total: null,
    trend: d7 !== null && d7 !== 0 ? { text: t("{d} za 7 dní", { d: signed(d7) }), tone: changeTone(d7, def.good), title: t("změna za 7 dní {d}", { d: signed(d7) }) } : null,
  };
}

export function ScoreboardPanel({ p }: { p: ProjectData }) {
  const { today, go } = useBoard();
  const defs = metricDefs(p.metrics);
  const running = defs.filter((d) => d.cumulative);
  const cells = (running.length ? running : defs).map((d) => cellOf(p, d, today)).filter((c): c is Cell => !!c).slice(0, 4);
  if (!cells.length) return null;
  const href = tabPath(p.project.slug, "cisla");
  const first = cells[0];
  return (
    <Panel id="tabule" title={running.length ? t("Čísla dnes") : t("Čísla")} fold className="kp-board"
           aside={<span className="tnum">{first.def.label.length > 14 ? "" : `${first.def.label} `}{first.big}</span>}>
      <a href={href} className="board" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>
        {cells.map((c) => (
          <span key={c.def.key} className="sb-cell">
            <span className="sb-label">{c.def.label}</span>
            <span className={`sb-big tnum${c.zero ? " zero" : ""}`}>{c.big}</span>
            <span className="sb-foot">
              {c.total && <span className="sb-total tnum" title={t("Celkem")}>{c.total}</span>}
              {c.trend && <span className={`sb-trend tnum ${c.trend.tone}`} title={c.trend.title}>{c.trend.text}</span>}
            </span>
          </span>
        ))}
        <span className="sr-only">{t("Otevřít Čísla")}</span>
      </a>
    </Panel>
  );
}
