"use client";
/**
 * Návrhy — the project's backlog of ideas. One stacked bar of states (the only summary), group chips, cards sorted by
 * score (image, title, one sentence, score ring, effort tag, state icon), and on wider screens a value × effort matrix.
 * Ideas load with the tab; the detail panel shows images, the three answers, numbers, the metric and the sections.
 */
import { draftKey } from "@/lib/draft";
import { useDraft } from "./useDraft";
import { SettingsTag, ProjectMsgSettings, useMsgSettings } from "./MsgSettings";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { Browse, openBrowse } from "./Browse";
import { useBoard } from "./state";
import { sendMessageAction } from "@/app/actions";
import { Empty, useAgent } from "./common";
import { IconChevron, IconClose, IconDone, IconIdea, IconPlay, IconPulse, IconRight } from "../Icons";
import {
  ALL_GROUPS, IDEA_STATES, IDEA_STATE_SLUG, awaitsReview, effortColumn, ideaOf, ideaOptions, ideaState, ideaStateFromSlug,
  ideaStateLabel, reviewGroup, sortIdeas,
  type IdeaImage, type IdeaState, type Item, type ProjectData,
} from "@/lib/model";
import { czTypo } from "@/lib/text";
import { t, tk } from "@/lib/i18n";

const STATE_ICON: Record<IdeaState, ReactNode> = {
  done: <IconDone size={14} />,
  working: <IconPulse size={14} />,
  chosen: <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17 19 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  open: null,
  later: <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 8v4.5l3 1.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>,
  no: <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>,
  dropped: null,
};
const STATE_LABEL: Record<IdeaState, string> = { done: tk("Hotovo"), working: tk("Dělá se"), chosen: tk("Zadáno"), open: tk("Návrh"), later: tk("Později"), no: tk("Nedělat"), dropped: tk("Staženo") };

/** Score 1–10 as a ring: the arc is the score, the number in the middle. */
export function ScoreRing({ score, size = 40 }: { score: number | null; size?: number }) {
  if (!score) return null;
  const r = size / 2 - 3.5;
  const c = 2 * Math.PI * r;
  const hot = score >= 9;
  return (
    <span className="score" title={t("Priorita {score} z 10", { score })} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={3.5} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={hot ? "var(--accent)" : "var(--series-1)"} strokeWidth={3.5}
                strokeDasharray={`${(score / 10) * c} ${c}`} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <b>{score}</b>
      <span className="sr-only">{t("priorita {score} z 10", { score })}</span>
    </span>
  );
}

export function StateBadge({ s }: { s: IdeaState }) {
  if (s === "open" || s === "dropped") return null;
  return <span className={`istate s-${s}`} title={t(STATE_LABEL[s])}>{STATE_ICON[s]}<span className="sr-only">{t(STATE_LABEL[s])}</span></span>;
}

export function Ideas({ p }: { p: ProjectData }) {
  const { ideas, loadIdeas } = useBoard();
  const pid = p.project.id;
  useEffect(() => { loadIdeas(pid); }, [pid, loadIdeas]);
  const got = ideas[pid];
  const params = useSearchParams();
  const browseKey = params.get("projit");
  const browseGroup = params.get("skupina");
  // Filters live in the address (?skupina=…&stav=…) so links work; a detail or "Projít" address without them keeps
  // the last ones (the grid under the panel must not jump). Group undefined = the default (frozen on first data).
  const [sel, setSel] = useState<{ grp: string | undefined; show: IdeaState | null }>(() => ({
    grp: params.get("skupina") ?? undefined, show: ideaStateFromSlug(params.get("stav")),
  }));
  const [def, setDef] = useState<string | null | undefined>(undefined);
  const [view, setView] = useState<"karty" | "matice">("karty");
  // adopt the address only when it changes (Back/Forward, a link): our own replaceState arrives later with the same values
  const qs = params.toString();
  const [seenQs, setSeenQs] = useState(qs);
  if (qs !== seenQs) {
    setSeenQs(qs);
    if (!params.has("projit") && !params.has("d") && (params.has("skupina") || params.has("stav")))
      setSel({ grp: params.get("skupina") ?? undefined, show: ideaStateFromSlug(params.get("stav")) });
  }
  if (got === undefined) return <div className="idea-grid" aria-busy="true" aria-label={t("Načítám návrhy")}>{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 220 }} />)}</div>;
  if (got === "error") return <p className="err" role="alert">{t("Návrhy se nepodařilo načíst.")}</p>;
  if (!got.length) return <><Empty title={t("Žádné návrhy.")} /><div className="idea-tools" style={{ justifyContent: "center" }}><AskIdeas pid={pid} /></div></>;
  const all = sortIdeas(got);
  const groups = [...new Set(all.map((i) => i.grp).filter((g): g is string => !!g))];
  const review = reviewGroup(all);
  if (def === undefined) setDef(review);
  const fallback = def === undefined ? review : def;
  const grp = sel.grp === ALL_GROUPS ? null : sel.grp !== undefined && groups.includes(sel.grp) ? sel.grp : sel.grp === undefined && fallback && groups.includes(fallback) ? fallback : null;
  const show = sel.show;
  const setFilter = (g: string | null, s: IdeaState | null) => {
    setSel({ grp: g ?? ALL_GROUPS, show: s });
    const q = new URLSearchParams();
    q.set("skupina", g ?? ALL_GROUPS);
    if (s) q.set("stav", IDEA_STATE_SLUG[s]);
    // our own history state only (as in Browse): Next's state would hide the change from its router
    const kd = Number((window.history.state as { kd?: number } | null)?.kd ?? 0);
    window.history.replaceState({ kd }, "", `${window.location.pathname}?${q}`);
  };
  const inGroup = grp ? all.filter((i) => i.grp === grp) : all;
  const counts = Object.fromEntries(IDEA_STATES.map((s) => [s.key, inGroup.filter((i) => ideaState(i) === s.key).length])) as Record<IdeaState, number>;
  const active = inGroup.filter((i) => !["done", "no"].includes(ideaState(i)));
  const shown = show ? inGroup.filter((i) => ideaState(i) === show) : active;
  const rest = show ? [] : inGroup.filter((i) => ["done", "no"].includes(ideaState(i)));
  // "Projít" goes through what the grid shows, in its order (the matrix view: the active ones)
  // (?skupina=<grp>: one group only, in the order of `sort` as the server sends it, answered-to-do and done ones left out)
  const browseList = browseGroup && browseGroup !== ALL_GROUPS
    ? got.filter((i) => i.grp === browseGroup && !["done", "no", "dropped"].includes(ideaState(i)))
    : view === "matice" ? active : shown;
  const waits = inGroup.some(awaitsReview);
  const groupCount = (g: string | null) => (g ? all.filter((i) => i.grp === g).length : all.length);
  return (
    <div>
      {browseKey && <Browse all={all} list={browseList} startKey={browseKey} group={browseGroup === ALL_GROUPS ? null : browseGroup} />}
      <StateBar counts={counts} show={show} onShow={(s) => setFilter(grp, show === s ? null : s)} />
      <div className="idea-tools">
        {groups.length > 1 && (
          <label className="grp-pick">
            <span className="grp-pick-k">{t("Skupina")}</span>
            <select value={grp ?? ALL_GROUPS} onChange={(e) => setFilter(e.target.value === ALL_GROUPS ? null : e.target.value, null)}>
              <option value={ALL_GROUPS}>{t("Vše")} · {groupCount(null)}</option>
              {groups.map((g) => <option key={g} value={g}>{g} · {groupCount(g)}</option>)}
            </select>
            <IconChevron size={14} />
          </label>
        )}
        {browseList.length > 0 && (
          <button type="button" className={`btn ${waits ? "btn-p" : "btn-o"} btn-sm browse-btn`} onClick={() => openBrowse(browseList[0], grp)}>
            <IconPlay size={14} />{t("Projít")}
          </button>
        )}
        <AskIdeas pid={pid} />
        <div className="seg view-seg" role="group" aria-label={t("Pohled")}>
          <button type="button" aria-pressed={view === "karty"} onClick={() => setView("karty")}>{t("Karty")}</button>
          <button type="button" aria-pressed={view === "matice"} onClick={() => setView("matice")}>{t("Přínos × pracnost")}</button>
        </div>
      </div>
      {view === "matice" ? <Matrix items={active} /> : (
        <>
          {shown.length ? <div className="idea-grid">{shown.map((it) => <IdeaCard key={it.id} it={it} />)}</div> : <Empty title={t("Nic.")} />}
          {rest.length > 0 && (
            <details className="fold" style={{ marginTop: 16 }}>
              <summary>{t("Hotovo a nedělat ({n})", { n: rest.length })} <IconChevron size={14} /></summary>
              <div className="idea-grid" style={{ marginTop: 8 }}>{rest.map((it) => <IdeaCard key={it.id} it={it} />)}</div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

/**
 * "Nové návrhy": asks the project's Claude for new ideas (owner 8. 12. 2026) — how many, with previews or not, an
 * optional direction; it goes as an ordinary message, the ideas then arrive in this tab.
 */
function AskIdeas({ pid }: { pid: string }) {
  const { settleWaiting } = useBoard();
  const a = useAgent(pid);
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(5);
  const [pics, setPics] = useState(true);
  /** each idea goes to an agent that does not know the author's reasoning: it tests it and suggests improvements */
  const [review, setReview] = useState(true);
  const [focus, setFocus] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onDown); };
  }, [open]);
  const send = async () => {
    setState("sending"); setErr(null);
    const dir = focus.trim();
    const text = [
      pics ? t("Vymysli nové návrhy pro tenhle projekt (počet: {n}) a dej je do Návrhů, každý s náhledem (snímek nebo nákres).", { n })
           : t("Vymysli nové návrhy pro tenhle projekt (počet: {n}) a dej je do Návrhů.", { n }),
      review ? t("Každý návrh nech před odesláním prověřit nezávislým agentem, který nezná tvoje úvahy: ať ho zkusí rozbít a navrhne zlepšení. Co obstojí, zapracuj a jeho posudek připiš k návrhu.") : "",
      dir ? t("Zaměř se na: {dir}", { dir }) : "",
    ].filter(Boolean).join(" ");
    const r = await sendMessageAction(pid, text);
    if (!r.ok) { setState("idle"); setErr(r.error); return; }
    settleWaiting(pid);
    setState("sent"); setFocus("");
  };
  return (
    <span className="ask-ideas" ref={wrap}>
      <button type="button" className="btn btn-o btn-sm" aria-expanded={open} aria-controls={id} onClick={() => { setOpen((o) => !o); setState("idle"); setErr(null); }}>
        <IconIdea size={14} />{t("Nové návrhy")}
      </button>
      {open && (
        <div id={id} className="ask-ideas-pop" role="dialog" aria-label={t("Nové návrhy od {agent2}", a)}>
          {state === "sent" ? (
            <>
              <p role="status"><strong>{t("Zadáno {agent3}.", a)}</strong> {t("Návrhy se objeví tady, až je připraví.")}</p>
              <div className="row-actions"><button type="button" className="btn btn-o btn-sm" onClick={() => setOpen(false)}>{t("Zavřít")}</button></div>
            </>
          ) : (
            <>
              <p className="ask-ideas-k">{t("Kolik")}</p>
              <div className="seg" role="group" aria-label={t("Kolik návrhů")}>
                {[3, 5, 10].map((k) => <button key={k} type="button" aria-pressed={n === k} onClick={() => setN(k)}>{k}</button>)}
              </div>
              <label className="ask-ideas-check"><input type="checkbox" checked={pics} onChange={(e) => setPics(e.target.checked)} /> {t("S náhledy (snímek nebo nákres)")}</label>
              <label className="ask-ideas-check"><input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} /> {t("Nechat prověřit nezávislými agenty")}</label>
              <label className="ask-ideas-k" htmlFor={`${id}-f`}>{t("Na co se zaměřit (nepovinné)")}</label>
              <input id={`${id}-f`} className="field" maxLength={300} value={focus} onChange={(e) => setFocus(e.target.value)}
                     onKeyDown={(e) => { if (e.key === "Enter" && state === "idle") void send(); }} />
              {err && <p className="err" role="alert">{err}</p>}
              <div className="row-actions">
                <button type="button" className="btn btn-p btn-sm" disabled={state === "sending"} onClick={() => void send()}>{state === "sending" ? t("Posílám…") : t("Zadat {agent3}", a)}</button>
              </div>
            </>
          )}
        </div>
      )}
    </span>
  );
}

/** The one summary and the state filter in one: the backlog as a stacked bar whose segments are buttons (tap = only
 *  that state, again = all). Each segment carries its icon and count, the name too where it fits; the name is always
 *  in the tooltip and the accessible label. States with nothing are not drawn. */
function StateBar({ counts, show, onShow }: { counts: Record<IdeaState, number>; show: IdeaState | null; onShow: (s: IdeaState) => void }) {
  const total = IDEA_STATES.reduce((t, s) => t + counts[s.key], 0);
  if (!total) return null;
  return (
    <div className={`isb-bar${show ? " picked" : ""}`} role="group" aria-label={t("Stav")}>
      {IDEA_STATES.map((s) => counts[s.key] ? (
        <button key={s.key} type="button" className={`isb-seg s-${s.key}`} style={{ flexGrow: counts[s.key] }}
                aria-pressed={show === s.key} aria-label={`${t(s.label)} · ${counts[s.key]}`} title={`${t(s.label)} · ${counts[s.key]}`}
                onClick={() => onShow(s.key)}>
          <span className="isb-in" aria-hidden>{STATE_ICON[s.key]}<span className="isb-l">{t(s.label)}</span><b>{counts[s.key]}</b></span>
        </button>
      ) : null)}
    </div>
  );
}

function IdeaCard({ it }: { it: Item }) {
  const { openDetail } = useBoard();
  const d = ideaOf(it);
  const s = ideaState(it);
  const imgs = d.obrazky.length ? d.obrazky.map((o) => o.asset) : d.thumb ? [d.thumb] : [];
  const [k, setK] = useState(0);
  const swipe = useRef<{ x: number; y: number; k: number; moved: boolean } | null>(null);
  const suppress = useRef(false);
  const n = imgs.length;
  // Preview of the other images without opening: the mouse over the image picks one by position; a horizontal
  // swipe (touch-action: pan-y keeps vertical scrolling native) steps through them. A tap still opens the detail.
  const scrub = n > 1 ? {
    onPointerMove: (e: React.PointerEvent<HTMLSpanElement>) => {
      if (e.pointerType !== "mouse") return;
      const r = e.currentTarget.getBoundingClientRect();
      setK(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n))));
    },
    onPointerLeave: (e: React.PointerEvent<HTMLSpanElement>) => { if (e.pointerType === "mouse") setK(0); },
    onTouchStart: (e: React.TouchEvent<HTMLSpanElement>) => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, k, moved: false }; },
    onTouchMove: (e: React.TouchEvent<HTMLSpanElement>) => {
      const g = swipe.current;
      if (!g) return;
      const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
      if (!g.moved && Math.abs(dy) > Math.abs(dx)) { swipe.current = null; return; }
      if (Math.abs(dx) > 12) g.moved = true;
      setK(Math.min(n - 1, Math.max(0, g.k - Math.trunc(dx / 40))));
    },
    onTouchEnd: () => { if (swipe.current?.moved) suppress.current = true; swipe.current = null; },
  } : {};
  return (
    <button type="button" className={`idea-card s-${s}`}
            onClick={() => { if (suppress.current) { suppress.current = false; return; } openDetail(it.id); }}>
      <span className={`ic-img${n > 1 ? " multi" : ""}`} {...scrub}>
        {n
          // eslint-disable-next-line @next/next/no-img-element -- private route, thumbnail
          ? <img src={`/media/asset/${imgs[Math.min(k, n - 1)]}?t=2`} alt="" loading="lazy" decoding="async" />
          : <span className="ic-noimg" aria-hidden />}
        <StateBadge s={s} />
        {n > 1 && (
          <span className="ic-count" aria-label={t("{n} obrázků", { n })}>
            {imgs.map((a, i) => <span key={a} className={i === k ? "on" : ""} />)}
          </span>
        )}
      </span>
      <span className="ic-body">
        <span className="ic-top">
          <span className="ic-title">{czTypo(it.title)}</span>
          <ScoreRing score={d.skore} size={38} />
        </span>
        {d.prinos && <span className="ic-prinos">{czTypo(d.prinos)}</span>}
        {d.pracnost && <span className="ic-effort" title={t("Pracnost")}>{d.pracnost}</span>}
        {d.stitek && <span className="ic-stitek">{d.stitek}</span>}
      </span>
    </button>
  );
}

/** Value (score, up) × effort (S, M, L, across): what to do first sits top left. */
function Matrix({ items }: { items: Item[] }) {
  const { openDetail } = useBoard();
  const cols: ("S" | "M" | "L")[] = ["S", "M", "L"];
  const rows = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].filter((r) => items.some((i) => ideaOf(i).skore === r));
  if (!rows.length) return <Empty title={t("Nic k porovnání.")} />;
  return (
    <div className="matrix" role="table" aria-label={t("Přínos a pracnost")}>
      <div className="mx-row mx-head" role="row">
        <span role="columnheader" className="mx-axis">{t("priorita")}</span>
        {cols.map((c) => <span key={c} role="columnheader">{c === "S" ? t("S · dny") : c === "M" ? t("M · týdny") : t("L · déle")}</span>)}
      </div>
      {rows.map((r) => (
        <div key={r} className="mx-row" role="row">
          <span role="rowheader" className="mx-score">{r}</span>
          {cols.map((c) => (
            <span key={c} role="cell" className={`mx-cell${r >= 8 && c === "S" ? " sweet" : ""}`}>
              {items.filter((i) => { const d = ideaOf(i); return d.skore === r && effortColumn(d.pracnost) === c; }).map((i) => (
                <button key={i.id} type="button" className={`mx-chip s-${ideaState(i)}`} onClick={() => openDetail(i.id)} title={i.title}>
                  <StateBadge s={ideaState(i)} />{i.title}
                </button>
              ))}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Detail body
// ---------------------------------------------------------------------------------------------------------------

/** Text of a section: paragraphs by blank lines, "- " / "• " bullets, "1. " numbered; **bold**. No HTML. */
export function RichText({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{czTypo(part.slice(2, -2))}</strong> : <span key={i}>{czTypo(part)}</span>);
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split("\n").filter((l) => l.trim());
        if (lines.length && lines.every((l) => /^\s*[-•]\s+/.test(l))) return <ul key={i} className="rt-ul">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-•]\s+/, ""))}</li>)}</ul>;
        if (lines.length && lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) return <ol key={i} className="rt-ol">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>)}</ol>;
        return <p key={i} className="rt-p">{inline(lines.join("\n"))}</p>;
      })}
    </>
  );
}

const pct = (v: string) => { const m = /(-?\d+(?:[.,]\d+)?)\s*%/.exec(v); return m ? Number(m[1].replace(",", ".")) : null; };

/** "Jak poznáme, že to zabralo": today → goal; percentages also as a track with both marks. */
function Metric({ m }: { m: { label: string; ted: string; cil: string } }) {
  const a = pct(m.ted), b = pct(m.cil);
  const scale = a !== null && b !== null ? Math.max(100, a, b) : null;
  return (
    <section className="dp-sec">
      <h3 className="dp-lbl">{t("Jak poznáme, že to zabralo")}</h3>
      <p className="dp-text">{czTypo(m.label)}</p>
      <div className="metric">
        <span className="m-now"><span className="m-k">{t("dnes")}</span><b>{m.ted}</b></span>
        <span className="m-arrow" aria-hidden>→</span>
        <span className="m-goal"><span className="m-k">{t("cíl")}</span><b>{m.cil}</b></span>
      </div>
      {scale !== null && a !== null && b !== null && (
        <div className="m-track" role="img" aria-label={t("dnes {now}, cíl {goal}", { now: m.ted, goal: m.cil })}>
          <span className="m-fill" style={{ width: `${(a / scale) * 100}%` }} />
          <span className="m-goalmark" style={{ left: `${(b / scale) * 100}%` }} />
        </div>
      )}
    </section>
  );
}

export function IdeaBody({ it, loaded }: { it: Item; loaded: boolean }) {
  const { answerIdea, errors } = useBoard();
  const a = useAgent(it.projectId);
  const { settings } = useMsgSettings(it.projectId);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const d = ideaOf(it);
  const s = ideaState(it);
  const [noteOpen, setNoteOpen] = useState(false);
  const { text: note, setText: setNote, clear: clearNote, restored } = useDraft(draftKey(it.projectId, "navrh", it.key ?? it.id));
  // eslint-disable-next-line react-hooks/set-state-in-effect -- a restored draft reopens its field
  useEffect(() => { if (restored) setNoteOpen(true); }, [restored]);
  const [zoom, setZoom] = useState<number | null>(null);
  const noteId = useId();
  const canAnswer = it.status === "open" || it.status === "answered";
  return (
    <>
      {d.obrazky.length > 0 && <Strip images={d.obrazky} onZoom={setZoom} />}
      <div className="idea-head">
        <ScoreRing score={d.skore} size={52} />
        <div>
          {d.prinos && <p className="dp-lead" style={{ marginTop: 0 }}>{czTypo(d.prinos)}</p>}
          {d.pracnost && <span className="ic-effort">{t("pracnost {effort}", { effort: d.pracnost })}</span>}
          {d.stitek && <span className="ic-stitek">{d.stitek}</span>}
        </div>
      </div>
      {canAnswer && (
        <div className="dp-actions">
          {ideaOptions(d.volby).map((o) => (
            <button key={o.id} type="button" disabled={it.pending} aria-pressed={it.answer === o.id}
                    className={`btn ${it.answer === o.id ? "btn-p" : o.tone === "danger" ? "btn-d" : "btn-o"}`}
                    onClick={() => {
                      const a = it.answer === o.id ? null : o.id;
                      void answerIdea(it, a, note.trim() || null, settings);
                      clearNote();
                    }}>
              {it.answer === o.id && <IconDone size={16} />}{t(o.label)}
            </button>
          ))}
        </div>
      )}
      {canAnswer && (
        // the note and who does it belong to the answer: one row, the control right (it goes with Udělat)
        <div className="dp-subrow">
          {noteOpen ? <label className="flabel" htmlFor={noteId}>{t("Poznámka k volbě")}</label>
            : <button type="button" className="btn btn-t" onClick={() => setNoteOpen(true)}>{t("+ poznámka")}</button>}
          <ProjectMsgSettings pid={it.projectId} field={noteField} />
        </div>
      )}
      {noteOpen && canAnswer && (
        <div>
          <textarea id={noteId} ref={noteField} className="field" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      {canAnswer && (
        // after the answer block (answers, note, who does it stay together)
        <div className="dp-actions"><button type="button" className="btn btn-t" onClick={() => openBrowse(it)}><IconPlay size={14} />{t("Projít odsud")}</button></div>
      )}
      {it.status === "answered" && (
        <div className="dp-answer">
          <span>{t("Tvoje volba")}</span><strong>{s === "chosen" ? d.volby?.udelat || t("Udělat") : t(ideaStateLabel(s, d.volby))}</strong>
          {/* one tap is enough: say plainly that it went out (owner 8. 12. 2026: "why must I confirm twice?") */}
          {s === "chosen" && <span className="dp-sent">{t("odesláno {agent3} — čeká, až to převezme", a)}</span>}<SettingsTag model={it.model} effort={it.effort} />
          {it.answerNote && <q>{it.answerNote}</q>}
          <button type="button" className="btn btn-t btn-sm" disabled={it.pending} onClick={() => void answerIdea(it, null, null)}>{t("Vzít zpět")}</button>
        </div>
      )}
      {(it.status === "working" || it.status === "done") && (
        <p className={`dp-status st-${it.status}`}><span className="dot" />{it.status === "working" ? t("{Agent} na tom dělá", a) : t("Hotovo")}{it.answer === "udelat" ? ` · ${t("vybral jsi Udělat")}` : ""}</p>
      )}
      {errors[it.id] && <p className="err" role="alert">{errors[it.id]}</p>}
      {loaded && d.cisla.length > 0 && (
        <dl className="dp-summary">
          {d.cisla.map((c, i) => <div key={i}><dt>{c.label}</dt><dd>{c.value}</dd>{c.note && <span className="note">{c.note}</span>}</div>)}
        </dl>
      )}
      {loaded && d.metrika && <Metric m={d.metrika} />}
      {loaded && d.stavPoznamka && <p className="dp-text dp-sec idea-note">{czTypo(d.stavPoznamka)}</p>}
      {loaded && d.oddily.map((o, i) => (
        <details key={i} className="idea-sec" open={i === 0}>
          <summary>{o.nadpis}<IconChevron size={14} /></summary>
          <div className="dp-text-rich"><RichText text={o.text} /></div>
        </details>
      ))}
      {it.result && <section className="dp-sec"><h3 className="dp-lbl">{t("Výsledek")}</h3><p className="dp-text">{czTypo(it.result)}</p></section>}
      {zoom !== null && createPortal(<Lightbox images={d.obrazky} start={zoom} onClose={() => setZoom(null)} />, document.body)}
    </>
  );
}

/**
 * Images as one horizontal strip: one image and the edge of the next, snap scrolling, "1 / 4" and dots, arrows on
 * a computer. Height capped (~45 % of the window) so the score, the value sentence and the three answers stay in
 * view on a phone. Always the full image (the card thumbnail is 480 px and would look blurred here).
 */
function Strip({ images, onZoom }: { images: IdeaImage[]; onZoom: (i: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  const many = images.length > 1;
  const go = (i: number) => {
    const el = track.current?.children[i] as HTMLElement | undefined;
    if (el && track.current) track.current.scrollTo({ left: el.offsetLeft - track.current.offsetLeft, behavior: "smooth" });
  };
  const onScroll = () => {
    const t = track.current;
    if (!t) return;
    let best = 0, dist = Infinity;
    [...t.children].forEach((c, i) => {
      const d = Math.abs((c as HTMLElement).offsetLeft - t.offsetLeft - t.scrollLeft);
      if (d < dist) { dist = d; best = i; }
    });
    setCur(best);
  };
  return (
    <div className="strip" aria-roledescription={t("galerie")} aria-label={t("Obrázky návrhu")}>
      <div className="strip-track" ref={track} onScroll={onScroll}>
        {images.map((o, i) => (
          <figure key={o.asset} className={`strip-item${many ? "" : " only"}`}>
            <button type="button" className="strip-box" onClick={() => onZoom(i)}
                    aria-label={`${t("Zvětšit obrázek {i} z {n}", { i: i + 1, n: images.length })}${o.popis ? `: ${o.popis}` : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- private route, full size */}
              <img src={`/media/asset/${o.asset}`} alt={o.popis} width={o.w ?? undefined} height={o.h ?? undefined}
                   loading={i === 0 ? "eager" : "lazy"} decoding="async" />
            </button>
            {o.popis && <figcaption className="strip-cap">{o.popis}</figcaption>}
          </figure>
        ))}
      </div>
      {many && (
        <div className="strip-nav">
          <button type="button" className="icon-btn strip-arrow" aria-label={t("Předchozí obrázek")} disabled={cur === 0} onClick={() => go(cur - 1)}>←</button>
          <span className="strip-dots" aria-hidden="true">{images.map((o, i) => <span key={o.asset} className={i === cur ? "on" : ""} />)}</span>
          <span className="strip-count tnum" aria-live="polite">{cur + 1} / {images.length}</span>
          <button type="button" className="icon-btn strip-arrow" aria-label={t("Další obrázek")} disabled={cur === images.length - 1} onClick={() => go(cur + 1)}>→</button>
        </div>
      )}
    </div>
  );
}

/** Full-screen image: pinch to zoom on a phone (native), click to toggle 2× on a computer, arrows between images. */
export function Lightbox({ images, start, onClose }: { images: IdeaImage[]; start: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [i, setI] = useState(start);
  const [big, setBig] = useState(false);
  const touch = useRef<{ x: number; y: number; n: number } | null>(null);
  const step = (by: number) => { setBig(false); setI((v) => Math.min(images.length - 1, Math.max(0, v + by))); };
  useEffect(() => { ref.current?.showModal(); }, []);
  // the side arrows stay quiet: shown while the mouse moves, gone after two seconds of stillness (zakladatel 5. 12. 2026)
  const [ui, setUi] = useState(false);
  const uiTimer = useRef<number | undefined>(undefined);
  const wake = () => { setUi(true); window.clearTimeout(uiTimer.current); uiTimer.current = window.setTimeout(() => setUi(false), 2000); };
  useEffect(() => () => window.clearTimeout(uiTimer.current), []);
  const many = images.length > 1;
  const img = images[i];
  return (
    <dialog ref={ref} className={`lightbox${ui ? " ui" : ""}`} aria-label={img.popis || t("Obrázek")} onMouseMove={wake}
            onCancel={(e) => { e.preventDefault(); onClose(); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") step(1);
              if (e.key === "ArrowLeft") step(-1);
            }}>
      {/* top right, big, on a dark circle — at the bottom it was overlooked (zakladatel 4. 12. 2026) */}
      <button type="button" className="lb-x" onClick={onClose} aria-label={t("Zavřít obrázek")} autoFocus><IconClose size={26} /></button>
      <div className={`lb-scroll${big ? " big" : ""}`}
           onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
           onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, n: e.touches.length }; }}
           onTouchEnd={(e) => {
             // a one-finger horizontal swipe changes the image; not while zoomed (then the finger pans the image)
             const s = touch.current; touch.current = null;
             if (!s || s.n > 1 || big || (window.visualViewport?.scale ?? 1) > 1.05) return;
             const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
             if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
             else if (dy > 90 && dy > 1.5 * Math.abs(dx)) onClose(); // a drag down closes it
           }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- private route, full size */}
        <img src={`/media/asset/${img.asset}`} alt={img.popis} onClick={() => setBig((v) => !v)} />
      </div>
      {many && (
        <>
          <button type="button" className="lb-side lb-prev" aria-label={t("Předchozí obrázek")} disabled={i === 0} onClick={() => step(-1)}><IconRight size={26} /></button>
          <button type="button" className="lb-side lb-next" aria-label={t("Další obrázek")} disabled={i === images.length - 1} onClick={() => step(1)}><IconRight size={26} /></button>
        </>
      )}
      {(img.popis || many) && (
        <div className="lb-bar">
          {img.popis && <span className="lb-cap">{img.popis}</span>}
          {many && images.length <= 15 && (
            <span className="lb-dots" aria-hidden="true">{images.map((_, k) => <i key={k} className={k === i ? "on" : undefined} />)}</span>
          )}
          {many && <span className="lb-count tnum">{i + 1} / {images.length}</span>}
        </div>
      )}
    </dialog>
  );
}
