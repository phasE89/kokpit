"use client";
/**
 * Přehled under what waits on Martin: panels Kokpit fills by itself from what projects already send — what Claude is
 * doing now, his latest messages, status tiles that are not fine, ideas waiting for a verdict, the last log lines.
 * Choice and order: src/lib/overview.ts. A panel with nothing in it is not drawn. At most PANEL_ROWS rows (a phone
 * PHONE_ROWS, by CSS) and a quiet link to the project for the rest. Klubovna: `Panel`s on the desk (folded on a phone);
 * Klasický: plain sections in a grid of columns under the rest of the page.
 * On top of the page (under the headline): "Od tvé poslední návštěvy" (`VisitBlock`, src/lib/visit.ts).
 */
import type { MouseEvent, ReactNode } from "react";
import { Panel } from "./Desk";
import { Ring } from "./Work";
import { ScoreRing } from "./Ideas";
import { useBoard } from "./state";
import { ProjectMark, useAgent, useAgentKind } from "./common";
import { agentVars } from "@/lib/agent";
import { IconRight } from "../Icons";
import { ideaOf, TAB_LABEL, urgencyOf, type Item, type ProjectData, type Tab } from "@/lib/model";
import { VISIT_PHONE_ROWS, VISIT_ROWS, sinceText, visitView, waitingWord, type VisitMsgRow, type VisitRow } from "@/lib/visit";
import { PANEL_ROWS, PHONE_ROWS, attentionTiles, claudeMessages, logLines, projectHref, reviewIdeas, workHref, workNow, type Row } from "@/lib/overview";
import { STAV_LABEL, pctOf, silentMin } from "@/lib/progress";
import { ago, dayDiff, dayShort, pragueDay, pragueTime } from "@/lib/time";
import { czTypo } from "@/lib/text";
import { t, tn } from "@/lib/i18n";

/** "9:42" today, "včera" / "po 7. 12." before. */
function stamp(iso: string, today: string): string {
  const d = pragueDay(iso);
  if (d === today) return pragueTime(iso);
  return dayDiff(d, today) === 1 ? t("včera") : dayShort(d, today);
}

function useGo() {
  const { go } = useBoard();
  return (href: string) => (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(href); };
}

/** One panel: Klubovna's `Panel` or a plain section; the rows, and below them the way to the rest in the projects. */
function Box({ id, title, aside, panel, rows, tab, children }: {
  id: string; title: string; aside?: ReactNode; panel?: boolean; rows: Row<unknown>[]; tab: Tab; children: ReactNode;
}) {
  const more = rows.length > PHONE_ROWS ? <MoreLinks rows={rows} tab={tab} phoneOnly={rows.length <= PANEL_ROWS} /> : null;
  const body = <><ul className="ov-list">{children}</ul>{more}</>;
  if (panel) return <Panel id={id} title={title} fold className={`kp-ov kp-ov-${id}`} aside={aside}>{body}</Panel>;
  return (
    <section className="ov-sec" aria-labelledby={`ov-${id}`} data-ov={id}>
      <h2 className="h2 ov-h" id={`ov-${id}`}>{title}{aside && <span className="ov-aside">{aside}</span>}</h2>
      {body}
    </section>
  );
}

/** "Výletník · Zprávy ›" for each project of the panel (the rest of its rows is there). */
function MoreLinks({ rows, tab, phoneOnly }: { rows: Row<unknown>[]; tab: Tab; phoneOnly: boolean }) {
  const onGo = useGo();
  const seen = new Map<string, ProjectData>();
  for (const r of rows) if (!seen.has(r.p.project.id)) seen.set(r.p.project.id, r.p);
  return (
    <p className={`ov-more${phoneOnly ? " ov-more-phone" : ""}`}>
      {[...seen.values()].slice(0, 3).map((p) => {
        const href = projectHref(p, tab);
        return (
          <a key={p.project.id} href={href} className="link-quiet" onClick={onGo(href)}>
            {p.project.name} · {t(TAB_LABEL[tab])}<IconRight size={13} />
          </a>
        );
      })}
    </p>
  );
}

function Mark({ p }: { p: ProjectData }) {
  return <span className="ov-mark"><ProjectMark project={p.project} size={18} /><span className="sr-only">{p.project.name}: </span></span>;
}

/** Právě se dělá — the work Claude reported (POST /api/v1/progress), brought by the 15 s poll. */
export function WorkNowPanel({ panel }: { panel?: boolean }) {
  const { progress, active, now } = useBoard();
  const onGo = useGo();
  const rows = workNow(progress, active);
  if (!rows.length) return null;
  const running = rows.filter((r) => r.it.stav === "dela").length;
  return (
    <Box id="prave" title={t("Právě se dělá")} panel={panel} rows={rows} tab="zpravy"
         aside={running ? <span className="tnum">{running}</span> : undefined}>
      {rows.slice(0, PANEL_ROWS).map(({ p, it: w }) => {
        const pct = pctOf(w), quiet = silentMin(w, now);
        const href = workHref(p, w);
        return (
          <li key={w.id}>
            <a href={href} className={`ov-row ov-work s-${w.stav}`} onClick={onGo(href)}>
              <Ring p={w} size={18} />
              <Mark p={p} />
              <span className="ov-txt">
                <span className="ov-t">{czTypo(w.nazev)}</span>
                <span className="ov-s">{czTypo(w.veta)}</span>
              </span>
              <span className="ov-end">
                {w.stav === "ceka-na-tebe" ? <span className="tag amber">{t(STAV_LABEL[w.stav])}</span>
                  : w.stav === "ceka" ? <span className="ov-when">{t(STAV_LABEL[w.stav])}</span>
                  : pct !== null ? <span className="ov-when tnum">{pct} %</span>
                  : quiet ? <span className="ov-when">{ago(w.updatedAt, now)}</span> : null}
              </span>
            </a>
          </li>
        );
      })}
    </Box>
  );
}

/** Od Clauda — his latest messages across projects (the first ~140 characters); a tap opens the project's Zprávy. */
export function MessagesPanel({ panel }: { panel?: boolean }) {
  const { feed, active, today, unreadMsgs } = useBoard();
  const onGo = useGo();
  const rows = claudeMessages(feed, active);
  const a = useAgent(rows.map((r) => r.p.project.id));
  if (!rows.length) return null;
  // the newest `unread` messages of each project are the new ones
  const left = new Map<string, number>();
  const isNew = (pid: string) => { const n = left.get(pid) ?? unreadMsgs(pid); left.set(pid, n - 1); return n > 0; };
  const fresh = rows.map((r) => isNew(r.p.project.id));
  const unread = fresh.filter(Boolean).length;
  return (
    <Box id="od-clauda" title={t("Od {agent2}", a)} panel={panel} rows={rows} tab="zpravy"
         aside={unread ? <span className="kp-new">{tn(unread, "{n} nová|{n} nové|{n} nových")}</span> : <span className="tnum">{stamp(rows[0].it.createdAt, today)}</span>}>
      {rows.slice(0, PANEL_ROWS).map(({ p, it }, k) => {
        const href = projectHref(p, "zpravy");
        return (
          <li key={it.id}>
            <a href={href} className="ov-row ov-msg" onClick={onGo(href)}>
              <span className="ov-when tnum">{stamp(it.createdAt, today)}</span>
              <Mark p={p} />
              <span className="ov-txt"><span className="ov-t">{czTypo(String(it.body.text ?? it.title))}</span></span>
              <span className="ov-end">{fresh[k] && <span className="ov-new">{t("nové")}</span>}</span>
            </a>
          </li>
        );
      })}
    </Box>
  );
}

/** Pozor — status tiles that are not fine ("hoří" red, "pozor" amber); a tap opens the tile on the project's Stav. */
export function AttentionPanel({ panel }: { panel?: boolean }) {
  const { active } = useBoard();
  const onGo = useGo();
  const rows = attentionTiles(active);
  if (!rows.length) return null;
  const bad = rows.filter((r) => r.it.body.tone === "bad").length;
  return (
    <Box id="pozor" title={t("Pozor")} panel={panel} rows={rows} tab="stav"
         aside={<><span className="kp-n tnum">{rows.length}</span>{bad > 0 && <span className="kp-hot">{tn(bad, "{n} hoří|{n} hoří|{n} hoří")}</span>}</>}>
      {rows.slice(0, PANEL_ROWS).map(({ p, it }) => {
        const href = projectHref(p, "stav", it.id);
        const value = typeof it.body.value === "number" ? String(it.body.value) : typeof it.body.value === "string" ? it.body.value : "";
        const note = typeof it.body.note === "string" ? it.body.note : "";
        return (
          <li key={it.id}>
            <a href={href} className="ov-row ov-tile" onClick={onGo(href)}>
              {it.body.tone === "bad" ? <span className="tag red">{t("hoří")}</span> : <span className="tag amber">{t("pozor")}</span>}
              <Mark p={p} />
              <span className="ov-txt">
                <span className="ov-t">{czTypo(it.title)}</span>
                {(value || note) && <span className="ov-s">{czTypo([value, note].filter(Boolean).join(" · "))}</span>}
              </span>
              <span className="ov-end" />
            </a>
          </li>
        );
      })}
    </Box>
  );
}

/** Co se stalo — the last log lines across projects, newest first; a tap opens the project's Záznam. */
export function LogPanel({ panel }: { panel?: boolean }) {
  const { feed, active, today } = useBoard();
  const onGo = useGo();
  const rows = logLines(feed, active);
  if (!rows.length) return null;
  return (
    <Box id="zaznam" title={t("Co se stalo")} panel={panel} rows={rows} tab="zaznam"
         aside={<span className="tnum">{stamp(rows[0].it.createdAt, today)}</span>}>
      {rows.slice(0, PANEL_ROWS).map(({ p, it }) => {
        const href = projectHref(p, "zaznam");
        return (
          <li key={it.id}>
            <a href={href} className="ov-row ov-log" onClick={onGo(href)}>
              <span className="ov-when tnum">{stamp(it.createdAt, today)}</span>
              <Mark p={p} />
              <span className="ov-txt">
                <span className="ov-t">{czTypo(it.title)}</span>
                {it.result && <span className="ov-s">{czTypo(it.result)}</span>}
              </span>
              <span className="ov-end" />
            </a>
          </li>
        );
      })}
    </Box>
  );
}

/** Nápady k posouzení — ideas Claude built and wants a verdict on; a tap opens the idea on the project's Návrhy. */
export function ReviewPanel({ panel }: { panel?: boolean }) {
  const { feed, active, ideas } = useBoard();
  const onGo = useGo();
  const { rows, total } = reviewIdeas(feed, active, ideas);
  if (!rows.length) return null;
  return (
    <Box id="napady" title={t("Nápady k posouzení")} panel={panel} rows={rows} tab="navrhy"
         aside={<span className="kp-n tnum">{total}</span>}>
      {rows.slice(0, PANEL_ROWS).map(({ p, it }) => <IdeaRow key={it.id} p={p} it={it} onGo={onGo} />)}
    </Box>
  );
}

function IdeaRow({ p, it, onGo }: { p: ProjectData; it: Item; onGo: (href: string) => (e: MouseEvent) => void }) {
  const idea = ideaOf(it);
  const href = projectHref(p, "navrhy", it.id);
  return (
    <li>
      <a href={href} className="ov-row ov-idea" onClick={onGo(href)}>
        <span className="ov-score">{idea.skore ? <ScoreRing score={idea.skore} size={30} /> : null}</span>
        <Mark p={p} />
        <span className="ov-txt">
          <span className="ov-t">{czTypo(it.title)}</span>
          {idea.prinos && <span className="ov-s">{czTypo(idea.prinos)}</span>}
        </span>
        <span className="ov-end" />
      </a>
    </li>
  );
}

/**
 * Od tvé poslední návštěvy — since Martin last tapped "Mám přečteno" (migration 024): what newly waits on him (amber),
 * what Claude finished (green), Claude's new messages per project. Each section only when it has something, at most
 * VISIT_ROWS rows (a phone VISIT_PHONE_ROWS) and "a dalších N"; the whole block only when one has. Klubovna: a `Panel`
 * (never folded — it is the first thing to read); Klasický: a plain section.
 */
export function VisitBlock({ panel }: { panel?: boolean }) {
  const { visit, active, progress, today, ideas, markVisited, errors } = useBoard();
  const v = visitView(visit, active, progress, today, ideas);
  const ag = useAgentKind(v?.done.rows.map((r) => r.p.project.id));
  if (!v) return null;
  const title = t("Od tvé poslední návštěvy");
  const since = <span className="tnum">{sinceText(v.since, v.capped, today)}</span>;
  const body = (
    <>
      <div className="vs-grid">
        {v.waiting.rows.length > 0 && (
          <VisitSec id="ceka" title={t("Nově čeká na tebe")} tone="amber" total={v.waiting.total} shown={v.waiting.rows.length}>
            {v.waiting.rows.slice(0, VISIT_ROWS).map((r) => <VisitItemRow key={r.key} r={r} done={false} />)}
          </VisitSec>
        )}
        {v.done.rows.length > 0 && (
          <VisitSec id="hotovo" title={ag.kind === "generic" && ag.plural ? t("Agenti dokončili") : t("{Agent} dokončil", agentVars(ag))} tone="green" total={v.done.total} shown={v.done.rows.length}>
            {v.done.rows.slice(0, VISIT_ROWS).map((r) => <VisitItemRow key={r.key} r={r} done />)}
          </VisitSec>
        )}
        {v.messages.rows.length > 0 && (
          <VisitSec id="zpravy" title={t("Nové zprávy")} tone="accent" total={v.messages.total} shown={v.messages.rows.length}
                    count={v.messages.rows.reduce((n, r) => n + r.n, 0)}>
            {v.messages.rows.slice(0, VISIT_ROWS).map((r) => <VisitMsgItem key={r.p.project.id} r={r} />)}
          </VisitSec>
        )}
      </div>
      <div className="vs-foot">
        {errors.visit && <p className="err" role="alert">{errors.visit}</p>}
        <button type="button" className="btn btn-o btn-sm vs-read" onClick={markVisited}>{t("Mám přečteno")}</button>
      </div>
    </>
  );
  if (panel) return <Panel id="navsteva" title={title} className="kp-ov kp-visit" aside={since}>{body}</Panel>;
  return (
    <section className="ov-sec vs" aria-labelledby="ov-navsteva" data-ov="navsteva">
      <h2 className="h2 ov-h" id="ov-navsteva">{title}<span className="ov-aside">{since}</span></h2>
      {body}
    </section>
  );
}

/** One section of the block: a coloured count, the title, the rows and "a dalších N" (a phone shows fewer rows). */
function VisitSec({ id, title, tone, total, shown, count, children }: {
  id: string; title: string; tone: "amber" | "green" | "accent"; total: number; shown: number; count?: number; children: ReactNode;
}) {
  const desk = total - Math.min(shown, VISIT_ROWS), phone = total - Math.min(shown, VISIT_PHONE_ROWS);
  const more = (n: number) => tn(n, "a další {n}|a další {n}|a dalších {n}");
  return (
    <section className="vs-sec" aria-labelledby={`vs-${id}`} data-vs={id}>
      <h3 className="vs-h" id={`vs-${id}`}><span className={`vs-n ${tone} tnum`}>{count ?? total}</span>{title}</h3>
      <ul className="ov-list">{children}</ul>
      {phone > 0 && (
        <p className="vs-more">
          {desk > 0 && <span className="vs-more-desk">{more(desk)}</span>}
          <span className="vs-more-phone">{more(phone)}</span>
        </p>
      )}
    </section>
  );
}

function VisitItemRow({ r, done }: { r: VisitRow; done: boolean }) {
  const { today } = useBoard();
  const onGo = useGo();
  const tag = !done && r.hot && r.item ? urgencyOf(r.item, today).tag : null;
  const sub = r.note ?? (done ? null : waitingWord(r));
  return (
    <li>
      <a href={r.href} className={`ov-row vs-row vs-${r.kind}`} onClick={onGo(r.href)}>
        <span className="ov-when tnum">{stamp(r.at, today)}</span>
        <Mark p={r.p} />
        <span className="ov-txt">
          <span className="ov-t">{czTypo(r.title)}</span>
          {sub && <span className="ov-s">{czTypo(sub)}</span>}
        </span>
        <span className="ov-end">{tag && <span className="tag red">{t(tag)}</span>}</span>
      </a>
    </li>
  );
}

function VisitMsgItem({ r }: { r: VisitMsgRow }) {
  const { today } = useBoard();
  const onGo = useGo();
  return (
    <li>
      <a href={r.href} className="ov-row vs-row vs-msg" onClick={onGo(r.href)}>
        <span className="ov-when tnum">{stamp(r.at, today)}</span>
        <span className="ov-mark"><ProjectMark project={r.p.project} size={18} /></span>
        <span className="ov-txt"><span className="ov-t">{r.p.project.name}</span></span>
        <span className="ov-end"><span className="ov-new">{tn(r.n, "{n} nová|{n} nové|{n} nových")}</span></span>
      </a>
    </li>
  );
}
