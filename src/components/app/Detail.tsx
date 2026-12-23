"use client";
/**
 * Detail panel — the one place for everything about one thing. Opened by tapping a row, a day, a tile, a plan card
 * or a log line; never a jump elsewhere. The panel is in the address (`?d=<id>` | `?d=den-YYYY-MM-DD` | `?d=plan-<area>`),
 * so Back closes it, a link opens it, and the page underneath stays exactly where it was. Computer: from the right;
 * phone: a sheet from the bottom. Native modal <dialog>: focus stays inside, Esc closes, focus returns to the row.
 */
import { WorkLines } from "./Work";
import { draftKey } from "@/lib/draft";
import { useDraft } from "./useDraft";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useBoard, detailKey, type TodoForm } from "./state";
import { AddTodo, AnyRow, Check, TodoRow } from "./Rows";
import { KindIcon, kindOf } from "./kinds";
import { ProjectMark, useAgent } from "./common";
import { IdeaBody } from "./Ideas";
import { Composer, MessageList, NewBelow, useFieldReply, useInSight } from "./Messages";
import { SettingsTag, ProjectMsgSettings, useMsgSettings } from "./MsgSettings";
import { MailCard } from "./MailCard";
import { threadAction } from "@/app/actions";
import { Sparkline } from "./Charts";
import { AreaMark } from "../Flag";
import { IconClose, IconEdit, IconExternal, IconRight, IconTrash } from "../Icons";
import {
  NOTE_MAX, OTHER, TAB_LABEL, answerError, answerLabel, decisionOf, isOpen, planLive, planOf, sessionOf, sortTodos, urgencyOf,
  type Item, type ProjectData, type Tab,
} from "@/lib/model";
import { changeOver, currentValue, findSeries, metricDefs, sparkValues, totalSeries } from "@/lib/metrics";
import { dateBig, dayDiff, dayLong, dayShort, dow, plusDays, pragueDay, pragueTime, stamp } from "@/lib/time";
import { czTypo, num, signed } from "@/lib/text";
import { safeHref, safeHttps } from "@/lib/safe";
import { STAV_LABEL, priorityTone } from "@/lib/tickets";
import { PostBody } from "./Prispevky";
import { weekStrip, type Pasma, type Week } from "@/lib/pasma";
import { getLang, t, tk } from "@/lib/i18n";
import { FAST_MS, waitsFresh } from "@/lib/msgread";
import { newsGate } from "@/lib/newsGate";

export function DetailHost() {
  const { detail, closeDetail } = useBoard();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (detail && !d.open) d.showModal();
    if (!detail && d.open) d.close();
  }, [detail]);
  return (
    <dialog ref={ref} className="detail-panel" aria-labelledby="detail-title"
            onCancel={(e) => { e.preventDefault(); closeDetail(); }}
            onClick={(e) => { if (e.target === e.currentTarget) closeDetail(); }}>
      {detail && <DetailContent v={detail} />}
    </dialog>
  );
}

function DetailContent({ v }: { v: string }) {
  if (/^den-\d{4}-\d{2}-\d{2}$/.test(v)) return <DayDetail day={v.slice(4)} />;
  if (/^plan-/.test(v)) return <PlanDetail code={v.slice(5) === "_" ? null : v.slice(5)} />;
  return <ItemDetail id={v} />;
}

function Shell({ kicker, title, children, footer }: { kicker: ReactNode; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const { closeDetail } = useBoard();
  return (
    <div className="dp">
      <div className="dp-head">
        <div className="dp-kicker">{kicker}</div>
        <button type="button" className="icon-btn" onClick={closeDetail} aria-label={t("Zavřít")} autoFocus><IconClose size={20} /></button>
      </div>
      <div className="dp-scroll">
        <h2 id="detail-title" className="dp-title">{title}</h2>
        {children}
        {footer && <div className="dp-foot">{footer}</div>}
      </div>
    </div>
  );
}

const TAB_OF: Record<string, Tab> = { decision: "ted", todo: "ukoly", event: "terminy", tile: "stav", log: "zaznam", plan: "plan", idea: "navrhy", ticket: "jira", post: "prispevky", thread: "fb", group: "skupiny", comment: "komentare", lead: "poptavky" };

/** "Otevřít v projektu Výletník · Termíny →" — the only way in a detail that goes somewhere, and it says where. */
function OpenInProject({ p, tab }: { p: ProjectData; tab: Tab }) {
  const { go, route } = useBoard();
  const path = tab === "ted" ? `/p/${p.project.slug}` : `/p/${p.project.slug}/${tab}`;
  if (route.view === "project" && route.slug === p.project.slug && route.tab === tab) return null;
  return (
    <a href={path} className="link-quiet" onClick={(e) => { e.preventDefault(); go(path); }}>
      {t("Otevřít v projektu {name}", { name: p.project.name })} · {t(TAB_LABEL[tab])} <IconRight size={14} />
    </a>
  );
}

/**
 * „Napsat Claudovi k tomuhle“: a message about this item (Zprávy with `souvisi` = its key) and, above the field, every
 * message about it — Martin's and Claude's (`say --souvisi KEY`), newest at the bottom. Asks again every 20 s while open.
 */
function ItemThread({ p, it, ask = false }: { p: ProjectData; it: Item; ask?: boolean }) {
  const pid = p.project.id;
  const key = it.key as string;
  // replying to one message of the thread (like in Zprávy): the target is kept with the thread field's draft
  const reply = useFieldReply(pid, "k-polozce", key);
  const { now } = useBoard();
  const a = useAgent(pid);
  // the project's session is not running: Martin's waiting messages say so (as in Zprávy)
  const asleep = !sessionOf(p.project.heartbeatAt, now)?.live;
  const [list, setList] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const atEnd = useInSight(end);
  const atEndRef = useRef(true);
  const known = useRef<Set<string> | null>(null);
  const listRef = useRef<Item[]>([]);
  useEffect(() => { atEndRef.current = atEnd; });
  useEffect(() => { listRef.current = list ?? []; }, [list]);
  useEffect(() => {
    let off = false;
    let busy = false;
    const gate = newsGate();
    // the 20 s tick reads only when something was written since (src/lib/newsGate.ts)
    const load = async (tick = false) => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        if (tick && !(await gate.due())) return;
        if (off) return;
        const r = await threadAction(pid, key);
        if (off) return;
        if (!r.ok) { setFailed(true); return; }
        gate.done();
        show(r.items);
      } finally { busy = false; }
    };
    const show = (items: Extract<Awaited<ReturnType<typeof threadAction>>, { ok: true }>["items"]) => {
      const r = { items };
      // the list never moves the detail; a new message from Claude below the visible part shows "↓ Nová zpráva"
      const fresh = known.current ? r.items.filter((m) => !known.current!.has(m.id) && m.createdBy === "claude").length : 0;
      known.current = new Set(r.items.map((m) => m.id));
      if (fresh && !atEndRef.current) setUnseen((n) => n + fresh);
      setList(r.items);
    };
    void load();
    const t = window.setInterval(() => void load(true), 20_000);
    // he wrote here a moment ago and the session has not read it yet: ask every few seconds for the 👍 (as in Zprávy)
    const quick = window.setInterval(() => { if (waitsFresh(listRef.current, Date.now())) void load(); }, FAST_MS);
    return () => { off = true; window.clearInterval(t); window.clearInterval(quick); };
  }, [pid, key]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacts to the end coming into sight (an observer)
    if (atEnd && unseen > 0) setUnseen(0);
  }, [atEnd, unseen]);
  const onSent = (m: Item) => {
    known.current?.add(m.id);
    setList((l) => [...(l ?? []), m]);
    setUnseen(0);
    if (!ask) requestAnimationFrame(() => requestAnimationFrame(() => end.current?.scrollIntoView({ block: "end" })));
  };
  if (ask) {
    // an open decision: one field right under the options (zakladatel 5. 12. 2026: "proč to tady je dvakrát") — what
    // is written goes to the item's thread as a message (say --souvisi), the decision stays open; the thread below
    return (
      <section className="dp-sec dp-thread dp-ask" aria-label={t("Napsat jinak nebo se zeptat")}>
        <div className="msgs dp-msgs">
          <Composer pid={pid} field="k-polozce" souvisi={key} label={t("Napsat jinak nebo se zeptat k položce {title}", { title: it.title })} placeholder={t("Napsat jinak nebo se zeptat…")} onSent={onSent} reply={reply} />
        </div>
        {failed && !list && <p className="err" role="alert">{t("Zprávy se nepodařilo načíst.")}</p>}
        {list && list.length > 0 && <div className="msgs dp-msgs dp-ask-list"><MessageList list={list} showRel={false} onReply={reply.pick} asleep={asleep} /></div>}
      </section>
    );
  }
  return (
    <section className="dp-sec dp-thread" aria-label={t("Zprávy k téhle položce")}>
      <h3 className="dp-lbl">{t("Napsat {agent3} k tomuhle", a)}</h3>
      {failed && !list && <p className="err" role="alert">{t("Zprávy se nepodařilo načíst.")}</p>}
      {list && list.length > 0 && <div className="msgs dp-msgs"><MessageList list={list} showRel={false} onReply={reply.pick} asleep={asleep} /></div>}
      <div className="msgs dp-msgs msgs-dock">
        <NewBelow n={unseen} onGo={() => end.current?.scrollIntoView({ block: "end", behavior: "smooth" })} />
        <Composer pid={pid} field="k-polozce" souvisi={key} label={t("Zpráva pro {agent4} k položce {title}", { ...a, title: it.title })} placeholder={t("Napiš {agent3} k tomuhle…", a)} onSent={onSent} reply={reply} />
      </div>
      <div ref={end} className="msgs-end" />
    </section>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return <section className="dp-sec"><h3 className="dp-lbl">{label}</h3>{children}</section>;
}

// ---------------------------------------------------------------------------------------------------------------
// One item
// ---------------------------------------------------------------------------------------------------------------

function ItemDetail({ id }: { id: string }) {
  const { items, logs, ideas, full, loadFull, byId, today } = useBoard();
  const light = items.find((i) => i.id === id)
    ?? [...Object.values(logs), ...Object.values(ideas)].flatMap((l) => (Array.isArray(l) ? l : [])).find((i) => i.id === id);
  const key = light ? detailKey(light) : null;
  const got = key ? full[key] : Object.entries(full).find(([k]) => k.startsWith(`${id}:`))?.[1];
  useEffect(() => { loadFull(light ?? { id, updatedAt: "" }); }, [id, light, loadFull]);
  const it: Item | undefined = got && got !== "error" ? { ...got.item, pending: light?.pending, status: light?.status ?? got.item.status, answer: light ? light.answer : got.item.answer, answerNote: light ? light.answerNote : got.item.answerNote, answeredAt: light ? light.answeredAt : got.item.answeredAt } : light;
  if (!it) {
    return (
      <Shell kicker={null} title={got === "error" ? t("Tahle věc tu už není") : <span className="skeleton" style={{ display: "block", height: 28, width: "70%" }} />}>
        {got !== "error" && <div className="skeleton" style={{ height: 120, marginTop: 16 }} />}
      </Shell>
    );
  }
  const loaded = !!got && got !== "error";
  const p = byId.get(it.projectId);
  const k = kindOf(it);
  const u = urgencyOf(it, today);
  const area = p && it.area ? p.project.areas.find((a) => a.code === it.area) : null;
  return (
    <Shell
      kicker={
        <>
          <span className="dp-kind"><KindIcon kind={k.k} size={16} />{k.label}</span>
          {p && <span className="dp-proj"><ProjectMark project={p.project} size={18} />{p.project.name}</span>}
          {area && <span className="dp-proj"><AreaMark area={area.code} flag={area.flag} label={area.label} />{area.label}</span>}
        </>
      }
      title={<>{isOpen(it) && u.tag && <span className={`tag ${u.stripe === "red" ? "red" : "amber"}`}>{t(u.tag)}</span>}{czTypo(it.title)}</>}
      footer={p ? <OpenInProject p={p} tab={TAB_OF[it.kind] ?? "ted"} /> : null}>
      <StatusLine it={it} />
      <WorkLines itemId={it.id} />
      {it.due && <DateBlock day={it.due} cas={typeof it.body.cas === "string" ? it.body.cas : null} />}
      {it.kind === "decision" && <DecisionBody it={it} loaded={loaded} p={p} />}
      {it.kind === "idea" && <IdeaBody it={it} loaded={loaded} />}
      {(it.kind === "todo" || it.kind === "event") && <TaskBody it={it} loaded={loaded} />}
      {it.kind === "tile" && <TileBody it={it} />}
      {it.kind === "ticket" && <TicketBody it={it} />}
      {it.kind === "post" && <PostBody it={it} items={items} />}
      {it.kind === "log" && it.result && <p className="dp-text">{czTypo(it.result)}</p>}
      {loaded && <Structured body={got.item.body} />}
      {!loaded && got !== "error" && it.kind !== "idea" && !!(it.body._more || it.body._detail || it.body._noteCut) && <div className="skeleton" style={{ height: 90, marginTop: 14 }} aria-label={t("Načítám podrobnosti")} />}
      {got === "error" && <p className="err" role="alert">{t("Podrobnosti se nepodařilo načíst.")}</p>}
      <Related it={it} />
      {p && it.key && it.kind !== "log" && !askHere(it) && <ItemThread p={p} it={it} />}
      <Trail it={it} trail={loaded ? got.trail : []} />
    </Shell>
  );
}

function StatusLine({ it }: { it: Item }) {
  const a = useAgent(it.projectId);
  const words: Record<string, string> = {
    open: it.kind === "decision" ? t("čeká na tebe") : t("otevřené"), answered: t("odpovězeno — čeká na {agent4}", a), working: t("{Agent} na tom dělá", a),
    done: t("hotovo"), dropped: t("staženo"),
  };
  if (it.kind === "log" || it.kind === "tile" || it.kind === "idea" || (it.kind !== "decision" && it.status === "open" && !(it.kind === "todo" && it.owner === "claude"))) return null;
  return <p className={`dp-status st-${it.status}`}><span className="dot" />{words[it.status]}{it.kind === "todo" && it.owner === "claude" ? ` · ${t("úkol pro {agent4}", a)}` : ""}{it.kind === "todo" && (it.model || it.effort) ? <> · <SettingsTag model={it.model} effort={it.effort} /></> : null}</p>;
}

function DateBlock({ day, cas }: { day: string; cas: string | null }) {
  const { today } = useBoard();
  const d = dateBig(day, cas, today);
  return <p className="dp-date"><span className="big">{d.date}</span><span className="rel">{d.rel}</span></p>;
}

/** An open decision with a key: its one field ("Napsat jinak nebo se zeptat…") sits under the options. */
const askHere = (it: Item) => it.kind === "decision" && !!it.key && it.status === "open";

function DecisionBody({ it, loaded, p }: { it: Item; loaded: boolean; p?: ProjectData }) {
  const { answer, errors } = useBoard();
  const a = useAgent(it.projectId);
  const { settings } = useMsgSettings(it.projectId);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const send = (id: string, n: string | null) => { void answer(it, id, n, settings); };
  const d = decisionOf(it);
  const [other, setOther] = useState(false);
  const { text: note, setText: setNote, clear: clearNote, restored } = useDraft(draftKey(it.projectId, "rozhodnuti", it.key ?? it.id));
  const [local, setLocal] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- a restored draft reopens its field
  useEffect(() => { if (restored) setOther(true); }, [restored]);
  const noteId = useId();
  const sent = it.status === "answered" || it.status === "working";
  const closed = it.status === "done" || it.status === "dropped";
  const sendOther = () => {
    const e = answerError(d, OTHER, note);
    if (e) { setLocal(e); return; }
    setLocal(null); setOther(false); clearNote();
    send(OTHER, note.trim());
  };
  return (
    <>
      {d.dopad && <p className="dp-lead">{czTypo(d.dopad)}</p>}
      {loaded && d.mail && <MailCard mail={d.mail} className="dp-sec" />}
      {!sent && !closed && (
        <div className="dp-actions">
          {d.options.map((o) => (
            <button key={o.id} type="button" disabled={it.pending} onClick={() => send(o.id, null)}
                    className={`btn ${o.tone === "primary" ? "btn-p" : o.tone === "danger" ? "btn-d" : "btn-o"} btn-wrap`}>{o.label}</button>
          ))}
        </div>
      )}
      {!sent && !closed && p && askHere(it) && <ItemThread p={p} it={it} ask />}
      {!sent && !closed && !(p && askHere(it)) && (
        // (no key: the older "Napsat jinak…" answer with a note) one row under the options, who does it right
        <div className="dp-subrow">
          <button type="button" className="btn btn-t" aria-expanded={other} aria-controls={noteId} onClick={() => { setOther((v) => !v); setLocal(null); }}>{t("Napsat jinak…")}</button>
          {!other && <ProjectMsgSettings pid={it.projectId} />}
        </div>
      )}
      {other && !sent && (
        <div id={noteId} className="dp-sec">
          <label htmlFor={`${noteId}-t`} className="flabel">{t("Jak to udělat")}</label>
          <textarea id={`${noteId}-t`} ref={noteField} className="field" rows={3} maxLength={NOTE_MAX} value={note} autoFocus onChange={(e) => setNote(e.target.value)} />
          <div className="dp-actions">
            <ProjectMsgSettings pid={it.projectId} field={noteField} />
            <button type="button" className="btn btn-p" disabled={!note.trim() || it.pending} onClick={sendOther}>{t("Odeslat {agent3}", a)}</button>
          </div>
        </div>
      )}
      {(sent || closed) && it.answer && (
        <div className="dp-answer">
          <span>{t("Tvoje volba")}</span>
          <strong>{answerLabel(d, it.answer)}</strong>
          <SettingsTag model={it.model} effort={it.effort} />
          {it.answerNote && <q>{it.answerNote}</q>}
          {it.status === "answered" && <button type="button" className="btn btn-t btn-sm" disabled={it.pending} onClick={() => void answer(it, null, null)}>{t("Vzít zpět")}</button>}
        </div>
      )}
      {(errors[it.id] || local) && <p className="err" role="alert">{errors[it.id] ?? local}</p>}
      {loaded && (
        <>
          {d.co && <Section label={t("Co se stalo")}><p className="dp-text">{czTypo(d.co)}</p></Section>}
          {d.navrh && <Section label={t("rozhodnuti::Návrh")}><p className="dp-text">{czTypo(d.navrh)}</p></Section>}
          {d.proc && <Section label={t("Proč")}><p className="dp-text">{czTypo(d.proc)}</p></Section>}
          {d.text && <Section label={t("Text, který odejde")}><blockquote className="quote">{d.text}</blockquote></Section>}
          {d.obrazky.length > 0 && (
            <div className="figs dp-sec">
              {d.obrazky.map((o, i) => (
                <figure key={i}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- data URI from the item, loaded with the detail */}
                  <img src={o.src} alt={o.popis || t("Obrázek {n}", { n: i + 1 })} />
                  {o.popis && <figcaption>{o.popis}</figcaption>}
                </figure>
              ))}
            </div>
          )}
        </>
      )}
      {it.result && <Section label={t("Výsledek")}><p className="dp-text">{czTypo(it.result)}</p></Section>}
    </>
  );
}

/** A Jira ticket: state, Jira priority, links to Jira and the PR (new tab), note, last change in Jira. */
function TicketBody({ it }: { it: Item }) {
  const { today } = useBoard();
  const b = it.body;
  const jira = safeHttps(b.odkaz);
  const pr = safeHttps(b.pr);
  const stav = typeof b.stav === "string" && b.stav in STAV_LABEL ? t(STAV_LABEL[b.stav as keyof typeof STAV_LABEL]) : null;
  const pri = typeof b.priorita === "string" ? b.priorita : null;
  const changed = typeof b.zmeneno === "string" && /^\d{4}-\d{2}-\d{2}/.test(b.zmeneno) ? b.zmeneno.slice(0, 10) : null;
  return (
    <>
      <p className="dp-sec tk-facts">
        {typeof b.jira === "string" && <span className="tk-key tnum">{b.jira}</span>}
        {stav && <span className="tag grey">{stav}</span>}
        {pri && <span className={`tk-pri ${priorityTone(pri)}`}><span className={`tk-dot ${priorityTone(pri)}`} aria-hidden />{pri}</span>}
        {changed && <span className="sub">{t("změněno {date}", { date: dayShort(changed, today) })}</span>}
      </p>
      {(jira || pr) && (
        <div className="dp-actions">
          {jira && <a className="btn btn-p" href={jira} target="_blank" rel="noopener noreferrer">{t("Otevřít v Jiře")}<IconExternal size={15} /></a>}
          {pr && <a className="btn btn-o" href={pr} target="_blank" rel="noopener noreferrer">Pull request<IconExternal size={15} /></a>}
        </div>
      )}
      {typeof b.poznamka === "string" && <Section label={t("Poznámka")}><p className="dp-text">{czTypo(b.poznamka)}</p></Section>}
      {it.result && <Section label={t("Výsledek")}><p className="dp-text">{czTypo(it.result)}</p></Section>}
    </>
  );
}

function TaskBody({ it, loaded }: { it: Item; loaded: boolean }) {
  const { setTodo, deleteTodo, closeDetail, errors } = useBoard();
  const [edit, setEdit] = useState(false);
  const b = it.body;
  const closed = it.status === "done" || it.status === "dropped";
  const kroky = Array.isArray(b.kroky) ? b.kroky.filter((x): x is string => typeof x === "string") : [];
  const odkaz = b.odkaz && typeof b.odkaz === "object" ? (b.odkaz as { label?: string; href?: string }) : null;
  const href = odkaz ? safeHref(odkaz.href) : null;
  const own = it.kind === "todo" && it.createdBy === "martin";
  return (
    <>
      <div className="dp-actions">
        {it.kind === "todo" && it.status !== "dropped" && (
          <button type="button" className={`btn ${closed ? "btn-o" : "btn-p"}`} disabled={it.pending} onClick={() => setTodo(it.id, closed ? "open" : "done")}>{closed ? t("Vrátit") : t("Hotovo")}</button>
        )}
        {it.kind === "todo" && it.status === "dropped" && <button type="button" className="btn btn-o" onClick={() => setTodo(it.id, "open")}>{t("Vrátit")}</button>}
        {it.kind === "event" && (
          <button type="button" className={`btn ${closed ? "btn-o" : "btn-p"}`} disabled={it.pending} onClick={() => setTodo(it.id, closed ? "open" : "done")}>{closed ? t("Vrátit") : t("Odškrtnout")}</button>
        )}
        {it.kind === "todo" && !closed && (
          <button type="button" className="btn btn-t" aria-expanded={edit} onClick={() => setEdit((v) => !v)}><IconEdit size={16} />{t("Upravit")}</button>
        )}
        {own && (
          <button type="button" className="btn btn-t danger-t" onClick={async () => { if (confirm(t("Smazat úkol „{title}“?", { title: it.title })) && (await deleteTodo(it.id))) closeDetail(); }}>
            <IconTrash size={16} />{t("Smazat")}
          </button>
        )}
      </div>
      {errors[it.id] && <p className="err" role="alert">{errors[it.id]}</p>}
      {edit && <TodoEditor it={it} onDone={() => setEdit(false)} />}
      {loaded && typeof b.co === "string" && <Section label={t("O co jde")}><p className="dp-text">{czTypo(b.co)}</p></Section>}
      {loaded && typeof b.proc === "string" && <Section label={t("Proč na tom záleží")}><p className="dp-text">{czTypo(b.proc)}</p></Section>}
      {loaded && kroky.length > 0 && <Section label={t("Co udělat")}><ol className="dp-steps">{kroky.map((k, i) => <li key={i}>{czTypo(k)}</li>)}</ol></Section>}
      {typeof b.poznamka === "string" && <Section label={t("Poznámka")}><p className="dp-text">{czTypo(b.poznamka)}</p></Section>}
      {href && (
        <p className="dp-sec">
          <a className="btn btn-o" href={href} {...(href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {odkaz?.label || href}{href.startsWith("https://") && <IconExternal size={15} />}
          </a>
        </p>
      )}
      {it.result && <Section label={t("Výsledek")}><p className="dp-text">{czTypo(it.result)}</p></Section>}
    </>
  );
}

function TodoEditor({ it, onDone }: { it: Item; onDone: () => void }) {
  const { editTodo, byId, today } = useBoard();
  const a = useAgent(it.projectId);
  const p = byId.get(it.projectId)?.project;
  const [f, setF] = useState<TodoForm>({
    title: it.title, owner: it.owner ?? "martin", area: it.area, due: it.due,
    note: typeof it.body.poznamka === "string" && !it.body._noteCut ? it.body.poznamka : null, 
  });
  const id = useId();
  if (it.body._noteCut) return <div className="skeleton" style={{ height: 120 }} aria-label={t("Načítám úkol")} />;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return;
    if (await editTodo(it.id, { ...f, title: f.title.trim(), note: f.note?.trim() || null })) onDone();
  };
  return (
    <form onSubmit={save} className="dp-form">
      <div><label className="flabel" htmlFor={`${id}-t`}>{t("Název")}</label><input id={`${id}-t`} className="field" value={f.title} maxLength={300} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
      <div className="dp-form-row">
        <div>
          <span className="flabel" id={`${id}-k`}>{t("ukol::Komu")}</span>
          <div className="seg full" role="group" aria-labelledby={`${id}-k`}>
            {(["martin", "claude"] as const).map((o) => <button key={o} type="button" aria-pressed={f.owner === o} onClick={() => setF({ ...f, owner: o })}>{o === "martin" ? t("Mně") : a.Agent3}</button>)}
          </div>
        </div>
        <div>
          <label className="flabel" htmlFor={`${id}-d`}>{t("Termín")}</label>
          <input id={`${id}-d`} type="date" className="field" value={f.due ?? ""} min={plusDays(today, -365)} max={plusDays(today, 3 * 365)} onChange={(e) => setF({ ...f, due: e.target.value || null })} />
        </div>
        {p && p.areas.length > 0 && (
          <div>
            <label className="flabel" htmlFor={`${id}-a`}>{t("Oblast")}</label>
            <select id={`${id}-a`} className="field" value={f.area ?? ""} onChange={(e) => setF({ ...f, area: e.target.value || null })}>
              <option value="">—</option>
              {p.areas.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
            </select>
          </div>
        )}
      </div>
      <div><label className="flabel" htmlFor={`${id}-n`}>{t("Poznámka")}</label><textarea id={`${id}-n`} className="field" rows={3} maxLength={2000} value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
      <div className="dp-actions">
        <button type="submit" className="btn btn-p" disabled={!f.title.trim()}>{t("Uložit")}</button><button type="button" className="btn btn-t" onClick={onDone}>{t("Zavřít úpravu")}</button>
      </div>
    </form>
  );
}

function TileBody({ it }: { it: Item }) {
  const b = it.body;
  const tone = b.tone === "warn" || b.tone === "bad" ? b.tone : null;
  const href = safeHref(b.href);
  return (
    <>
      <p className={`dp-value${tone ? ` ${tone}` : ""}`}>{String(b.value ?? "—")}</p>
      {typeof b.note === "string" && <p className="dp-text">{czTypo(b.note)}</p>}
      {href && <p className="dp-sec"><a className="btn btn-o" href={href} {...(href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{t("Otevřít")}{href.startsWith("https://") && <IconExternal size={15} />}</a></p>}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Structured detail: big numbers, daily bars (actual vs plan), table, text, link
// ---------------------------------------------------------------------------------------------------------------

type Serie = { label: string; unit?: string; body: { den: string; value: number; plan?: boolean; popis?: string }[] };

function Structured({ body }: { body: Record<string, unknown> }) {
  const d = body.detail as { souhrn?: { label: string; value: string | number; note?: string; tone?: string }[]; serie?: Serie[]; pasma?: Pasma; radky?: { sloupce: string[]; radky: (string | number)[][] }; text?: string; odkaz?: { label: string; href: string } } | undefined;
  if (!d || typeof d !== "object") return null;
  const href = d.odkaz ? safeHref(d.odkaz.href) : null;
  return (
    <>
      {Array.isArray(d.souhrn) && d.souhrn.length > 0 && (
        <dl className="dp-summary">
          {d.souhrn.map((s, i) => (
            <div key={i} className={s.tone === "warn" || s.tone === "bad" ? s.tone : undefined}>
              <dt>{s.label}</dt>
              <dd>{typeof s.value === "number" ? num(s.value) : s.value}</dd>
              {s.note && <span className="note">{s.note}</span>}
            </div>
          ))}
        </dl>
      )}
      {d.pasma && typeof d.pasma === "object" && Array.isArray(d.serie) && <WeekStrip serie={d.serie} pasma={d.pasma} />}
      {Array.isArray(d.serie) && d.serie.length > 0 && <DayBars serie={d.serie} />}
      {d.radky && Array.isArray(d.radky.radky) && d.radky.radky.length > 0 && (
        <details className="fold dp-sec">
          <summary>{t("Tabulka ({n})", { n: d.radky.radky.length })}</summary>
          <div className="panel table-scroll" style={{ marginTop: 6 }}>
            <table className="table">
              <thead><tr>{d.radky.sloupce.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
              <tbody>{d.radky.radky.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{typeof c === "number" ? num(c) : c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
      {d.text && <p className="dp-text dp-sec">{czTypo(d.text)}</p>}
      {href && <p className="dp-sec"><a className="btn btn-o" href={href} {...(href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{d.odkaz?.label || href}{href.startsWith("https://") && <IconExternal size={15} />}</a></p>}
    </>
  );
}

const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Daily bars, stacked by series; planned days hatched and lighter; today outlined; legend for ≥ 2 series. Days with
 * a `popis` (what went out) carry a short vertical label above the bar; hover, tap or arrow keys on a bar show its
 * day, values and the full description in the line under the chart.
 */
export function DayBars({ serie, height: h0 = 168 }: { serie: Serie[]; height?: number }) {
  const { today } = useBoard();
  const days = [...new Set(serie.flatMap((s) => s.body.map((b) => b.den)))].sort();
  const val = (s: Serie, d: string) => s.body.find((b) => b.den === d);
  const popisOf = (d: string) => [...new Set(serie.map((s) => val(s, d)?.popis).filter((x): x is string => !!x))];
  const labelled = days.some((d) => popisOf(d).length);
  const totals = days.map((d) => serie.reduce((t, s) => t + (val(s, d)?.value ?? 0), 0));
  const max = Math.max(1, ...totals);
  const W = Math.max(280, days.length * 22);
  const height = labelled ? h0 + 50 : h0;
  const top = labelled ? 68 : 18, bottom = 30, ih = height - top - bottom;
  const band = W / days.length;
  const bw = Math.min(16, band * 0.66);
  const id = useId().replace(/:/g, "");
  const fallback = [...days].reverse().find((d) => d <= today && popisOf(d).length) ?? (days.includes(today) ? today : days[days.length - 1]);
  const [sel, setSel] = useState<string | null>(null);
  const cur = sel ?? fallback;
  // date labels: today, the first day and Mondays, never closer than three bars (sparse days sit next to each other)
  const ti = days.indexOf(today);
  const dateAt = new Set<number>(ti >= 0 ? [ti] : []);
  let lastAt = -9;
  days.forEach((d, i) => {
    if ((i === 0 || dow(d) === 1) && i - lastAt >= 3 && (ti < 0 || Math.abs(i - ti) > 2)) { dateAt.add(i); lastAt = i; }
  });
  const info = cur ? `${dayShort(cur, today)}${serie.some((s) => val(s, cur)?.plan) ? ` (${t("graf::plán")})` : ""} · ${serie.map((s) => `${serie.length > 1 ? `${s.label} ` : ""}${num(val(s, cur)?.value ?? 0)}`).join(", ")}${popisOf(cur).length ? ` · ${popisOf(cur).join(", ")}` : ""}` : "";
  return (
    <figure className="dp-sec dp-bars">
      <div className="dp-bars-scroll" tabIndex={0} aria-label={t("Sloupce po dnech — šipkami po dnech")}
           onKeyDown={(e) => {
             if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
             e.preventDefault();
             const i = Math.max(0, days.indexOf(cur ?? days[0]));
             setSel(days[Math.min(days.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))]);
           }}>
        <svg viewBox={`0 0 ${W} ${height}`} width={W} height={height} role="img" aria-label={t("{series} po dnech", { series: serie.map((s) => s.label).join(` ${t("a")} `) })}>
          <defs>
            <pattern id={`h${id}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="5" height="5" fill="var(--surface)" />
              <line x1="0" y1="0" x2="0" y2="5" stroke="var(--mut)" strokeWidth="2" opacity="0.55" />
            </pattern>
          </defs>
          <line x1={0} x2={W} y1={top + ih} y2={top + ih} stroke="var(--axis)" />
          {days.map((d, i) => {
            let y = top + ih;
            const x = i * band + (band - bw) / 2;
            const isToday = d === today;
            const planned = serie.some((s) => val(s, d)?.plan);
            const pop = popisOf(d);
            return (
              <g key={d} className={d === cur ? "bar-sel" : undefined} onMouseEnter={() => setSel(d)} onClick={() => setSel(d)}>
                <title>{`${dayShort(d, today)}${planned ? ` (${t("graf::plán")})` : ""}: ${serie.map((s) => `${s.label} ${num(val(s, d)?.value ?? 0)}`).join(", ")}${pop.length ? ` — ${pop.join(", ")}` : ""}`}</title>
                <rect x={i * band} y={0} width={band} height={height} fill="transparent" />
                {d === cur && <rect x={i * band + 1} y={top - 6} width={band - 2} height={ih + 6} rx={4} className="bar-hi" />}
                {serie.map((s, k) => {
                  const b = val(s, d);
                  if (!b || !b.value) return null;
                  const hh = (b.value / max) * ih;
                  y -= hh;
                  return <rect key={k} x={x} y={y + (k ? 1 : 0)} width={bw} height={Math.max(0, hh - (k ? 1 : 0))} rx={k === serie.length - 1 || serie.length === 1 ? 3 : 0}
                               fill={b.plan ? `url(#h${id})` : SERIES[k]} stroke={b.plan ? SERIES[k] : "none"} strokeWidth={b.plan ? 1.2 : 0} />;
                })}
                {pop.length > 0 && (
                  <text className="t-ev" transform={`translate(${x + bw / 2 + 3.5} ${y - 5}) rotate(-90)`} textAnchor="start">
                    {cut(pop.join(", "), Math.max(4, Math.floor((y - 8) / 5.6)))}
                  </text>
                )}
                {isToday && <rect x={x - 3} y={top - 4} width={bw + 6} height={ih + 6} fill="none" stroke="var(--ink-2)" strokeWidth={1} rx={4} strokeDasharray="2 2" />}
                {dateAt.has(i) && (
                  <text x={x + bw / 2} y={height - 10} textAnchor="middle" className={isToday ? "t-today" : undefined}>{isToday ? t("dnes") : dayMon(d)}</text>
                )}
              </g>
            );
          })}
          <text x={2} y={11} className="t-max">{num(max)}</text>
        </svg>
      </div>
      {labelled && <p className="dp-bars-info" aria-live="polite">{czTypo(info)}</p>}
      <figcaption className="legend">
        {serie.map((s, k) => <span key={k}><span className="key" style={{ background: SERIES[k] }} />{s.label}</span>)}
        {serie.some((s) => s.body.some((b) => b.plan)) && <span><span className="key hatch" />{t("graf::plán")}</span>}
      </figcaption>
    </figure>
  );
}

const MONTHS = [
  tk("mesic::led"), tk("mesic::úno"), tk("mesic::bře"), tk("mesic::dub"), tk("mesic::kvě"), tk("mesic::čer"),
  tk("mesic::čvc"), tk("mesic::srp"), tk("mesic::zář"), tk("mesic::říj"), tk("mesic::lis"), tk("mesic::pro"),
];

/** Day and month of a chart label: Czech "4. 12.", English "4 Dec". */
const dayMon = (day: string) => getLang() === "en"
  ? `${Number(day.slice(8))} ${t(MONTHS[Number(day.slice(5, 7)) - 1])}`
  : `${Number(day.slice(8))}. ${Number(day.slice(5, 7))}.`;

/** Rhythm of events (days with `popis`) over the last weeks: one square per week (`detail.pasma`). */
function WeekStrip({ serie, pasma }: { serie: Serie[]; pasma: Pasma }) {
  const { today } = useBoard();
  const weeks = weekStrip(serie, pasma, today);
  const [sel, setSel] = useState<string | null>(null);
  const dense = weeks.length > 20;
  const w = weeks.find((x) => x.start === sel) ?? [...weeks].reverse().find((x) => x.events.length && !x.future) ?? weeks[weeks.length - 1];
  const range = (x: Week) => `${dayMon(x.start)}–${dayMon(x.end)}`;
  return (
    <section className="dp-sec wk">
      <div className="wk-head">
        <h3 className="dp-lbl">{pasma.label}</h3>
        <span className="wk-legend">
          {pasma.max !== undefined && <span><span className="wk-key over" />{t("víc než {max} za týden", { max: pasma.max })}</span>}
          {pasma.min !== undefined && <span><span className="wk-key gap" />{pasma.min + 1 < 5 ? t("{n}+ týdny nic", { n: pasma.min + 1 }) : t("{n}+ týdnů nic", { n: pasma.min + 1 })}</span>}
        </span>
      </div>
      <div className="wk-row" role="group" aria-label={t("{label}: {n} týdnů", { label: pasma.label, n: weeks.length })}>
        {weeks.map((x) => {
          const n = x.events.length;
          return (
            <button key={x.start} type="button" onClick={() => setSel(x.start)} aria-pressed={x === w}
                    className={`wk-sq${x.over ? " over" : ""}${x.gap ? " gap" : ""}${x.future ? " future" : ""}${dense ? ` lv${Math.min(3, n)}` : ""}`}
                    aria-label={`${range(x)}: ${n ? x.events.map((e) => e.popis).join(", ") : t("nic")}`} title={`${range(x)}: ${n ? x.events.map((e) => e.popis).join(", ") : t("nic")}`}>
              {!dense && n > 0 && (n <= 4
                ? x.events.map((e, i) => <span key={i} className={`wk-dot${e.plan ? " plan" : ""}`} />)
                : <b>{n}</b>)}
            </button>
          );
        })}
      </div>
      <div className="wk-axis" aria-hidden="true">
        {weeks.map((x, i) => <span key={x.start}>{i === 0 || x.start.slice(5, 7) !== weeks[i - 1].start.slice(5, 7) ? t(MONTHS[Number(x.start.slice(5, 7)) - 1]) : ""}</span>)}
      </div>
      <p className="wk-info" aria-live="polite">
        <b>{range(w)}</b>{w.events.length ? `: ${w.events.map((e) => `${e.popis}${e.plan ? ` (${t("graf::plán")})` : ""}`).join(", ")}` : `: ${t("nic")}`}
      </p>
    </section>
  );
}

/** Tiny bar preview for a tile (`_spark`: [value, planned]). */
export function MiniBars({ data }: { data: [number, number][] }) {
  const max = Math.max(1, ...data.map((d) => d[0]));
  const w = data.length * 6;
  return (
    <svg className="minibars" width={w} height={22} viewBox={`0 0 ${w} 22`} aria-hidden="true">
      {data.map(([v, plan], i) => {
        const h = Math.max(1, (v / max) * 20);
        return <rect key={i} x={i * 6} y={22 - h} width={4} height={h} rx={1} fill={plan ? "var(--line-2)" : "var(--series-1)"} />;
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Related items and the trail
// ---------------------------------------------------------------------------------------------------------------

function Related({ it }: { it: Item }) {
  const { items, openDetail } = useBoard();
  const rel = items.filter((o) => o.projectId === it.projectId && o.id !== it.id
    && ((it.key && o.body.souvisi === it.key) || (typeof it.body.souvisi === "string" && o.key === it.body.souvisi)));
  if (!rel.length) return null;
  return (
    <Section label={t("Souvisí")}>
      <ul className="dp-list">
        {rel.map((o) => {
          const k = kindOf(o);
          return (
            <li key={o.id}>
              <button type="button" className="dp-link" onClick={() => openDetail(o.id)}>
                <KindIcon kind={k.k} size={16} /><span className="sr-only">{k.label}: </span><span>{o.title}</span><IconRight size={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Trail({ it, trail }: { it: Item; trail: { at: string; action: string; actor: string; detail: Record<string, unknown> }[] }) {
  const { now } = useBoard();
  const a = useAgent(it.projectId);
  const rows: [string, string][] = [];
  rows.push([it.createdAt, it.createdBy === "martin" ? t("Zadal jsi ty") : t("Zadal {agent}", a)]);
  for (const e of trail) {
    const w = { "decision.answer": t("Odpověděl jsi"), "decision.takeback": t("Vzal jsi zpět"), "decision.claim": t("{Agent} převzal", a), "decision.done": t("{Agent} dokončil", a),
      "decision.reworded": t("{Agent} změnil znění", a), "martin-item.set": t("{Agent} změnil stav", a), "martin-item.update": t("{Agent} změnil stav", a),
      "martin-item.done": t("{Agent} dokončil", a), "todo.done": t("Hotovo"), "todo.open": t("Vráceno"), "todo.dropped": t("Zrušeno"), "todo.edit": t("Upravil jsi"),
      "event.done": t("Odškrtnuto"), "event.open": t("Vráceno"), "todo.status": t("Změna stavu"), "decision.status": t("Změna stavu") }[e.action];
    if (w && e.action !== "todo.add") rows.push([e.at, w]);
  }
  if (!trail.some((e) => e.action === "decision.answer") && it.answeredAt) rows.push([it.answeredAt, t("Odpověděl jsi")]);
  if (it.doneAt && !trail.some((e) => /done/.test(e.action))) rows.push([it.doneAt, it.status === "dropped" ? t("Staženo") : t("Hotovo")]);
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  return (
    <Section label={t("Průběh")}>
      <ol className="dp-trail">
        {rows.map(([at, w], i) => <li key={i}><span className="tnum">{stamp(at, now)}</span>{w}</li>)}
      </ol>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// A day and a plan area
// ---------------------------------------------------------------------------------------------------------------

function DayDetail({ day }: { day: string }) {
  const { items, active, route, today } = useBoard();
  const inProject = route.view === "project" ? active.find((p) => p.project.slug === route.slug) : null;
  const ids = new Set((inProject ? [inProject] : active).map((p) => p.project.id));
  const list = items.filter((i) => ids.has(i.projectId) && i.due === day && i.kind !== "log" && i.kind !== "plan" && i.kind !== "tile")
    .sort((a, b) => Number(!isOpen(a)) - Number(!isOpen(b)) || String(a.body.cas ?? "").localeCompare(String(b.body.cas ?? "")) || urgencyOf(a, today).rank - urgencyOf(b, today).rank);
  const rel = dayDiff(today, day);
  return (
    <Shell kicker={<span className="dp-kind">{rel === 0 ? t("Dnes") : rel === 1 ? t("Zítra") : rel === -1 ? t("Včera") : dateBig(day, null, today).rel}</span>}
           title={<span style={{ textTransform: "capitalize" }}>{dayLong(day, today)}</span>}>
      {list.length ? <ul className="rows dp-sec">{list.map((it) => <AnyRow key={it.id} it={it} showProject={!inProject} />)}</ul>
        : <p className="sub dp-sec">{t("Nic.")}</p>}
    </Shell>
  );
}

function PlanDetail({ code }: { code: string | null }) {
  const { active, route, today } = useBoard();
  const p = route.view === "project" ? active.find((x) => x.project.slug === route.slug) : null;
  if (!p) return <Shell kicker={null} title={t("Plán")}>{null}</Shell>;
  const area = code ? p.project.areas.find((a) => a.code === code) : null;
  const plan = planOf(p.items.find((i) => i.kind === "plan" && (i.area ?? null) === code && i.status !== "dropped"));
  const todos = sortTodos(p.items.filter((i) => i.kind === "todo" && (i.area ?? null) === code), today);
  const defs = metricDefs(p.metrics).filter((d) => currentValue(p.metrics, d.key, code ?? "") !== null).slice(0, 4);
  return (
    <Shell kicker={<span className="dp-proj"><ProjectMark project={p.project} size={18} />{p.project.name} · {t("Plán")}</span>}
           title={<span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>{area && <AreaMark area={area.code} flag={area.flag} label={area.label} />}{plan.title || area?.label || t("Celý projekt")}</span>}>
      {plan.stav && <p className={`dp-status ${planLive(plan.stav) ? "st-done" : "st-open"}`}><span className="dot" />{plan.stav}</p>}
      <PlanProgress done={plan.hotovo.length} open={todos.open.length} />
      {plan.milnik && (
        <Section label={t("Další krok")}>
          <p className="dp-text" style={{ fontWeight: 600 }}>{czTypo(plan.milnik)}</p>
          {plan.milnikDatum && <DateBlock day={plan.milnikDatum} cas={null} />}
        </Section>
      )}
      {defs.length > 0 && (
        <div className="dp-summary dp-sec">
          {defs.map((d) => {
            const cur = currentValue(p.metrics, d.key, code ?? "");
            const s = code ? findSeries(p.series, d.key, code) : totalSeries(p.series, d.key);
            const d7 = changeOver(s, cur, today, 7);
            return (
              <div key={d.key}>
                <dt>{d.label}</dt>
                <dd>{cur === null ? "—" : num(cur)}</dd>
                <span className="note">{d7 === null ? "" : t("{change} za 7 dní", { change: signed(d7) })}</span>
                <Sparkline values={sparkValues(s, today, 30)} width={90} height={22} />
              </div>
            );
          })}
        </div>
      )}
      {plan.poznamka && <p className="dp-text dp-sec">{czTypo(plan.poznamka)}</p>}
      <Section label={`${t("Zbývá")}${todos.open.length ? ` · ${todos.open.length}` : ""}`}>
        {todos.open.length > 0 && <ul className="rows">{todos.open.map((it) => <TodoRow key={it.id} it={it} hideArea />)}</ul>}
        <div style={{ marginTop: 8 }}><AddTodo project={p.project} owner="martin" area={code} /></div>
      </Section>
      {plan.hotovo.length > 0 && (
        <Section label={`${t("Hotovo")} · ${plan.hotovo.length}`}>
          <ul className="done-list">{plan.hotovo.map((h, i) => <li key={i}><span aria-hidden className="done-mark" />{czTypo(h)}</li>)}</ul>
        </Section>
      )}
    </Shell>
  );
}

/** Segmented bar: done points of the plan vs open todos of the area. */
export function PlanProgress({ done, open, compact }: { done: number; open: number; compact?: boolean }) {
  const total = done + open;
  if (!total) return null;
  return (
    <div className={`progress${compact ? " compact" : ""}`} role="img" aria-label={t("Hotovo {done}, zbývá {open}", { done, open })}>
      <div className="bar">
        {done > 0 && <span className="seg-done" style={{ flex: done }} />}
        {open > 0 && <span className="seg-open" style={{ flex: open }} />}
      </div>
      <span className="pnum"><b>{done}</b> {t("hotovo")} · <b>{open}</b> {t("zbývá")}</span>
    </div>
  );
}

export { Check, pragueDay, pragueTime };
