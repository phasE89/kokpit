"use client";
/**
 * Přehled: one sentence, one list by urgency across projects, projects as cards (logo, what waits, session dot, main
 * number with its trend), and the next 14 days as a strip (a day opens its detail) with the nearest few dated things.
 * Under it panels Kokpit fills by itself (OverviewMore.tsx): what attention needs, Claude's messages, ideas to review,
 * the work going on and the last log lines — each only when it has something. Right under the sentence: "Od tvé
 * poslední návštěvy" (what changed since Martin last tapped "Mám přečteno"), only when something did.
 */
import { DeskGrid } from "./DeskGrid";
import { AttentionPanel, LogPanel, MessagesPanel, ReviewPanel, VisitBlock, WorkNowPanel } from "./OverviewMore";
import { useState } from "react";
import { useLook } from "./look";
import { isDesk } from "@/lib/look";
import { Panel, PilePanel, TicketPanel } from "./Desk";
import { useBoard } from "./state";
import { AnyRow } from "./Rows";
import { PermitCards } from "./Permits";
import { Empty, Headline, ProjectMark, SessionAlert, SessionDot, WaitingOnClaude, asksLabel, useSentToast } from "./common";
import { Sparkline } from "./Charts";
import { IconChat } from "../Icons";
import { KindIcon, kindOf } from "./kinds";
import { nowList, setupOf, timeline, urgencyOf, type Item, type ProjectData } from "@/lib/model";
import { changeOver, changeTone, currentValue, metricDefs, primaryKey, sparkValues, totalSeries } from "@/lib/metrics";
import { dayHeading, dayLong, dow, dowShort, whenText } from "@/lib/time";
import { num, signed, czTypo } from "@/lib/text";
import { t, tn } from "@/lib/i18n";
import { agentOf, agentVars } from "@/lib/agent";

const SHOW = 8;

export function Overview() {
  const { active, today, items, unreadMsgs, go } = useBoard();
  const activeIds = new Set(active.map((p) => p.project.id));
  const mine = items.filter((i) => activeIds.has(i.projectId));
  const list = nowList(mine, today);
  const [all, setAll] = useState(false);
  const { toast, onSent } = useSentToast();
  const { look } = useLook();
  const shown = all ? list : list.slice(0, SHOW);
  const notices = active.filter((p) => unreadMsgs(p.project.id) > 0).map((p) => {
    const href = `/p/${p.project.slug}/zpravy`;
    return (
      <a key={p.project.id} href={href} className="msg-notice" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>
        <IconChat size={16} />{t("Nová zpráva od {agent2} · {name}", { ...agentVars(agentOf(p.project)), name: p.project.name })}<span aria-hidden="true"> ›</span>
      </a>
    );
  });
  const waiting = (
    <>
      {list.length ? <ul className="rows">{shown.map((it) => <AnyRow key={it.id} it={it} showProject onSent={onSent} />)}</ul> : <Empty title={t("Nic nečeká.")} />}
      {list.length > SHOW && (
        <button type="button" className="btn btn-t btn-sm" style={{ marginTop: 6 }} aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? t("Méně") : t("Všechno ({n})", { n: list.length })}
        </button>
      )}
      <WaitingOnClaude items={mine} showProject />
    </>
  );
  const head = (
    <header className="phead">
      <p className="sub" style={{ textTransform: "capitalize" }}>{dayLong(today, today)}</p>
      <Headline list={list} />
    </header>
  );
  if (isDesk(look)) {
    return (
      <div className="wrap ov-wide">
        <PermitCards />
        {head}
        {toast}
        <DeskGrid wide lead={<VisitBlock panel />}>
          <Panel id="vse" title={t("Všechny projekty")} className="kp-main">
            {notices.length > 0 && <div className="kp-notices">{notices}</div>}
            <section aria-label={t("Co čeká na tebe")}>{waiting}</section>
          </Panel>
          <TicketPanel items={mine} showProject />
          <PilePanel list={list} showProject />
          <AttentionPanel panel />
          <MessagesPanel panel />
          <ReviewPanel panel />
          {active.length > 0 && (
            <Panel id="projekty" title={t("Projekty")} fold className="kp-projects" aside={<span className="tnum">{active.length}</span>}>
              <div className="pcards">{active.map((p) => <ProjectCard key={p.project.id} p={p} />)}</div>
            </Panel>
          )}
          <Upcoming items={mine} panel />
          <LogPanel panel />
          {/* last: it comes with the first progress poll, a moment after the page — at the end it moves nothing */}
          <WorkNowPanel panel />
        </DeskGrid>
      </div>
    );
  }
  return (
    <div className="wrap">
      <PermitCards />
      {head}
      {toast}
      <VisitBlock />
      {notices}
      <section aria-label={t("Co čeká na tebe")} style={{ marginTop: 14 }}>
        {waiting}
      </section>
      {active.length > 0 && (
        <section className="section" aria-label={t("Projekty")}>
          <div className="pcards">{active.map((p) => <ProjectCard key={p.project.id} p={p} />)}</div>
        </section>
      )}
      <Upcoming items={mine} />
      <div className="ov-grid">
        <AttentionPanel />
        <MessagesPanel />
        <ReviewPanel />
        <LogPanel />
        <WorkNowPanel />
      </div>
    </div>
  );
}

function ProjectCard({ p }: { p: ProjectData }) {
  const { today, now, go, unreadMsgs, asksWaiting } = useBoard();
  const unread = unreadMsgs(p.project.id), asks = asksWaiting(p.project.id);
  const a = agentVars(agentOf(p.project)), long = agentVars(agentOf(p.project), "long");
  const list = nowList(p.items, today);
  const hot = list.filter((i) => urgencyOf(i, today).stripe === "red").length;
  const defs = metricDefs(p.metrics);
  const key = primaryKey(p.project.primaryMetric, defs);
  const def = defs.find((d) => d.key === key);
  const cur = key ? currentValue(p.metrics, key) : null;
  const ser = key ? totalSeries(p.series, key) : undefined;
  const d7 = key ? changeOver(ser, cur, today, 7) : null;
  const href = `/p/${p.project.slug}`;
  return (
    <div className="pcard">
      <a href={href} className="pcard-link" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>
        {/* a question waits on him: the amber dot on the mark's corner, as in the menu */}
        <span className="pcard-mark">
          <ProjectMark project={p.project} size={36} />
          {asks > 0 && <span className="proj-ask" title={asksLabel(asks)}><span className="sr-only">{asksLabel(asks)}</span></span>}
        </span>
        <span className="pcard-name">{p.project.name}</span>
        {unread > 0 && <span className="msg-unread" title={t("Nové zprávy od {agent2}", a)}><IconChat size={13} />{unread}</span>}
        {list.length > 0 && (
          <span className={`count big${hot ? " hot" : ""}`} aria-label={`${t("čeká {n}", { n: list.length })}${hot ? `, ${tn(hot, "{n} spěchá|{n} spěchají|{n} spěchá")}` : ""}`}>{list.length}</span>
        )}
      </a>
      <span className="pcard-dot"><SessionDot project={p.project} items={p.items} alert={false} /></span>
      {/* its own line: inside the corner dot it grew to the left over the count */}
      <SessionAlert project={p.project} items={p.items} />
      {setupOf(p.project, now) && <p className="sub pcard-setup">{setupOf(p.project, now) === "waiting" ? t("Čeká na tebe: spusť ve složce projektu {program4}.", long) : t("Kokpit projekt nastavuje — pár minut to potrvá.")}</p>}
      {def && cur !== null && (
        <div className="pcard-metric" title={def.label}>
          <span className="pcard-num"><b>{num(cur)}</b>{d7 !== null && d7 !== 0 && <span className={`delta ${changeTone(d7, def.good)}`}>{signed(d7)}</span>}</span>
          <span className="sub pcard-label">{def.label}</span>
          <Sparkline values={sparkValues(ser, today, 30)} width={110} height={30} />
        </div>
      )}
    </div>
  );
}

/** Strip of the next 14 days (dots = things that day, in project colour; red ring = urgent) and the nearest five. */
function Upcoming({ items, panel }: { items: Item[]; panel?: boolean }) {
  const { today } = useBoard();
  const tl = timeline(items, today, 14);
  const next = [...tl.overdue, ...tl.days.flatMap((d) => d.items)].slice(0, 5);
  if (!next.length) return null;
  if (panel) {
    const n = tl.days.reduce((t, d) => t + d.items.length, 0);
    // Klubovna: the strip only (the nearest few are on the ticket next to it)
    return <Panel id="14dni" title={t("14 dní")} fold className="kp-days" aside={<span className="tnum">{n}</span>}><Strip tl={tl} /></Panel>;
  }
  return (
    <section className="section" aria-labelledby="ov-14">
      <h2 className="h2" id="ov-14" style={{ marginBottom: 8 }}>{t("14 dní")}</h2>
      <Strip tl={tl} />
      <NextList next={next} />
    </section>
  );
}

function Strip({ tl }: { tl: ReturnType<typeof timeline> }) {
  const { today, byId, openDetail } = useBoard();
  return (
      <div className="tl" role="list">
        {tl.days.map((d) => {
          const wk = dow(d.day) === 0 || dow(d.day) === 6;
          const n = d.items.length;
          const cls = `tl-day${wk ? " weekend" : ""}${d.day === today ? " today" : ""}`;
          const inner = (
            <>
              <span className="d">{dowShort(d.day)}</span>
              <span className="n">{Number(d.day.slice(8))}</span>
              <span className="marks">
                {d.items.slice(0, 4).map((it) => (
                  <span key={it.id} className={`tl-mark${urgencyOf(it, today).stripe === "red" ? " ring" : ""}`} style={{ background: byId.get(it.projectId)?.project.color }} />
                ))}
                {n > 4 && <span className="tl-more">+{n - 4}</span>}
              </span>
            </>
          );
          return n
            ? <button key={d.day} type="button" role="listitem" className={cls} aria-label={`${dayHeading(d.day, today)}: ${tn(n, "{n} věc|{n} věci|{n} věcí")}`} onClick={() => openDetail(`den-${d.day}`)}>{inner}</button>
            : <div key={d.day} role="listitem" className={cls} aria-label={`${dayHeading(d.day, today)}: ${t("nic")}`}>{inner}</div>;
        })}
      </div>
  );
}

function NextList({ next }: { next: Item[] }) {
  const { today, byId, openDetail } = useBoard();
  return (
      <ul className="next-list">
        {next.map((it) => {
          const p = byId.get(it.projectId)?.project;
          const k = kindOf(it);
          const late = it.due && it.due < today;
          return (
            <li key={it.id}>
              <button type="button" className="next-item" onClick={() => openDetail(it.id)}>
                <span className="next-when tnum">{whenText(it.due as string, typeof it.body.cas === "string" ? it.body.cas : null, today, !!late)}</span>
                <span className="kind" aria-hidden title={k.label}><KindIcon kind={k.k} size={15} /></span>
                <span className="next-title"><span className="sr-only">{k.label}: </span>{czTypo(it.title)}</span>
                {p && <ProjectMark project={p} size={18} />}
              </button>
            </li>
          );
        })}
      </ul>
  );
}
