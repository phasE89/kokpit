"use client";
/**
 * How the work on what Martin wrote is going (zakladatel 4. 12. 2026: "pod zprávou kliknout a ukázalo by se, co se
 * zrovna dělá, kolik je zhruba procent hotový"). Reported by the session (POST /api/v1/progress, migration 016),
 * brought by the board's 15 s poll.
 *  - WorkLines: under Martin's message, one quiet line per piece of work — a ring (state by shape, filled by the
 *    percentage) + the sentence + "40 %"; a tap unfolds the steps and when it last changed. Done ones fold into
 *    "✓ hotovo" after an hour. Fixed height per line: an update never moves the list.
 *  - WorkNow: one slim strip above the field in Zprávy — what is being done right now across the messages, newest change
 *    first. The percentage is always there; a running one quiet for half an hour says how long ago it last reported
 *    in the small grey line of the time (zakladatel 10. 12. 2026: never a warning in the percentage's place).
 */
import { useEffect, useRef, useState } from "react";
import { useBoard } from "./state";
import { IconChevron, IconClose, IconDone, IconRight } from "../Icons";
import { STAV_LABEL, activeList, foldedDone, isActive, pctOf, silentMin, type Progress } from "@/lib/progress";
import { ago, pragueTime, pragueDay, dayHeading } from "@/lib/time";
import { t } from "@/lib/i18n";

/** The state by shape: hollow (queued), a ring filling with the percentage (doing), amber "!" (waits on you),
 *  green tick (done), grey dash (put aside). */
export function Ring({ p, size = 16 }: { p: Progress; size?: number }) {
  const pct = pctOf(p);
  const r = 6, c = 2 * Math.PI * r;
  return (
    <svg className={`wk-ring s-${p.stav}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {p.stav === "hotovo" ? (
        <><circle cx="8" cy="8" r="7" className="wk-fill" /><path d="M4.8 8.3l2.1 2.1 4.3-4.5" className="wk-mark" /></>
      ) : p.stav === "ceka-na-tebe" ? (
        <><circle cx="8" cy="8" r="7" className="wk-fill" /><path d="M8 4.4v4.4M8 11.3v.2" className="wk-mark" /></>
      ) : p.stav === "odlozeno" ? (
        <><circle cx="8" cy="8" r={r} className="wk-track" /><path d="M5 8h6" className="wk-mark" /></>
      ) : p.stav === "ceka" ? (
        // queued: a still ring with a pause mark (a dashed ring looked like a spinner — zakladatel 7. 12. 2026)
        <><circle cx="8" cy="8" r={r} className="wk-track" /><path d="M6.6 5.6v4.8M9.4 5.6v4.8" className="wk-mark wk-pause" /></>
      ) : (
        <>
          <circle cx="8" cy="8" r={r} className="wk-track" />
          {p.stav === "dela" && <circle cx="8" cy="8" r={r} className="wk-arc" strokeDasharray={`${(c * Math.max(pct ?? 12, 6)) / 100} ${c}`} transform="rotate(-90 8 8)" />}
        </>
      )}
    </svg>
  );
}

function when(iso: string, today: string) {
  const d = pragueDay(iso);
  return d === today ? pragueTime(iso) : `${dayHeading(d, today)} ${pragueTime(iso)}`;
}

function Line({ p }: { p: Progress }) {
  const { today } = useBoard();
  const [open, setOpen] = useState(false);
  const pct = pctOf(p);
  const id = `wk-${p.id}`;
  return (
    <li className={`wk-line s-${p.stav}${open ? " open" : ""}`}>
      <button type="button" className="wk-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}
              aria-label={`${t(STAV_LABEL[p.stav])}: ${p.veta}${pct !== null && p.stav !== "hotovo" ? `, ${t("asi {pct} %", { pct })}` : ""}`}>
        <Ring p={p} />
        <span className="wk-veta">{p.veta}</span>
        {pct !== null && p.stav !== "hotovo" ? <span className="wk-pct tnum">{pct} %</span> : null}
        <IconChevron size={13} className="wk-chev" />
      </button>
      {open && (
        <div className="wk-more" id={id}>
          {p.kroky.length > 0 && (
            <ol className="wk-steps">
              {p.kroky.map((k, i) => {
                const now = !k.hotovo && p.stav === "dela" && p.kroky.findIndex((x) => !x.hotovo) === i;
                return (
                  <li key={k.nazev} className={k.hotovo ? "done" : now ? "now" : undefined}>
                    <span aria-hidden="true">{k.hotovo ? "✓" : now ? "◐" : "○"}</span> {k.nazev}
                    {k.hotovo ? <span className="sr-only"> ({t("hotovo")})</span> : now ? <span className="sr-only"> ({t("právě")})</span> : null}
                  </li>
                );
              })}
            </ol>
          )}
          <p className="wk-when">{t(STAV_LABEL[p.stav])} · {t("změněno {when}", { when: when(p.updatedAt, today) })}</p>
        </div>
      )}
    </li>
  );
}

/** Under one of Martin's messages: its pieces of work (nothing when none was reported). */
export function WorkLines({ itemId }: { itemId: string }) {
  const { progress, now } = useBoard();
  const [unfold, setUnfold] = useState(false);
  const rows = (progress ?? []).filter((p) => p.itemId === itemId).sort((a, b) => a.slot.localeCompare(b.slot, "cs", { numeric: true }));
  if (!rows.length) return null;
  if (!unfold && rows.every((p) => foldedDone(p, now))) {
    return (
      <button type="button" className="wk-done" onClick={() => setUnfold(true)} aria-label={t("Hotovo — ukázat podrobnosti")}>
        ✓ {t("hotovo")}{rows.length > 1 ? ` (${rows.length})` : ""}
      </button>
    );
  }
  return <ul className="wk-lines" aria-label={t("Jak to jde")}>{rows.map((p) => <Line key={p.id} p={p} />)}</ul>;
}

/**
 * In the field's button row in Zprávy (zakladatel 5. 12. 2026: "Právě se dělá je trochu rušivý — místo pruhu kolečko a
 * po kliknutí se teprve zobrazí rozbalený task tracker"): a small ring button, only while something runs; a tap opens
 * the tracker above it — every running piece of work with its sentence, percentage and steps; a row goes to its
 * message. A small amber dot on the button when a running one has been quiet for half an hour.
 */
export function WorkNow({ pid }: { pid: string }) {
  const { progress, now } = useBoard();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const mine = (progress ?? []).filter((p) => p.projectId === pid);
  const list = activeList(mine);
  // three groups (zakladatel 7. 12. 2026): what waits on Martin apart from what runs, then what is queued
  const waiting = list.filter((p) => p.stav === "ceka-na-tebe");
  const running = list.filter((p) => p.stav === "dela");
  const queued = list.filter((p) => p.stav === "ceka");
  // finished in the last day: under "Nedávno hotovo" in the panel (the thread itself shows no progress — zakladatel 5. 12.)
  const recent = mine.filter((p) => !isActive(p) && Date.parse(now) - Date.parse(p.updatedAt) < 86_400_000)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // outside, or on the dim layer (the wrapper's own ::before on a phone) = close
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node) || e.target === wrap.current) setOpen(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onDown); };
  }, [open]);
  // the button is there while something runs or waits, or finished within two hours (then the panel says how it ended)
  const fresh = recent.filter((p) => Date.parse(now) - Date.parse(p.updatedAt) < 7_200_000);
  if (!list.length && !fresh.length) return null;
  // the button shows the ring of what is being done; waiting on you = an amber dot
  const top = running[0] ?? waiting[0] ?? queued[0] ?? fresh[0];
  const go = (p: Progress) => {
    const el = document.getElementById(`m-${p.itemId}`);
    if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
    setOpen(false);
  };
  const label = [t("Právě se dělá: {n}", { n: running.length }), waiting.length ? t("čeká na tebe {n}", { n: waiting.length }) : "", queued.length ? t("ve frontě {n}", { n: queued.length }) : "",
    fresh.length ? t("nedávno hotovo {n}", { n: fresh.length }) : ""].filter(Boolean).join(", ");
  return (
    <span className={`wk-now${open ? " open" : ""}`} ref={wrap}>
      <button type="button" className="btn btn-o wk-now-btn" aria-expanded={open} aria-controls="wk-now-pop" onClick={() => setOpen((v) => !v)}
              aria-label={label} title={t("Právě se dělá")}>
        <Ring p={top} size={20} />
        {running.length > 1 && <span className="wk-now-n tnum" aria-hidden="true">{running.length}</span>}
        {waiting.length > 0 && <span className="wk-now-quiet" aria-hidden="true" />}
      </button>
      {open && (
        <div className="wk-now-pop" id="wk-now-pop" role="dialog" aria-label={t("Právě se dělá")}>
          <div className="wk-now-top">
            <p className="wk-now-head">{t("Právě se dělá")}{running.length ? <> · <span className="tnum">{running.length}</span></> : null}</p>
            <button type="button" className="icon-btn wk-now-x" aria-label={t("Zavřít")} onClick={() => setOpen(false)}><IconClose size={18} /></button>
          </div>
          {waiting.length > 0 && (
            <>
              <p className="wk-now-head wait">{t("Čeká na tebe")} · <span className="tnum">{waiting.length}</span></p>
              <ul className="wk-now-list wait">{waiting.map((p) => <NowRow key={p.id} p={p} go={go} />)}</ul>
            </>
          )}
          {running.length > 0 ? <ul className="wk-now-list run">{running.map((p) => <NowRow key={p.id} p={p} go={go} />)}</ul> : <p className="wk-now-none">{t("Nic neběží.")}</p>}
          {queued.length > 0 && (
            <>
              <p className="wk-now-head">{t("Ve frontě")}</p>
              <ul className="wk-now-list queued">{queued.map((p) => <NowRow key={p.id} p={p} go={go} />)}</ul>
            </>
          )}
          {recent.length > 0 && (
            <>
              <p className="wk-now-head">{t("Nedávno hotovo")}</p>
              <ul className="wk-now-list done">{recent.slice(0, 6).map((p) => <NowRow key={p.id} p={p} go={go} />)}</ul>
            </>
          )}
        </div>
      )}
    </span>
  );
}

/**
 * One piece of work (zakladatel 7. 12. 2026): its NAME in bold (sent with --nazev, or made from the message — workName),
 * under it the sentence of what is being done now, percentage and time on the right; a tap unfolds the steps and the
 * message it came from (a tap on that goes to the message).
 */
function NowRow({ p, go }: { p: Progress; go: (p: Progress) => void }) {
  const { now, today, closeWaiting, errors } = useBoard();
  const [open, setOpen] = useState(false);
  const pct = pctOf(p), q = silentMin(p, now);
  const id = `wk-row-${p.id}`;
  // waits on Martin: "Vyřízeno" settles it by hand (it also settles itself when he writes in the project)
  const waits = p.stav === "ceka-na-tebe";
  const err = errors[`wk-${p.id}`];
  return (
    <li className={[open ? "open" : "", waits ? "wk-can-close" : ""].filter(Boolean).join(" ") || undefined}>
      <button type="button" className="wk-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <Ring p={p} />
        <span className="wk-now-txt">
          <span className="wk-name">{p.nazev}</span>
          <span className="wk-sub">{p.veta}</span>
        </span>
        <span className="wk-now-end">
          {pct !== null && p.stav !== "hotovo" ? <span className="wk-pct tnum">{pct} %</span> : null}
          <span className="wk-when">{q ? ago(p.updatedAt, now) : when(p.updatedAt, today)}</span>
        </span>
        <IconChevron size={16} className="wk-now-go" />
      </button>
      {waits && (
        <button type="button" className="btn btn-o wk-close" onClick={() => closeWaiting(p)} aria-label={t("Vyřízeno: {name}", { name: p.nazev })}>
          <IconDone size={15} />{t("Vyřízeno")}
        </button>
      )}
      {err && <p className="err wk-close-err" role="alert">{err}</p>}
      {open && (
        <div className="wk-row-more" id={id}>
          {p.kroky.length > 0 && (
            <span className="wk-steps-row">
              {p.kroky.map((k, i) => {
                const cur = !k.hotovo && p.stav === "dela" && p.kroky.findIndex((x) => !x.hotovo) === i;
                return <span key={k.nazev} className={k.hotovo ? "done" : cur ? "now" : undefined}><i aria-hidden="true">{k.hotovo ? "✓" : cur ? "◐" : "○"}</i>{k.nazev}</span>;
              })}
            </span>
          )}
          <button type="button" className="wk-src" onClick={() => go(p)}><span className="sr-only">{t("Ke zprávě:")} </span><q>{p.itemTitle}</q><IconRight size={14} /></button>
        </div>
      )}
    </li>
  );
}
