"use client";
/**
 * Termíny as a calendar (zakladatel 4. 12. 2026: "proč nemůžeme procházet dny klikáním do kalendáře? proč tam nevidíme
 * reminder maily? proč jsou odškrtnuté defaultně sbalené?").
 *  - A month grid; a day is picked by a tap; every day shows what it holds by shape: a dot for a termín (red when late,
 *    amber today), a tick for one done that day, a small envelope bar for mass mails sent (from the tiles of the group
 *    "Maily", e.g. Připomínky oddílům — mailDaysAction). Arrows by month, "Dnes".
 *  - The picked day below the grid (phone) / beside it (computer): its termíny, what was done, the mails with counts.
 *  - The list: Po termínu · Dnes · Tento týden · then by weeks; the done ones open while there are few of them (fold
 *    when the open ones outnumber them or more than five), today's done always in sight.
 * Phone: the whole month too, in compact rows (zakladatel 5. 12. 2026: the one-week strip hid most of the month).
 */
import { useEffect, useMemo, useState } from "react";
import { useBoard } from "./state";
import { EventRow } from "./Rows";
import { Empty } from "./common";
import { IconChevron, IconMail, IconRight } from "../Icons";
import { mailDaysAction } from "@/app/actions";
import { dayMonthShort, foldDone, monthGrid, monthOf, shiftMonth, weekStart, type MailDay } from "@/lib/calendar";
import { locale, t, tk, tn } from "@/lib/i18n";
import { isOpen, sortEvents, type Item, type ProjectData } from "@/lib/model";
import { dayDiff, dayHeading, plusDays, pragueDay } from "@/lib/time";

const DOW = [tk("po"), tk("út"), tk("st"), tk("čt"), tk("pá"), tk("so"), tk("ne")];
const mailCache = new Map<string, Record<string, MailDay[]>>();
const monthName = (month: string) =>
  new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

export function Terminy({ p }: { p: ProjectData }) {
  const { today } = useBoard();
  const pid = p.project.id;
  const [sel, setSel] = useState(today);
  const [month, setMonth] = useState(monthOf(today));
  const [mails, setMails] = useState<Record<string, MailDay[]>>(() => mailCache.get(pid) ?? {});
  useEffect(() => {
    let off = false;
    void mailDaysAction(pid).then((r) => { if (!off && r.ok) { mailCache.set(pid, r.days); setMails(r.days); } });
    return () => { off = true; };
  }, [pid]);

  const { open, done } = sortEvents(p.items);
  const byDue = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of [...open, ...done]) if (i.due) m.set(i.due, [...(m.get(i.due) ?? []), i]);
    return m;
  }, [open, done]);
  // done that day (whatever kind: termíny, tasks, decisions) — by the day they were closed
  const doneOn = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of p.items) if (i.status === "done" && i.doneAt && i.kind !== "log" && i.kind !== "msg") {
      const d = pragueDay(i.doneAt);
      m.set(d, [...(m.get(d) ?? []), i]);
    }
    return m;
  }, [p.items]);

  if (!open.length && !done.length && !Object.keys(mails).length) return <Empty title={t("Žádné termíny.")} />;

  const pick = (d: string) => { setSel(d); if (monthOf(d) !== month) setMonth(monthOf(d)); };
  const grid = monthGrid(month);

  const cell = (d: string, inMonth: boolean) => {
    const due = byDue.get(d) ?? [];
    const openDue = due.filter(isOpen);
    const late = openDue.length > 0 && d < today;
    const nDone = (doneOn.get(d) ?? []).length;
    const m = mails[d] ?? [];
    const sent = m.filter((x) => !x.plan).reduce((s, x) => s + x.value, 0);
    const planned = m.filter((x) => x.plan).reduce((s, x) => s + x.value, 0);
    const parts = [
      openDue.length ? (late ? tn(openDue.length, "{n} termín po termínu|{n} termíny po termínu") : tn(openDue.length, "{n} termín|{n} termíny")) : null,
      nDone ? t("{n} hotovo", { n: nDone }) : null,
      sent ? tn(sent, "rozesláno {n} mailů") : planned ? tn(planned, "v plánu {n} mailů") : null,
    ].filter(Boolean);
    return (
      <button key={d} type="button" role="gridcell" aria-selected={d === sel}
              className={`cal-day${inMonth ? "" : " out"}${d === today ? " today" : ""}${d === sel ? " sel" : ""}${d < today ? " past" : ""}`}
              aria-label={`${dayHeading(d, today)}${parts.length ? `: ${parts.join(", ")}` : ""}`} onClick={() => pick(d)}>
        <span className="cal-n">{Number(d.slice(8))}</span>
        <span className="cal-marks" aria-hidden="true">
          {openDue.length > 0 && <span className={`cal-dot${late ? " late" : d === today ? " now" : ""}`} />}
          {nDone > 0 && <span className="cal-tick">✓</span>}
          {(sent > 0 || planned > 0) && <span className={`cal-mail${sent ? "" : " plan"}`}><IconMail size={12} /></span>}
        </span>
      </button>
    );
  };

  // the list: late, today, this week, then by weeks
  // today picked: its termíny are in the day view right above — the list does not repeat them
  const groups = listGroups(open, today).filter((g) => !(sel === today && g.key === "today"));
  const fold = foldDone(open.length, done.length);
  const doneToday = done.filter((i) => i.doneAt && pragueDay(i.doneAt) === today);
  const doneRest = done.filter((i) => !doneToday.includes(i));

  return (
    <div className="cal-wrap">
      <section className="cal" aria-label={t("Kalendář")}>
        <div className="cal-head">
          <button type="button" className="icon-btn cal-prev" aria-label={t("Předchozí měsíc")} onClick={() => setMonth(shiftMonth(month, -1))}><IconRight size={18} /></button>
          <h2 className="cal-month">{monthName(month)}</h2>
          <button type="button" className="icon-btn" aria-label={t("Další měsíc")} onClick={() => setMonth(shiftMonth(month, 1))}><IconRight size={18} /></button>
          {!(sel === today && month === monthOf(today)) && <button type="button" className="btn btn-sm cal-today" onClick={() => pick(today)}>{t("Dnes")}</button>}
        </div>
        <div className="cal-grid cal-month-grid" role="grid" aria-label={monthName(month)}>
          {DOW.map((d) => <span key={d} className="cal-dow" aria-hidden="true">{t(d)}</span>)}
          {grid.map((d) => cell(d, monthOf(d) === month))}
        </div>
      </section>
      <section className="cal-dayview" aria-live="polite" aria-label={t("Den {day}", { day: dayHeading(sel, today) })}>
        <h2 className="glabel">{dayHeading(sel, today)}</h2>
        <DayView day={sel} due={byDue.get(sel) ?? []} done={doneOn.get(sel) ?? []} mails={mails[sel] ?? []} />
      </section>
      <section className="cal-list" aria-label={t("Seznam termínů")}>
        {groups.length ? (
          <div className="groups">
            {groups.map((g) => (
              <section key={g.key} aria-label={g.label}>
                <h2 className={`glabel${g.hot ? " hot" : ""}`}>{g.label}</h2>
                <ul className="rows">{g.items.map((it) => <EventRow key={it.id} it={it} group={g.key === "late" ? "late" : g.key === "today" ? "today" : undefined} />)}</ul>
              </section>
            ))}
          </div>
        ) : <p className="sub">{t("Nic dalšího v plánu.")}</p>}
        {doneToday.length > 0 && (
          <section aria-label={t("Dnes hotovo")} style={{ marginTop: 14 }}>
            <h2 className="glabel">{t("Dnes hotovo")}</h2>
            <ul className="rows">{doneToday.map((it) => <EventRow key={it.id} it={it} />)}</ul>
          </section>
        )}
        {doneRest.length > 0 && (fold ? (
          <details className="fold" style={{ marginTop: 14 }}>
            <summary>{t("Odškrtnuté ({n})", { n: doneRest.length })} <IconChevron size={14} /></summary>
            <ul className="rows" style={{ marginTop: 6 }}>{doneRest.map((it) => <EventRow key={it.id} it={it} />)}</ul>
          </details>
        ) : (
          <section aria-label={t("Odškrtnuté")} style={{ marginTop: 14 }}>
            <h2 className="glabel">{t("Odškrtnuté")}</h2>
            <ul className="rows">{doneRest.map((it) => <EventRow key={it.id} it={it} />)}</ul>
          </section>
        ))}
      </section>
    </div>
  );
}

function DayView({ day, due, done, mails }: { day: string; due: Item[]; done: Item[]; mails: MailDay[] }) {
  const { openDetail } = useBoard();
  const doneOther = done.filter((i) => !due.includes(i));
  if (!due.length && !doneOther.length && !mails.length) return <p className="sub cal-empty">{t("Nic.")}</p>;
  return (
    <div className="cal-daylist">
      {due.length > 0 && <ul className="rows">{due.map((it) => <EventRow key={it.id} it={it} noDate />)}</ul>}
      {mails.length > 0 && (
        <ul className="cal-mails" aria-label={t("Rozesílky")}>
          {mails.map((m) => (
            <li key={`${m.text}|${m.nazev}|${m.plan}`} className={m.plan ? "plan" : undefined}>
              <IconMail size={15} />
              <span className="grow">{m.plan && <span className="cal-plan">{t("plán:")} </span>}{m.text}{m.nazev ? <span className="cal-mails-nazev"> · {m.nazev}</span> : null}</span>
            </li>
          ))}
        </ul>
      )}
      {doneOther.length > 0 && (
        <ul className="cal-done" aria-label={t("Hotovo {day}", { day })}>
          {doneOther.map((it) => (
            <li key={it.id}><button type="button" onClick={() => openDetail(it.id)}><span className="cal-done-tick" aria-hidden="true">✓</span><span className="grow">{it.title}</span><IconRight size={14} /></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

type G = { key: string; label: string; hot?: boolean; items: Item[] };
/** Po termínu · Dnes · Tento týden · then a group per later week ("Týden od 14. 12."). */
export function listGroups(open: Item[], today: string): G[] {
  const ws = weekStart(today);
  const weekEnd = plusDays(ws, 6);
  const g: G[] = [{ key: "late", label: t("Po termínu"), hot: true, items: [] }, { key: "today", label: t("Dnes"), items: [] }, { key: "week", label: t("Tento týden"), items: [] }];
  const weeks = new Map<string, G>();
  for (const i of open) {
    if (!i.due) continue;
    if (dayDiff(today, i.due) < 0) g[0].items.push(i);
    else if (i.due === today) g[1].items.push(i);
    else if (i.due <= weekEnd) g[2].items.push(i);
    else {
      const w = weekStart(i.due);
      const label = w === plusDays(ws, 7) ? t("Příští týden") : t("Týden od {date}", { date: dayMonthShort(w) });
      if (!weeks.has(w)) weeks.set(w, { key: w, label, items: [] });
      weeks.get(w)!.items.push(i);
    }
  }
  return [...g, ...[...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v)].filter((x) => x.items.length);
}
