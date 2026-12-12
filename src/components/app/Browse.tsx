"use client";
/**
 * "Projít návrhy": the backlog full screen, one idea per screen, like stories. Most of the screen is the image (full
 * size, contain); swipe left/right, arrow keys or the screen edges = next / previous image, after the last image the
 * next idea. Thin segments at the top = images of this idea, "3 / 25" = ideas. Below a narrow bar: title, score,
 * effort, value sentence and Udělat · Později · Nedělat (same rules as the detail); after an answer a short
 * confirmation and the next idea. The title (or "i") slides up the details. Double tap / pinch zooms; while zoomed a
 * swipe pans the image. Swipe down, ×, Esc or Back closes. Address: ?projit=<key>, one group only: &skupina=<grp>.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { detailKey, useBoard } from "./state";
import { RichText, ScoreRing } from "./Ideas";
import { IconChevron, IconClose } from "../Icons";
import { ideaOf, ideaOptions, ideaState, ideaStateLabel, type Idea, type Item } from "@/lib/model";
import { draftKey } from "@/lib/draft";
import { useDraft } from "./useDraft";
import { ProjectMsgSettings, useMsgSettings } from "./MsgSettings";
import { czTypo } from "@/lib/text";
import { t } from "@/lib/i18n";

const keyOf = (it: Item) => it.key ?? it.id;

/** Opens the mode at an idea (pushes ?projit=<key>; Back closes it). */
export function openBrowse(it: Item, group?: string | null) {
  const depth = Number((window.history.state as { kd?: number } | null)?.kd ?? 0);
  window.history.pushState({ kd: depth + 1 }, "", browseUrl(it, group ?? null));
}
const browseUrl = (it: Item, group: string | null) =>
  `${window.location.pathname}?projit=${encodeURIComponent(keyOf(it))}${group ? `&skupina=${encodeURIComponent(group)}` : ""}`;
function closeBrowse() {
  const depth = Number((window.history.state as { kd?: number } | null)?.kd ?? 0);
  if (depth > 0) window.history.go(-depth);
  else window.history.replaceState(null, "", window.location.pathname);
}

export function Browse({ all, list, startKey, group = null }: { all: Item[]; list: Item[]; startKey: string; group?: string | null }) {
  const { answerIdea, errors, full, loadFull } = useBoard();
  // every idea here is of one project (the Návrhy tab): its message settings go with Udělat
  const { settings } = useMsgSettings(all[0]?.projectId ?? "");
  const noteField = useRef<HTMLTextAreaElement>(null);
  // The order is frozen when the mode opens: answering Nedělat must not pull the idea out from under the finger.
  const [order] = useState<string[]>(() => {
    const src = list.some((i) => keyOf(i) === startKey) ? list : all;
    return src.map((i) => i.id);
  });
  const [pos, setPos] = useState(() => ({ idea: Math.max(0, order.findIndex((id) => keyOf(all.find((i) => i.id === id)!) === startKey)), img: 0 }));
  const [zoom, setZoom] = useState(false);
  const [info, setInfo] = useState(false);
  const [toast, setToast] = useState<{ label: string; idea: number } | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; n: number; t: number } | null>(null);
  const lastTap = useRef(0);

  const byId = new Map(all.map((i) => [i.id, i]));
  const items = order.map((id) => byId.get(id)).filter((i): i is Item => !!i);
  const end = pos.idea >= items.length;
  const it = end ? null : items[pos.idea];
  const d = it ? ideaOf(it) : null;
  const imgs = d?.obrazky ?? [];
  const slides = Math.max(1, imgs.length);
  const fk = it ? detailKey(it) : "";
  // the note draft is the one of the detail (same key), so a half-written note survives either way
  const { text: note, setText: setNote, clear: clearNote } = useDraft(draftKey(it?.projectId ?? "", "navrh", it ? keyOf(it) : ""));
  const noteRef = useRef("");
  noteRef.current = note;
  const got = it ? full[fk] : undefined;
  const fullD = got && got !== "error" ? ideaOf(got.item) : null;

  useEffect(() => {
    ref.current?.showModal();
    return () => { if (timer.current) window.clearTimeout(timer.current); if (toastTimer.current) window.clearTimeout(toastTimer.current); };
  }, []);
  // the address follows the idea (replace: Back still closes the whole mode)
  useEffect(() => {
    if (!it) return;
    const url = browseUrl(it, group);
    // only our own state ({kd}): passing Next's history state back would hide the change from its router, and the
    // next server refresh (after an answer) would put the old address back and remount the mode
    const kd = Number((window.history.state as { kd?: number } | null)?.kd ?? 0);
    if (window.location.pathname + window.location.search !== url) window.history.replaceState({ kd }, "", url);
  }, [it, group]);
  // the next two images load ahead, so paging is instant
  useEffect(() => {
    const ahead: string[] = [];
    for (let i = pos.idea, j = pos.img + 1; i < items.length && ahead.length < 2; i++, j = 0) {
      const o = ideaOf(items[i]).obrazky;
      for (; j < o.length && ahead.length < 2; j++) ahead.push(o[j].asset);
    }
    for (const a of ahead) { const im = new Image(); im.decoding = "async"; im.src = `/media/asset/${a}`; }
  }, [pos, items]);
  useEffect(() => { if (info && it) loadFull(it); }, [info, it, loadFull]);

  const move = (by: 1 | -1) => {
    setZoom(false);
    setToast(null);
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    setPos((p) => {
      if (by === 1) {
        if (p.idea >= items.length) return p;
        const n = Math.max(1, ideaOf(items[p.idea]).obrazky.length);
        return p.img < n - 1 ? { idea: p.idea, img: p.img + 1 } : { idea: p.idea + 1, img: 0 };
      }
      if (p.img > 0) return { idea: p.idea, img: p.img - 1 };
      if (p.idea === 0) return p;
      const prev = Math.max(1, ideaOf(items[p.idea - 1]).obrazky.length);
      return { idea: p.idea - 1, img: prev - 1 };
    });
  };
  const toIdea = (i: number) => { setZoom(false); setInfo(false); setToast(null); setPos({ idea: i, img: 0 }); };

  const answer = async (id: string) => {
    if (!it || it.pending) return;
    if (it.answer === id) { await answerIdea(it, null, null); return; } // same button again = take back (as in the detail)
    const here = pos.idea;
    const note = noteRef.current.trim() || null;
    const ok = await answerIdea(it, id, note, settings);
    if (!ok) return;
    noteRef.current = "";
    clearNote();
    setNoteOpen(false);
    setToast({ label: t(ideaOptions(d?.volby).find((o) => o.id === id)?.label ?? id), idea: here });
    if (timer.current) window.clearTimeout(timer.current);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    // the next idea after a moment; the confirmation with "Zpět" stays a little longer, over the next idea
    timer.current = window.setTimeout(() => { timer.current = null; setZoom(false); setInfo(false); setPos((p) => (p.idea === here ? { idea: here + 1, img: 0 } : p)); }, 800);
    toastTimer.current = window.setTimeout(() => { toastTimer.current = null; setToast(null); }, 3500);
  };

  const zoomAt = (clientX: number, clientY: number) => {
    const s = stage.current;
    if (!s) return;
    if (zoom) { setZoom(false); return; }
    const r = s.getBoundingClientRect();
    const fx = (clientX - r.left) / r.width, fy = (clientY - r.top) / r.height;
    setZoom(true);
    requestAnimationFrame(() => { s.scrollLeft = fx * (s.scrollWidth - s.clientWidth); s.scrollTop = fy * (s.scrollHeight - s.clientHeight); });
  };
  const pinched = () => (window.visualViewport?.scale ?? 1) > 1.05;

  const canAnswer = !!it && (it.status === "open" || it.status === "answered");
  // keys on the document, not the dialog: a pressed button that disappears (the "Zpět" of the confirmation) leaves
  // the focus on <body>, and the keys must still work
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
    else if (canAnswer && ["1", "2", "3"].includes(e.key)) { e.preventDefault(); void answer(ideaOptions(null)[Number(e.key) - 1].id); }
    else if (e.key === "i" && it) setInfo((v) => !v);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey.current(e);
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, []);
  const st = it ? ideaState(it) : "open";
  return createPortal(
    <dialog ref={ref} className="browse" aria-label={t("Projít návrhy")} aria-roledescription={t("prohlížení návrhů")}
            onCancel={(e) => { e.preventDefault(); if (info) setInfo(false); else closeBrowse(); }}
            >
      <div className="br-top">
        <div className="br-segs" aria-hidden="true">
          {Array.from({ length: end ? 1 : slides }, (_, i) => <span key={i} className={i < pos.img ? "past" : i === pos.img ? "on" : ""} />)}
        </div>
        <div className="br-head">
          <span className="br-count tnum" aria-live="polite">{end ? `${items.length} / ${items.length}` : `${pos.idea + 1} / ${items.length}`}</span>
          {it?.grp && <span className="br-grp">{it.grp}</span>}
          <button type="button" className="icon-btn br-close" onClick={closeBrowse} aria-label={t("Zavřít procházení")} autoFocus><IconClose size={22} /></button>
        </div>
      </div>

      <div ref={stage} className={`br-stage${zoom ? " zoom" : ""}`}
           onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, n: e.touches.length, t: Date.now() }; }}
           onTouchEnd={(e) => {
             const s = touch.current; touch.current = null;
             if (!s || s.n > 1 || zoom || pinched()) return;
             const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
             if (Math.abs(dx) > 45 && Math.abs(dx) > 1.4 * Math.abs(dy)) move(dx < 0 ? 1 : -1);
             else if (dy > 90 && dy > 1.6 * Math.abs(dx)) closeBrowse();
           }}>
        {end ? (
          <div className="br-card br-end">
            <p className="br-big">{t("Prošel jsi všech {n}.", { n: items.length })}</p>
            <div className="br-endbtns">
              <button type="button" className="btn btn-p" onClick={closeBrowse}>{t("Zavřít")}</button>
              <button type="button" className="btn btn-o" onClick={() => toIdea(0)}>{t("Znovu od začátku")}</button>
            </div>
          </div>
        ) : imgs.length ? (
          // eslint-disable-next-line @next/next/no-img-element -- private route, full size
          <img key={imgs[pos.img].asset} src={`/media/asset/${imgs[pos.img].asset}`} alt={imgs[pos.img].popis || it!.title}
               onClick={(e) => {
                 // double tap / double click zooms; a single tap on the outer quarter of the screen pages
                 const now = Date.now();
                 if (now - lastTap.current < 300) { lastTap.current = 0; zoomAt(e.clientX, e.clientY); return; }
                 lastTap.current = now;
               }} />
        ) : (
          <TextCard it={it!} light={d!} full={fullD} />
        )}
        {!end && !zoom && <button type="button" className="br-edge prev" aria-label={t("Předchozí")} tabIndex={-1} disabled={pos.idea === 0 && pos.img === 0} onClick={() => move(-1)}><IconChevron size={28} /></button>}
        {!end && !zoom && <button type="button" className="br-edge next" aria-label={t("Další")} tabIndex={-1} onClick={() => move(1)}><IconChevron size={28} /></button>}
        {imgs[pos.img]?.popis && !end && <span className="br-cap">{imgs[pos.img].popis}</span>}
      </div>

      {it && d && (
        <div className="br-bar">
          {toast && (
            <div className="br-toast" role="status">
              <span>{t("Uloženo:")} <b>{toast.label}</b></span>
              <button type="button" className="btn btn-t btn-sm" onClick={() => toIdea(toast.idea)}>{t("Zpět")}</button>
            </div>
          )}
          <button type="button" className="br-title" onClick={() => setInfo(true)} aria-haspopup="dialog" aria-expanded={info}>
            <ScoreRing score={d.skore} size={40} />
            <span className="br-tt">
              <b>{czTypo(it.title)}</b>
              {d.prinos && <span>{czTypo(d.prinos)}</span>}
            </span>
            {d.pracnost && <span className="ic-effort">{d.pracnost}</span>}
            {d.stitek && <span className="ic-stitek">{d.stitek}</span>}
            <span className="br-i" aria-hidden="true">i</span>
          </button>
          {canAnswer ? (
            <div className="br-ans" role="group" aria-label={t("Tvoje volba")}>
              {ideaOptions(d.volby).map((o, i) => (
                <button key={o.id} type="button" disabled={it.pending} aria-pressed={it.answer === o.id} className={`br-a a-${o.id}`}
                        aria-keyshortcuts={String(i + 1)} onClick={() => void answer(o.id)}>{t(o.label)}</button>
              ))}
            </div>
          ) : (
            <p className="br-state">{t(ideaStateLabel(st, d.volby))}{it.result ? ` · ${it.result}` : ""}</p>
          )}
          {canAnswer && (
            <div className="br-tools">
              {noteOpen || note
                ? <textarea ref={noteField} className="field br-note" rows={2} maxLength={2000} value={note} aria-label={t("Poznámka k volbě")} onChange={(e) => setNote(e.target.value)} />
                : <button type="button" className="btn btn-t btn-sm br-note-btn" onClick={() => setNoteOpen(true)}>{t("+ poznámka")}</button>}
              <ProjectMsgSettings pid={it.projectId} field={noteField} />
            </div>
          )}
          {errors[it.id] && <p className="err" role="alert">{errors[it.id]}</p>}
        </div>
      )}

      {info && it && d && (
        <div className="br-sheet" role="dialog" aria-label={t("Podrobnosti: {title}", { title: it.title })}>
          <div className="br-sheet-head">
            <b>{czTypo(it.title)}</b>
            <button type="button" className="icon-btn" onClick={() => setInfo(false)} aria-label={t("Zavřít podrobnosti")}><IconClose size={20} /></button>
          </div>
          {got === "error" && <p className="err">{t("Podrobnosti se nepodařilo načíst.")}</p>}
          {!got && <div className="skeleton" style={{ height: 120 }} />}
          {fullD && (
            <>
              {fullD.cisla.length > 0 && <dl className="dp-summary">{fullD.cisla.map((c, i) => <div key={i}><dt>{c.label}</dt><dd>{c.value}</dd>{c.note && <span className="note">{c.note}</span>}</div>)}</dl>}
              {fullD.metrika && <p className="br-metric"><span>{fullD.metrika.label}</span><b>{fullD.metrika.ted} → {fullD.metrika.cil}</b></p>}
              {fullD.stavPoznamka && <p className="dp-text idea-note">{czTypo(fullD.stavPoznamka)}</p>}
              {fullD.oddily.map((o, i) => (
                <details key={i} className="idea-sec" open={i === 0}>
                  <summary>{o.nadpis}<IconChevron size={14} /></summary>
                  <div className="dp-text-rich"><RichText text={o.text} /></div>
                </details>
              ))}
            </>
          )}
        </div>
      )}
    </dialog>,
    document.body,
  );
}

/** An idea without an image: the value sentence, up to three numbers and the metric (loads the full item). */
function TextCard({ it, light, full }: { it: Item; light: Idea; full: Idea | null }) {
  const { loadFull } = useBoard();
  useEffect(() => { loadFull(it); }, [it, loadFull]);
  const d = full ?? light;
  return (
    <div className="br-card">
      {d.prinos && <p className="br-big">{czTypo(d.prinos)}</p>}
      {d.cisla.length > 0 && <dl className="br-nums">{d.cisla.slice(0, 3).map((c, i) => <div key={i}><dt>{c.label}</dt><dd>{c.value}</dd></div>)}</dl>}
      {d.metrika && <p className="br-metric"><span>{d.metrika.label}</span><b>{d.metrika.ted} → {d.metrika.cil}</b></p>}
    </div>
  );
}
