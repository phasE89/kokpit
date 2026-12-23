"use client";
/**
 * A project: logo + name + session dot, tabs Teď · Úkoly · Plán · Čísla · Termíny · Stav · Záznam (in the address,
 * switched by pushState). Everything tappable opens its detail (Detail.tsx).
 */
import { DeskGrid } from "./DeskGrid";
import { Terminy } from "./Terminy";
import { useEffect, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import { useBoard } from "./state";
import { AddTodo, AnyRow, TodoRow } from "./Rows";
import { Empty, Headline, ProjectMark, SessionAlert, SessionDot, WaitingOnClaude, sessionText, useAgent, useSentToast } from "./common";
import { RefreshButton, SoundButton, useSwitcher } from "./Shell";
import { Numbers } from "./Numbers";
import { Plan } from "./Plan";
import { Ideas } from "./Ideas";
import { Messages } from "./Messages";
import { cameFrom } from "./Settings";
import { Jira, NowJira } from "./Jira";
import { Prispevky } from "./Prispevky";
import { FbZpravy, Komentare, Poptavky, Rust, Skupiny, useSocialNews } from "./Site";
import { postsWaiting } from "@/lib/posts";
import { MiniBars } from "./Detail";
import { useLook } from "./look";
import { ClippingPanel, CountriesPanel, Counts, Panel, PilePanel, ScoreboardPanel, TicketPanel } from "./Desk";
import { inkOn, isDesk } from "@/lib/look";
import { KindIcon, kindOf } from "./kinds";
import { IconChevron, IconCopy, IconExternal, IconHourglass, IconMail, IconPulse, IconRight, IconStore, IconTile, IconMenu } from "../Icons";
import { finishSetupAction } from "@/app/actions";
import {
  TAB_LABEL, groupTiles, logByDay, nowList, projectTabs, sessionOf, setupOf, sortTodos, tabCounts, urgencyOf,
  type Item, type Owner, type ProjectData, type Tab,
} from "@/lib/model";
import { dayDiff, dayHeading, dow, plusDays, pragueTime } from "@/lib/time";
import { czTypo } from "@/lib/text";
import { t } from "@/lib/i18n";
import { CONNECT_SAY } from "@/lib/folderfile";
import { PermitCards } from "./Permits";

export function tabPath(slug: string, t: Tab) {
  return t === "ted" ? `/p/${slug}` : `/p/${slug}/${t}`;
}

export function ProjectView({ p, tab: asked }: { p: ProjectData; tab: Tab }) {
  const { today, now, go, unreadMsgs, permitsWaiting, refresh, refreshing } = useBoard();
  // a tab the project does not show: its address goes to Teď (in its first setup only Teď and Zprávy)
  const setup = setupOf(p.project, now);
  const tabs = projectTabs(p.project, p.items, now);
  const tab: Tab = tabs.includes(asked) ? asked : "ted";
  const slug = p.project.slug;
  useEffect(() => { if (tab !== asked) go(tabPath(slug, "ted"), { replace: true }); }, [tab, asked, slug, go]);
  // Nastavení opens this project's row by itself (Settings.tsx)
  useEffect(() => { cameFrom.slug = slug; }, [slug]);
  const { look } = useLook();
  const sw = useSwitcher();
  const counts = tabCounts(p.items, today);
  const news = useSocialNews(p, tab);
  const hotNow = nowList(p.items, today).some((i) => urgencyOf(i, today).stripe === "red");
  const badge: Partial<Record<Tab, { n: number; hot: boolean }>> = {
    ted: { n: counts.ted, hot: hotNow },
    // a permission prompt waits pinned above the message field: counted in, red
    zpravy: { n: unreadMsgs(p.project.id) + permitsWaiting(p.project.id), hot: permitsWaiting(p.project.id) > 0 },
    ukoly: { n: counts.ukoly, hot: false },
    // posts that wait for his approval
    prispevky: { n: postsWaiting(p.items), hot: false },
    terminy: { n: counts.terminy, hot: p.items.some((i) => i.kind === "event" && i.due && i.status === "open" && dayDiff(today, i.due) < 0) },
  };
  Object.assign(badge, news); // the social desk: what came to a card since he last opened it
  return (
    <>
      <div className="wrap phead-wrap" style={{ "--proj": p.project.color, "--proj-2": p.project.color2 ?? "var(--amber)", "--proj-ink": inkOn(p.project.color) } as CSSProperties}>
        {/* on a phone this band is also the project switcher (tap anywhere but the dot) with Obnovit on the right */}
        <header className="phead phead-row">
          <ProjectMark project={p.project} size={40} />
          <span className="proj-text">
            <h1 className="proj">{p.project.name}</h1>
            <SessionAlert project={p.project} items={p.items} />
          </span>
          <button type="button" className="proj-switch" aria-haspopup="dialog" aria-label={t("{title} — přepnout projekt", { title: p.project.name })} onClick={sw.open}>
            <IconMenu size={18} />
          </button>
          <SessionDot project={p.project} items={p.items} alert={false} />
          <SoundButton className="icon-btn proj-refresh proj-sound" />
          <RefreshButton refresh={refresh} refreshing={refreshing} className="icon-btn proj-refresh" />
        </header>
      </div>
      {sw.sheet}
      <nav className="tabs" aria-label={t("Karty projektu")} style={{ "--proj": p.project.color, "--proj-2": p.project.color2 ?? "var(--amber)" } as CSSProperties}>
        <div className="wrap tabs-row">
          <div className="tabs-list" role="tablist">
          {tabs.map((tb) => (
            <a key={tb} href={tabPath(p.project.slug, tb)} role="tab" aria-selected={tb === tab} className="tab"
               onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(tabPath(p.project.slug, tb), { keepScroll: true }); }}>
              {t(TAB_LABEL[tb])}
              {badge[tb]?.n ? <span className={`count${badge[tb]?.hot ? " hot" : ""}`}>{badge[tb]?.n}</span> : null}
            </a>
          ))}
          </div>
          {/* computer: the project in the one slim bar (the big header is gone there — zakladatel 4. 12. 2026) */}
          <span className="tabs-proj" aria-hidden="true">
            <SessionAlert project={p.project} items={p.items} />
            <ProjectMark project={p.project} size={26} />
            <span className="tabs-proj-name">{p.project.name}</span>
            <SessionDot project={p.project} items={p.items} alert={false} />
          </span>
        </div>
      </nav>
      <div className="wrap" role="tabpanel" aria-label={t(TAB_LABEL[tab])} style={{ paddingTop: 18 }}>
        {tab === "ted" && <PermitCards projectId={p.project.id} />}
        {tab === "ted" && (setup ? <SetupPanel p={p} state={setup} /> : isDesk(look) ? <Desk p={p} /> : <Now p={p} />)}
        {/* a tab of its own per project (the key): the list, the "Nové" line and what counts as read never come along
            from the project he was in before */}
        {tab === "zpravy" && <Messages key={p.project.id} p={p} />}
        {tab === "ukoly" && <Todos p={p} />}
        {tab === "jira" && <Jira p={p} />}
        {tab === "prispevky" && <Prispevky p={p} />}
        {tab === "fb" && <FbZpravy key={p.project.id} p={p} />}
        {tab === "skupiny" && <Skupiny key={p.project.id} p={p} />}
        {tab === "komentare" && <Komentare key={p.project.id} p={p} />}
        {tab === "poptavky" && <Poptavky key={p.project.id} p={p} />}
        {tab === "rust" && <Rust p={p} />}
        {tab === "plan" && <Plan p={p} />}
        {tab === "navrhy" && <Ideas p={p} />}
        {tab === "cisla" && <Numbers p={p} />}
        {tab === "terminy" && <Terminy p={p} />}
        {tab === "stav" && <Status p={p} />}
        {tab === "zaznam" && <Log p={p} />}
      </div>
    </>
  );
}


/**
 * A project just added, before its session's first setup (migration 026): one calm panel instead of empty cards — what
 * is happening, what to do when nothing happens, Zprávy, and "Zobrazit projekt i tak" so it never gets stuck.
 */
function SetupPanel({ p, state }: { p: ProjectData; state: "waiting" | "running" }) {
  const { now, go } = useBoard();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const live = !!sessionOf(p.project.heartbeatAt, now)?.live;
  const a = useAgent(p.project.id), long = useAgent(p.project.id, "long");
  const say = t(CONNECT_SAY);
  const until = state === "running" && p.project.setupDoneAt ? pragueTime(p.project.setupDoneAt) : null;
  return (
    <section className="panel setup-panel" aria-labelledby="setup-h">
      <div className="setup-head">
        <span className="setup-ic" aria-hidden><IconHourglass size={26} /></span>
        <h2 id="setup-h">{state === "waiting" && !live ? t("Teď je řada na tobě — projekt se sám nenastaví.") : t("Kokpit projekt nastavuje — pár minut to potrvá.")}</h2>
      </div>
      <p>{state === "waiting" && !live ? t("Nastaví ho až {agent}, kterého spustíš v jeho složce. Pak si projde projekt a nastaví ikonu a karty (pár minut).", a) : t("{Agent} v té složce si projde projekt a nastaví ikonu a karty.", a)}</p>
      {live ? (
        <p className="sub">{until ? t("{Agent} je u toho. Nejpozději v {time} se projekt ukáže sám.", { ...a, time: until }) : t("{Agent} je u toho.", a)}</p>
      ) : (
        <div className="setup-next">
          <p>{state === "waiting" ? t("Spusť v té složce {program4}. Řekni mu:", long) : t("{Agent} v té složce teď neběží. Spusť tam {program4}. Řekni mu:", { ...long, Agent: a.Agent })}</p>
          <div className="setup-say">
            <code>{say}</code>
            <button type="button" className="btn btn-o btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(say); setCopied(true); } catch { setCopied(false); } }}>
              <IconCopy size={16} /> {copied ? t("Zkopírováno") : t("Kopírovat")}
            </button>
          </div>
        </div>
      )}
      <p className="sub">{t("Napsat mu můžeš i teď ve Zprávách. Když se nic neděje, ukaž si projekt i tak — ikonu a karty pak nastavíš v Nastavení.")}</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row-actions">
        <button type="button" className="btn btn-p" onClick={() => go(tabPath(p.project.slug, "zpravy"))}>{t("Napsat {agent3}", a)}</button>
        <button type="button" className="btn btn-o" disabled={pending}
                onClick={() => start(async () => { setErr(null); const r = await finishSetupAction(p.project.id); if (!r.ok) setErr(r.error); })}>
          {t("Zobrazit projekt i tak")}
        </button>
      </div>
    </section>
  );
}

const SHOW = 7;

function Now({ p, bare }: { p: ProjectData; bare?: boolean }) {
  const { today } = useBoard();
  const list = nowList(p.items, today);
  const [all, setAll] = useState(false);
  const { toast, onSent } = useSentToast();
  const shown = all ? list : list.slice(0, SHOW);
  return (
    <div>
      {!bare && <Headline list={list} level={2} />}
      {toast}
      <div style={{ marginTop: bare ? 0 : 14 }}>
        {list.length ? <ul className="rows">{shown.map((it) => <AnyRow key={it.id} it={it} onSent={onSent} time />)}</ul> : <Empty title={t("Nic nečeká.")} />}
        {list.length > SHOW && (
          <button type="button" className="btn btn-t btn-sm" style={{ marginTop: 6 }} aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? t("Méně") : t("Všechno ({n})", { n: list.length })}
          </button>
        )}
      </div>
      {!bare && <NowJira p={p} desk={false} />}
      <WaitingOnClaude items={p.items} />
    </div>
  );
}

/**
 * Klubovna's Teď: the same list in the first panel, the desk objects around it — laid out by their real heights
 * (DeskGrid: top left what waits, then each into the shortest column; phone one column in this order).
 */
function Desk({ p }: { p: ProjectData }) {
  const { today } = useBoard();
  const list = nowList(p.items, today);
  const hot = list.filter((i) => urgencyOf(i, today).stripe === "red").length;
  return (
    <DeskGrid>
      <Panel id="ceka" title={t("Čeká na tebe")} className="kp-main" aside={<Counts n={list.length} hot={hot} />}><Now p={p} bare /></Panel>
      <TicketPanel items={p.items} />
      <PilePanel list={list} />
      <ClippingPanel p={p} />
      <ScoreboardPanel p={p} />
      <CountriesPanel p={p} />
      <NowJira p={p} desk />
    </DeskGrid>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Time groups (todos and events): po termínu · dnes · tento týden · později · bez termínu
// ---------------------------------------------------------------------------------------------------------------

type Group = { key: string; label: string; hot?: boolean; items: Item[] };

export function timeGroups(items: Item[], today: string): Group[] {
  const weekEnd = plusDays(today, 7 - ((dow(today) + 6) % 7) - 1); // Sunday of this week
  const g: Group[] = [
    { key: "late", label: t("Po termínu"), hot: true, items: [] },
    { key: "today", label: t("Dnes"), items: [] },
    { key: "week", label: t("Tento týden"), items: [] },
    { key: "later", label: t("Později"), items: [] },
    { key: "none", label: t("Bez termínu"), items: [] },
  ];
  for (const i of items) {
    if (!i.due) g[4].items.push(i);
    else if (dayDiff(today, i.due) < 0) g[0].items.push(i);
    else if (i.due === today) g[1].items.push(i);
    else if (i.due <= weekEnd) g[2].items.push(i);
    else g[3].items.push(i);
  }
  return g.filter((x) => x.items.length);
}

function Groups({ groups, render }: { groups: Group[]; render: (it: Item, group: string | undefined) => ReactNode }) {
  if (groups.length === 1) return <ul className="rows">{groups[0].items.map((it) => render(it, undefined))}</ul>;
  return (
    <div className="groups">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label}>
          <h2 className={`glabel${g.hot ? " hot" : ""}`}>{g.label}</h2>
          <ul className="rows">{g.items.map((it) => render(it, g.key))}</ul>
        </section>
      ))}
    </div>
  );
}

function Todos({ p }: { p: ProjectData }) {
  const { today } = useBoard();
  const a = useAgent(p.project.id);
  const [who, setWho] = useState<Owner>("martin");
  const cols = {
    martin: sortTodos(p.items.filter((i) => i.kind === "todo" && i.owner === "martin"), today),
    claude: sortTodos(p.items.filter((i) => i.kind === "todo" && i.owner === "claude"), today),
  };
  const { open, closed } = cols[who];
  return (
    <div>
      <div className="seg" role="tablist" aria-label={t("Čí úkoly")}>
        {(["martin", "claude"] as const).map((o) => (
          <button key={o} type="button" role="tab" aria-selected={who === o} onClick={() => setWho(o)}>
            {o === "martin" ? t("Moje") : a.Agent} <span className="count">{cols[o].open.length}</span>
          </button>
        ))}
      </div>
      <div style={{ marginTop: 12 }}><AddTodo key={who} project={p.project} owner={who} /></div>
      <div style={{ marginTop: 12 }}>
        {open.length ? <Groups groups={timeGroups(open, today)} render={(it, g) => <TodoRow key={it.id} it={it} group={g} />} /> : <Empty title={t("Nic.")} />}
      </div>
      {!!closed.length && (
        <details className="fold" style={{ marginTop: 14 }}>
          <summary>{t("Hotové ({n})", { n: closed.length })} <IconChevron size={14} /></summary>
          <ul className="rows" style={{ marginTop: 6 }}>{closed.map((it) => <TodoRow key={it.id} it={it} />)}</ul>
        </details>
      )}
    </div>
  );
}

/** Five weeks from this Monday as a calendar grid with dots (density at a glance); a day opens the day's detail. */

const GROUP_ICON: [RegExp, typeof IconStore][] = [[/obchod|store|app/i, IconStore], [/mail|pošt/i, IconMail], [/provoz|web|server|běh/i, IconPulse]];

/** "958 z 960 doručeno" → [958, 960]. */
export function ratio(v: string): [number, number] | null {
  const m = /(\d[\d\s ]*)\s*z\s*(\d[\d\s ]*)/.exec(v);
  if (!m) return null;
  const a = Number(m[1].replace(/\D/g, "")), b = Number(m[2].replace(/\D/g, ""));
  return b > 0 && a <= b ? [a, b] : null;
}

function Status({ p }: { p: ProjectData }) {
  const { now, openDetail } = useBoard();
  const groups = groupTiles(p.items);
  const byId = new Map(p.items.map((i) => [i.id, i]));
  return (
    <div style={{ display: "grid", gap: 24 }}>
      <p className="session-line"><SessionDot project={p.project} items={p.items} /> {sessionText(p.project, now)}</p>
      {groups.length ? groups.map((g) => {
        const GI = GROUP_ICON.find(([re]) => re.test(g.grp))?.[1] ?? IconTile;
        return (
          <section key={g.grp}>
            <h2 className="glabel"><GI size={15} />{g.grp}</h2>
            <div className="tiles">
              {g.tiles.map((tile) => {
                const it = byId.get(tile.id);
                const r = ratio(tile.value);
                const spark = Array.isArray(it?.body._spark) ? (it.body._spark as [number, number][]) : null;
                return (
                  <button key={tile.id} type="button" className={`tile${tile.tone === "warn" || tile.tone === "bad" ? ` ${tile.tone}` : ""}`} onClick={() => openDetail(tile.id)}>
                    <span className="tile-head">
                      {tile.tone === "bad" ? <span className="tag red">{t("hoří")}</span> : tile.tone === "warn" ? <span className="tag amber">{t("pozor")}</span> : null}
                      <span className="kpi-label">{tile.label}</span>
                      <IconRight size={14} className="tile-more" />
                    </span>
                    <span className="v">{czTypo(tile.value)}</span>
                    {r && <span className="meter" role="img" aria-label={t("{a} z {b}", { a: r[0], b: r[1] })}><span style={{ width: `${(r[0] / r[1]) * 100}%` }} /></span>}
                    {spark && spark.length > 1 && <MiniBars data={spark} />}
                  </button>
                );
              })}
            </div>
          </section>
        );
      }) : <Empty title={t("Žádné dlaždice.")} />}
      {p.project.links.length > 0 && (
        <ul className="links">
          {p.project.links.map((l) => (
            <li key={l.href}>
              <a className="btn btn-o btn-sm" href={l.href} {...(l.href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                {l.label}{l.href.startsWith("https://") && <IconExternal size={14} style={{ color: "var(--mut)" }} />}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Log({ p }: { p: ProjectData }) {
  const { today, logs, loadLog, openDetail } = useBoard();
  const pid = p.project.id;
  useEffect(() => { loadLog(pid); }, [pid, loadLog]);
  const got = logs[pid];
  if (got === undefined) return <div aria-busy="true" aria-label={t("Načítám záznam")} style={{ display: "grid", gap: 8 }}>{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 44 }} />)}</div>;
  if (got === "error") return <p className="err" role="alert">{t("Záznam se nepodařilo načíst.")}</p>;
  const days = logByDay([...p.items, ...got]);
  if (!days.length) return <Empty title={t("Zatím nic.")} />;
  const byId = new Map([...p.items, ...got].map((i) => [i.id, i]));
  return (
    <div className="timeline">
      {days.map((d) => (
        <section key={d.day} aria-label={dayHeading(d.day, today)}>
          <h2 className="glabel">{dayHeading(d.day, today)}</h2>
          <ol className="tl-list">
            {d.entries.map((e) => {
              const it = byId.get(e.id);
              const k = it ? kindOf(it) : { k: "log" as const, label: t("Záznam") };
              return (
                <li key={e.id}>
                  <button type="button" className="tl-item" onClick={() => openDetail(e.id)}>
                    <span className={`tl-ic${e.decision ? " dec" : ""}`} aria-hidden><KindIcon kind={e.decision ? "done" : k.k} size={15} /></span>
                    <span className="tnum tl-time">{pragueTime(e.at)}</span>
                    <span className="tl-text"><span className="sr-only">{e.decision ? t("Rozhodnuto") : k.label}: </span>{czTypo(e.title)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
