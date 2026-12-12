"use client";
/** Karta Jira: the project's Jira tickets by state; a row opens the detail, the arrow opens the ticket in Jira. */
import { useBoard } from "./state";
import { Empty, PostedAt } from "./common";
import { IconChevron, IconExternal, IconRight } from "../Icons";
import { nowTicketGroups, priorityTone, ticketGroups } from "@/lib/tickets";
import { Panel } from "./Desk";
import { visibleTabs } from "@/lib/model";
import { safeHttps } from "@/lib/safe";
import { czTypo } from "@/lib/text";
import { t } from "@/lib/i18n";
import type { Item, ProjectData } from "@/lib/model";

export function Jira({ p }: { p: ProjectData }) {
  const groups = ticketGroups(p.items);
  if (!groups.length) return <Empty title={t("Žádné tickety.")} />;
  return (
    <div className="tk-groups">
      {groups.map((g) => (
        <details key={g.stav} className="tk-group" open>
          <summary>
            <span className="glabel">{g.label}</span>
            <span className="count">{g.items.length}</span>
            <IconChevron size={14} className="tk-chev" />
          </summary>
          <ul className="tk-list">{g.items.map((it) => <TicketRow key={it.id} it={it} />)}</ul>
        </details>
      ))}
    </div>
  );
}

export function TicketRow({ it, time }: { it: Item; time?: boolean }) {
  const { openDetail } = useBoard();
  const key = typeof it.body.jira === "string" ? it.body.jira : it.key ?? "";
  const pri = typeof it.body.priorita === "string" ? it.body.priorita : null;
  const href = safeHttps(it.body.odkaz);
  return (
    <li className={`tk-row${it.priority >= 2 ? " urgent" : ""}`}>
      <button type="button" className="tk-main" onClick={() => openDetail(it.id)}>
        <span className={`tk-dot ${priorityTone(pri)}`} title={pri ? t("Priorita: {priority}", { priority: pri }) : t("Bez priority")} aria-hidden />
        <span className="tk-key tnum">{key}</span>
        <span className="tk-title">{czTypo(it.title)}</span>
        {pri && <span className={`tk-pri ${priorityTone(pri)}`}>{pri}</span>}
        {it.priority >= 2 && <span className="tag red">{t("spěchá")}</span>}
        {time && <PostedAt it={it} />}
      </button>
      {href && (
        <a className="icon-btn tk-open" href={href} target="_blank" rel="noopener noreferrer" aria-label={t("Otevřít {key} v Jiře", { key })}>
          <IconExternal size={17} />
        </a>
      )}
    </li>
  );
}

/**
 * Teď's Jira panel (only when the project has „Tickety na kartě Teď“ on): open tickets by state, at most 8 rows,
 * „Všechny (N) ›“ to the Jira tab. Separate from „Čeká na tebe“ — tickets are not what waits on Martin.
 */
export function NowJira({ p, desk }: { p: ProjectData; desk: boolean }) {
  const { go } = useBoard();
  if (!p.project.nowTickets) return null;
  const { groups, total } = nowTicketGroups(p.items);
  if (!total) return null;
  const href = `/p/${p.project.slug}/jira`;
  const tabShown = visibleTabs(p.project, p.items).includes("jira");
  const body = (
    <div className="now-jira-body">
      {groups.map((g) => (
        <section key={g.stav} aria-label={g.label}>
          <h3 className="now-jira-g">{g.label}<span className="count">{g.count}</span></h3>
          <ul className="tk-list">{g.items.map((it) => <TicketRow key={it.id} it={it} time />)}</ul>
        </section>
      ))}
      {tabShown && (
        <a href={href} className="link-quiet now-jira-all" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>
          {t("Všechny ({n})", { n: total })} <IconRight size={14} />
        </a>
      )}
    </div>
  );
  if (desk) return <Panel id="jira" title="Jira" fold className="kp-jira" aside={<span className="kp-n tnum">{total}</span>}>{body}</Panel>;
  return (
    <details className="now-jira" open>
      <summary><span className="h2">Jira</span><span className="count">{total}</span><IconChevron size={14} className="tk-chev" /></summary>
      {body}
    </details>
  );
}
