"use client";
/**
 * The social-network desk (src/lib/social.ts): Zprávy ze sítí, Skupiny, Komentáře, Poptávky and Růst. The first four
 * are one layout — a list on the left, the opened thing on the right; on a phone the list, and a tap opens the thing
 * with a way back (the owner 22. 12. 2026: "hlavně ať to není jeden dlouhý feed", "první sloupec seznam kontaktů a
 * když na ně kliknu, vpravo se otevře zpráva"). Kokpit's own colours, never white panels ("respektuj motiv Kokpitu,
 * ať mi to nevypálí zorničky"). Under the opened thing he can write to the session what to do with it.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useBoard } from "./state";
import { sendMessageAction } from "@/app/actions";
import { Empty } from "./common";
import { IconExternal, IconRight } from "../Icons";
import type { Project, ProjectData, Tab } from "@/lib/model";
import { GROUP_POST_LABEL, LEAD_STAV_LABEL, NET_LABEL, SOCIAL_TABS, THREAD_STAV_LABEL, bothNets, byNet, socialNews, type NetShow, comments, flag, groups, growthOf, leads, threads, type Comment, type Group, type Lead, type LeadStav, type SocialTab, type Thread, type ThreadStav } from "@/lib/social";
import { dayShort, pragueDay, stamp } from "@/lib/time";
import { czTypo, num } from "@/lib/text";
import { t, tk } from "@/lib/i18n";

/** "dnes 14:02", "včera 9:05", "po 21. 12." — a moment with a time, or a day alone. */
function useWhen() {
  const { now, today } = useBoard();
  return (at: string | null, short = false): string => {
    if (!at) return "";
    if (at.length <= 10) return dayShort(at, today);
    const iso = at.replace(" ", "T");
    if (!short) return stamp(iso, now);
    const day = pragueDay(iso);
    return day === today ? stamp(iso, now).replace(`${t("dnes")} `, "") : dayShort(day, today);
  };
}

// ---- when he last opened a card (this device): the number on its tab -------------------------------------------

const seenKey = (projectId: string, tab: SocialTab) => `kokpit-seen-${projectId}-${tab}`;
const SEEN_EVENT = "kokpit-seen";
function readSeen(projectId: string, tab: SocialTab): string | null {
  try { return window.localStorage.getItem(seenKey(projectId, tab)); } catch { return null; }
}
const subscribeSeen = (cb: () => void) => {
  window.addEventListener(SEEN_EVENT, cb); window.addEventListener("storage", cb);
  return () => { window.removeEventListener(SEEN_EVENT, cb); window.removeEventListener("storage", cb); };
};
/**
 * The numbers for the tabs (the bar on a computer, the bottom bar and "Víc" on a phone): what came to each card since
 * he last opened it on this device; the open card counts nothing. Before the page knows this device (the server
 * render) no numbers, rather than everything counted as new.
 */
export function useSocialNews(p: ProjectData, tab: Tab): Partial<Record<Tab, { n: number; hot: boolean }>> {
  const id = p.project.id;
  const seenAll = useSyncExternalStore(subscribeSeen, () => SOCIAL_TABS.map((tb) => readSeen(id, tb) ?? "").join("|"), () => null);
  if (seenAll === null) return {};
  const seen = seenAll.split("|");
  return Object.fromEntries(SOCIAL_TABS.flatMap((tb, i) => (tb === tab ? [] : [[tb, socialNews(p.items, tb, seen[i] || null)]])));
}
/** The card is open: what is there now is seen (and what comes while it stays open). */
function useSeen(projectId: string, tab: SocialTab, newest: string) {
  useEffect(() => {
    if (!newest) return;
    try {
      const k = seenKey(projectId, tab);
      if ((window.localStorage.getItem(k) ?? "") < newest) { window.localStorage.setItem(k, newest); window.dispatchEvent(new Event(SEEN_EVENT)); }
    } catch { /* private mode: the number stays */ }
  }, [projectId, tab, newest]);
}
const newestOf = (xs: { updatedAt: string }[]) => xs.reduce((a, x) => (x.updatedAt > a ? x.updatedAt : a), "");

// ---- which network: Vše · Facebook · Instagram (one choice for all the project's cards, kept on this device) ------

const NETS = ["vse", "facebook", "instagram"] as const;
const netKey = (projectId: string) => `kokpit-sit-${projectId}`;
const NET_EVENT = "kokpit-sit";
const subscribeNet = (cb: () => void) => {
  window.addEventListener(NET_EVENT, cb); window.addEventListener("storage", cb);
  return () => { window.removeEventListener(NET_EVENT, cb); window.removeEventListener("storage", cb); };
};
/** The chosen network; "vse" while the project has things of one network only (no switch to change it back). */
export function useNet(p: ProjectData): NetShow {
  const key = netKey(p.project.id);
  const v = useSyncExternalStore(subscribeNet, () => { try { return window.localStorage.getItem(key); } catch { return null; } }, () => null);
  return bothNets(p.items, p.metrics) && (v === "facebook" || v === "instagram") ? v : "vse";
}
/** The switch above a card; nothing while the project has one network only. */
export function NetSwitch({ p }: { p: ProjectData }) {
  const show = useNet(p);
  if (!bothNets(p.items, p.metrics)) return null;
  const pick = (v: NetShow) => { try { window.localStorage.setItem(netKey(p.project.id), v); } catch { /* private mode */ } window.dispatchEvent(new Event(NET_EVENT)); };
  return (
    <div className="seg sd-net" role="group" aria-label={t("Která síť")}>
      {NETS.map((v) => <button key={v} type="button" aria-pressed={show === v} onClick={() => pick(v)}>{v === "vse" ? t("Vše") : NET_LABEL[v]}</button>)}
    </div>
  );
}

// ---- the shared layout ------------------------------------------------------------------------------------------

type Filter<K extends string> = { key: K; label: string; n: number };

function Split<T extends { id: string }, K extends string>({ p, label, rows, filters, filter, onFilter, row, detail, empty }: {
  /** Given by a card whose things belong to a network: the switch Vše · Facebook · Instagram stands above it. */
  p?: ProjectData; label: string; rows: T[]; filters?: Filter<K>[]; filter?: K; onFilter?: (k: K) => void;
  row: (x: T) => ReactNode; detail: (x: T) => ReactNode; empty: string;
}) {
  // the first row is open on a computer; on a phone nothing is until he taps (`picked`)
  const [sel, setSel] = useState<string | null>(null);
  const [picked, setPicked] = useState(false);
  const open = rows.find((x) => x.id === sel) ?? rows[0] ?? null;
  // a computer: the panel ends at the window's bottom whatever stands above it (a look's header, tabs on two rows)
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const nets = !!p && bothNets(p.items, p.metrics);
  useLayoutEffect(() => {
    const measure = () => { const el = box.current; if (el) setTop(Math.round(el.getBoundingClientRect().top + window.scrollY)); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [nets]);
  return (
    <>
    {p && <NetSwitch p={p} />}
    <div ref={box} className={`sd${picked && open ? " sd-open" : ""}`} style={top === null ? undefined : { "--sd-top": `${top}px` } as CSSProperties}>
      <div className="sd-list" role="group" aria-label={label}>
        {filters && filters.length > 0 && (
          <div className="seg sd-filter" role="group" aria-label={t("Které")}>
            {filters.map((f) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => onFilter?.(f.key)}>{f.label} <span className="count tnum">{f.n}</span></button>
            ))}
          </div>
        )}
        {rows.length === 0 ? <p className="sd-none">{empty}</p> : (
          <ul className="sd-rows">
            {rows.map((x) => (
              <li key={x.id}>
                <button type="button" className="sd-row" aria-current={open?.id === x.id ? "true" : undefined} onClick={() => { setSel(x.id); setPicked(true); }}>{row(x)}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="sd-detail">
        {open ? (
          <>
            <button type="button" className="sd-back" onClick={() => setPicked(false)}><span className="sd-back-i" aria-hidden><IconRight size={16} /></span>{label}</button>
            {detail(open)}
          </>
        ) : <p className="sd-none">{empty}</p>}
      </div>
    </div>
    </>
  );
}

const Dot = ({ tone, label }: { tone: "red" | "amber" | "green" | "blue" | "off"; label: string }) => <span className={`sd-dot sd-${tone}`} role="img" aria-label={label} title={label} />;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="sd-out" href={href} target="_blank" rel="noopener noreferrer">{children}<IconExternal size={13} /></a>;
const Avatar = ({ text, square = false }: { text: string; square?: boolean }) => <span className={`sd-av${square ? " sd-sq" : ""}`} aria-hidden>{[...text.trim()][0]?.toUpperCase() ?? "?"}</span>;

/** A line to the session about the opened thing: an ordinary message tied to it (`souvisi` = its key). */
function Say({ project, itemKey }: { project: Project; itemKey: string | null }) {
  const placeholder = t("Napiš relaci…");
  const { go, settleWaiting } = useBoard();
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const href = `/p/${project.slug}/zpravy`;
  const send = async () => {
    const v = text.trim();
    if (!v || state === "sending") return;
    setState("sending"); setErr(null);
    const r = await sendMessageAction(project.id, v, [], itemKey ?? undefined);
    if (!r.ok) { setState("idle"); setErr(r.error); return; }
    settleWaiting(project.id);
    setText(""); setState("sent");
  };
  return (
    <div className="sd-say">
      <textarea rows={1} value={text} maxLength={4000} disabled={state === "sending"} placeholder={placeholder} aria-label={placeholder}
                onChange={(e) => { setText(e.target.value); if (state === "sent") setState("idle"); e.target.style.height = "auto"; e.target.style.height = `${e.target.scrollHeight}px`; }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void send(); } }} />
      <button type="button" className="btn btn-primary sd-send" onClick={() => void send()} disabled={!text.trim() || state === "sending"}>{t("Poslat relaci")}</button>
      {state === "sent" && <p className="sd-sent" role="status">{t("Odesláno relaci.")} <a href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>{t("Pokračovat ve Zprávách")}</a></p>}
      {err && <p className="sd-err" role="alert">{err}</p>}
    </div>
  );
}

// ---- Zprávy ze sítí ------------------------------------------------------------------------------------------------

const THREAD_TONE: Record<ThreadStav, "red" | "green" | "off"> = { ceka: "red", odpovezeno: "green", uzavreno: "off" };
type ThreadShow = "ceka" | "odpovezeno" | "vse";

export function FbZpravy({ p }: { p: ProjectData }) {
  const when = useWhen();
  const every = threads(p.items);
  useSeen(p.project.id, "fb", newestOf(every));
  const all = threads(byNet(p.items, useNet(p)));
  const waiting = all.filter((x) => x.stav === "ceka");
  const [show, setShow] = useState<ThreadShow>("vse");
  if (!every.length) return <Empty title={t("Žádné zprávy.")} />;
  const rows = show === "vse" ? all : show === "ceka" ? waiting : all.filter((x) => x.stav !== "ceka");
  return (
    <Split p={p} label={t("Konverzace")} rows={rows} empty={t("Nic tu není.")} filter={show} onFilter={setShow}
           filters={[{ key: "vse", label: t("Vše"), n: all.length }, { key: "ceka", label: t("Čeká"), n: waiting.length }, { key: "odpovezeno", label: t("Odpovězeno"), n: all.length - waiting.length }]}
           row={(x: Thread) => (
             <>
               <Avatar text={x.who} />
               <span className="sd-mid">
                 <span className="sd-t1">{x.who}</span>
                 <span className={`sd-t2${x.stav === "ceka" ? " sd-new" : ""}`}>{x.last ? `${x.last.ours ? `${t("My")}: ` : ""}${x.last.text}` : ""}</span>
               </span>
               <span className="sd-r"><span className="tnum">{when(x.at, true)}</span><Dot tone={THREAD_TONE[x.stav]} label={t(THREAD_STAV_LABEL[x.stav])} /></span>
             </>
           )}
           detail={(x: Thread) => (
             <>
               <header className="sd-head">
                 <Avatar text={x.who} />
                 <span className="sd-mid"><span className="sd-h1">{x.who}</span><span className="sd-t2">{[x.net, x.note].filter(Boolean).join(" · ")}</span></span>
                 <span className={`sd-pill sd-${THREAD_TONE[x.stav]}`}>{t(THREAD_STAV_LABEL[x.stav])}</span>
                 {x.link && <Out href={x.link}>{t("Otevřít")}</Out>}
               </header>
               <div className="sd-chat">
                 {x.msgs.map((m, i) => (
                   <div key={i} className={`sd-msg${m.ours ? " sd-ours" : ""}`}>
                     <p className="sd-bubble">{czTypo(m.text)}</p>
                     {m.at && <span className="sd-time tnum">{m.ours ? `${t("My")} · ` : ""}{when(m.at)}</span>}
                   </div>
                 ))}
               </div>
               <Say project={p.project} itemKey={x.key} />
             </>
           )} />
  );
}

// ---- Skupiny ----------------------------------------------------------------------------------------------------

const POST_TONE = { plan: "blue", vyslo: "green", smazano: "off" } as const;

export function Skupiny({ p }: { p: ProjectData }) {
  const when = useWhen();
  const all = groups(p.items);
  useSeen(p.project.id, "skupiny", newestOf(all));
  const lands = [...new Set(all.map((g) => g.country).filter((c): c is string => !!c))];
  const [show, setShow] = useState<string>("vse");
  if (!all.length) return <Empty title={t("Žádné skupiny.")} />;
  const rows = show === "vse" ? all : all.filter((g) => g.country === show);
  const meta = (g: Group) => [flag(g.country), g.members !== null ? t("{n} členů", { n: num(g.members) }) : null, t("{n}× psáno", { n: g.posts.length })].filter(Boolean).join(" · ");
  return (
    <Split label={t("Skupiny")} rows={rows} empty={t("Nic tu není.")} filter={show} onFilter={setShow}
           filters={lands.length > 1 ? [{ key: "vse", label: t("Vše"), n: all.length }, ...lands.map((c) => ({ key: c, label: flag(c) ?? c, n: all.filter((g) => g.country === c).length }))] : undefined}
           row={(g: Group) => (
             <>
               <Avatar text={g.name} square />
               <span className="sd-mid"><span className="sd-t1">{g.name}</span><span className="sd-t2">{meta(g)}</span></span>
               <span className="sd-r tnum"><span>👍 {num(g.likes)}</span><span>💬 {num(g.comments)}</span></span>
             </>
           )}
           detail={(g: Group) => (
             <>
               <header className="sd-head">
                 <Avatar text={g.name} square />
                 <span className="sd-mid"><span className="sd-h1">{g.name}</span><span className="sd-t2">{[meta(g), g.note].filter(Boolean).join(" · ")}</span></span>
                 {g.link && <Out href={g.link}>{t("Otevřít skupinu")}</Out>}
               </header>
               <ul className="sd-posts">
                 {g.posts.map((x, i) => (
                   <li key={i} className={`sd-post${x.stav === "smazano" ? " sd-gone" : ""}`}>
                     <Dot tone={POST_TONE[x.stav]} label={t(GROUP_POST_LABEL[x.stav])} />
                     <span className="sd-mid">
                       <span className="sd-text">{czTypo(x.text)}</span>
                       <span className="sd-meta">{[when(x.at), t(GROUP_POST_LABEL[x.stav]), x.note].filter(Boolean).join(" · ")}{x.link && <> · <Out href={x.link}>{t("otevřít")}</Out></>}</span>
                     </span>
                     <span className="sd-nums tnum">{x.likes !== null || x.comments !== null ? <>👍 {num(x.likes ?? 0)} · 💬 {num(x.comments ?? 0)}</> : "–"}</span>
                   </li>
                 ))}
                 {g.posts.length === 0 && <li className="sd-none">{t("Zatím jsme sem nic nenapsali.")}</li>}
               </ul>
               <Say project={p.project} itemKey={g.key} />
             </>
           )} />
  );
}

// ---- Komentáře --------------------------------------------------------------------------------------------------

export function Komentare({ p }: { p: ProjectData }) {
  const when = useWhen();
  const every = comments(p.items);
  useSeen(p.project.id, "komentare", newestOf(every));
  const all = comments(byNet(p.items, useNet(p)));
  if (!every.length) return <Empty title={t("Žádné komentáře.")} />;
  const echo = (c: Comment) => [c.likes !== null ? `👍 ${num(c.likes)}` : null, c.replies ? `💬 ${num(c.replies)}` : c.reply ? "💬 1" : null].filter(Boolean).join(" · ");
  return (
    <Split p={p} label={t("Komentáře")} rows={all} empty={t("Nic tu není.")}
           row={(c: Comment) => (
             <>
               <Avatar text={c.whom} />
               <span className="sd-mid"><span className="sd-t1">{c.whom}</span><span className="sd-t2">{c.text}</span></span>
               <span className="sd-r tnum"><span>{when(c.at, true)}</span><span>{echo(c) || "–"}</span></span>
             </>
           )}
           detail={(c: Comment) => (
             <>
               <header className="sd-head">
                 <Avatar text={c.whom} />
                 <span className="sd-mid"><span className="sd-h1">{c.whom}</span><span className="sd-t2">{[t("u jejich příspěvku"), when(c.at), c.note].filter(Boolean).join(" · ")}</span></span>
                 {c.link && <Out href={c.link}>{t("Otevřít příspěvek")}</Out>}
               </header>
               <div className="sd-chat">
                 <div className="sd-msg sd-ours"><p className="sd-bubble">{czTypo(c.text)}</p><span className="sd-time tnum">{[p.project.name, echo(c)].filter(Boolean).join(" · ")}</span></div>
                 {c.reply && <div className="sd-msg"><p className="sd-bubble">{czTypo(c.reply)}</p><span className="sd-time">{t("odpověď")}</span></div>}
                 {!c.reply && !c.replies && <p className="sd-quiet">{t("Zatím bez odpovědi.")}</p>}
               </div>
               <Say project={p.project} itemKey={c.key} />
             </>
           )} />
  );
}

// ---- Poptávky ---------------------------------------------------------------------------------------------------

const LEAD_TONE: Record<LeadStav, "red" | "amber" | "green"> = { nove: "red", predano: "amber", vyrizeno: "green" };
const LEAD_SHOW: Record<LeadStav, string> = { nove: tk("Nové"), predano: tk("Předáno"), vyrizeno: tk("Vyřízeno") };

export function Poptavky({ p }: { p: ProjectData }) {
  const when = useWhen();
  const all = leads(p.items);
  useSeen(p.project.id, "poptavky", newestOf(all));
  const [show, setShow] = useState<LeadStav | "vse">("vse");
  if (!all.length) return <Empty title={t("Žádné poptávky.")} />;
  const rows = show === "vse" ? all : all.filter((x) => x.stav === show);
  const ours = (x: Lead) => x.ours === null ? null : <span className={`sd-pill ${x.ours ? "sd-green" : "sd-off"}`}>{x.ours ? t("už u nás") : t("u nás není")}</span>;
  return (
    <Split label={t("Poptávky")} rows={rows} empty={t("Nic tu není.")} filter={show} onFilter={setShow}
           filters={[{ key: "vse" as const, label: t("Vše"), n: all.length }, ...(["nove", "predano", "vyrizeno"] as const).map((k) => ({ key: k, label: t(LEAD_SHOW[k]), n: all.filter((x) => x.stav === k).length }))]}
           row={(x: Lead) => (
             <>
               <Dot tone={LEAD_TONE[x.stav]} label={t(LEAD_STAV_LABEL[x.stav])} />
               <span className="sd-mid"><span className="sd-t1">{x.what}</span><span className="sd-t2">{[x.group, when(x.at, true)].filter(Boolean).join(" · ")}</span></span>
               <span className="sd-r">{ours(x)}</span>
             </>
           )}
           detail={(x: Lead) => (
             <>
               <header className="sd-head">
                 <span className="sd-mid"><span className="sd-h1">{x.what}</span><span className="sd-t2">{[x.group, when(x.at)].filter(Boolean).join(" · ")}</span></span>
                 <span className={`sd-pill sd-${LEAD_TONE[x.stav]}`}>{t(LEAD_STAV_LABEL[x.stav])}</span>
                 {ours(x)}
                 {x.link && <Out href={x.link}>{t("Otevřít")}</Out>}
               </header>
               <div className="sd-chat">
                 {x.text ? <div className="sd-msg"><p className="sd-bubble">{czTypo(x.text)}</p></div> : <p className="sd-quiet">{t("Text poptávky relace neposlala.")}</p>}
                 {x.note && <p className="sd-quiet">{czTypo(x.note)}</p>}
               </div>
               <Say project={p.project} itemKey={x.key} />
             </>
           )} />
  );
}

// ---- Růst -------------------------------------------------------------------------------------------------------

export function Rust({ p }: { p: ProjectData }) {
  const { today } = useBoard();
  const net = useNet(p);
  const g = growthOf(p.items, p.metrics, p.series, net);
  if (!g.followers.length && !g.posts.length && net === "vse") return <Empty title={t("Zatím žádná čísla.")} />;
  const W = 640, H = 150;
  const chart = (values: number[]) => {
    if (values.length < 2) return null;
    const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
    const line = values.map((v, i) => `${i ? "L" : "M"}${Math.round((i / (values.length - 1)) * W * 10) / 10} ${Math.round((H - 14 - ((v - lo) / span) * (H - 28)) * 10) / 10}`).join(" ");
    return { line, area: `${line} L${W} ${H} L0 ${H}Z` };
  };
  return (
    <div className="sd-growth">
      <NetSwitch p={p} />
      {g.followers.length === 0 && g.posts.length === 0 && <p className="sd-none">{t("Nic tu není.")}</p>}
      {g.followers.map((f) => {
        const c = chart(f.values);
        const name = g.followers.length > 1 || net !== "vse" ? `${f.label} · ${NET_LABEL[f.net]}` : f.label;
        return (
          <section key={f.net} className="sd-panel" aria-label={name}>
            <p className="sd-kicker">{name}</p>
            <p className="sd-big tnum">{num(f.value)}{f.week !== null && f.week !== 0 && <span className={`sd-delta${f.week < 0 ? " sd-down" : ""}`}>{f.week > 0 ? "▲" : "▼"} {num(Math.abs(f.week))} {t("za týden")}</span>}</p>
            {c && (
              <>
                <svg className="sd-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t("{label} po dnech", { label: name })}>
                  <path d={c.area} className="sd-area" /><path d={c.line} className="sd-line" vectorEffect="non-scaling-stroke" />
                </svg>
                <p className="sd-axis tnum"><span>{dayShort(f.days[0], today)}</span><span>{dayShort(f.days[f.days.length - 1], today)}</span></p>
              </>
            )}
          </section>
        );
      })}
      {g.posts.length > 0 && (
        <section className="sd-panel" aria-label={t("Výkon příspěvků")}>
          <p className="sd-kicker">{t("Výkon příspěvků")}</p>
          <table className="sd-table">
            <thead><tr><th>{t("Příspěvek")}</th><th>{t("Dosah")}</th><th aria-label={t("Reakce")}>👍</th><th aria-label={t("Komentáře")}>💬</th><th aria-label={t("Sdílení")}>↗</th></tr></thead>
            <tbody>
              {g.posts.map((x) => (
                <tr key={x.id}>
                  <td><span className="sd-ptitle">{x.title}</span><span className="sd-bar" aria-hidden><i style={{ width: `${x.share}%` }} /></span></td>
                  {[x.reach, x.likes, x.comments, x.shares].map((v, i) => <td key={i} className="tnum">{v === null ? "–" : num(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
