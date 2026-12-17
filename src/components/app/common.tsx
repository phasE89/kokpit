"use client";
/** Small shared pieces: session state, theme, project mark, empty state, "Čeká na Clauda". */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useBoard } from "./state";
import { DecisionRow } from "./Rows";
import { IconChevron, IconHourglass, IconWrench } from "../Icons";
import { setAppearanceAction } from "@/app/actions";
import { headline, sessionOf, setupOf, waitingOnClaude, type Item, type Project } from "@/lib/model";
import { useId } from "react";
import { ago, postedAt, stamp } from "@/lib/time";
import { t, tn } from "@/lib/i18n";
import { markOf } from "@/lib/icon";
import { agentOf, agentOfAll, agentVars, type Agent, type AgentVars, type Tier } from "@/lib/agent";

/**
 * The words for the agent of a project (src/lib/agent.ts); several ids = the agent they share, else generic (plural
 * when there are more of them). `tier` "long" only in instruction sentences.
 */
export function useAgent(ids: string | (string | null | undefined)[] | null | undefined, tier: Tier = "short"): AgentVars {
  return agentVars(useAgentKind(ids), tier);
}

/** The agent itself (for a text that differs in the plural). */
export function useAgentKind(ids: string | (string | null | undefined)[] | null | undefined): Agent {
  const { byId } = useBoard();
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((x): x is string => !!x))].flatMap((id) => byId.get(id)?.project ?? []);
  return list.length === 1 ? agentOf(list[0]) : agentOfAll(list);
}

/** The words for the agent across all projects not removed (Přehled's headings, Nastavení). */
export function useAgentAll(tier: Tier = "short"): AgentVars {
  const { active } = useBoard();
  return agentVars(agentOfAll(active.map((d) => d.project)), tier);
}

/**
 * Project mark (`markOf`): the logo (private route, cached by version), else its emoji icon on the project colour
 * (migration 027; a text node, never HTML), else a monogram on it; an hourglass while a project just added is being set
 * up by its session (migration 026) — `real` shows the logo or icon anyway (the logo upload's preview); Kokpit's own
 * project keeps its wrench unless it has a logo. The project's name is always the label next to it, never the mark.
 */
export function ProjectMark({ project, size = 20, real = false }: { project: Project; size?: number; real?: boolean }) {
  const { now } = useBoard();
  const r = Math.round(size * 0.24);
  const kind = markOf(project, !!setupOf(project, now), real);
  if (kind === "setup")
    return (
      <span className="pmark-mono pmark-setup" aria-hidden title={t("{name} — Kokpit projekt nastavuje", { name: project.name })}
            style={{ width: size, height: size, borderRadius: r, background: project.color }}>
        <IconHourglass size={Math.round(size * 0.8)} strokeWidth={size < 24 ? 2.2 : 2} />
      </span>
    );
  // Kokpit's own project: a wrench on its colour — Kokpit's logo is already the app's own mark in the corner
  if (kind === "self") return <span className="pmark-mono pmark-self" aria-hidden title={project.name} style={{ width: size, height: size, borderRadius: r, background: project.color }}><IconWrench size={Math.round(size * 0.86)} viewBox="2.5 4.5 17 17" strokeWidth={2.1} /></span>;
  if (kind === "logo")
    // eslint-disable-next-line @next/next/no-img-element -- private route with ETag, tiny square
    return <img className="pmark-img" src={`/media/logo/${project.slug}?v=${project.logoHash}`} alt="" title={project.name} width={size} height={size} style={{ borderRadius: r }} />;
  // the emoji sits in its own span sized in em (`.pmark-emoji`, ≈ 62 % of the square), so the looks that pin the
  // monogram's font size (Klubovna's header) scale it along
  return (
    <span className={`pmark-mono${kind === "icon" ? " pmark-icon" : ""}`} aria-hidden title={project.name}
          style={{ width: size, height: size, borderRadius: r, background: project.color, fontSize: Math.round(size * 0.5) }}>
      {kind === "icon" ? <span className="pmark-emoji">{project.icon}</span> : project.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Text of the session state: "Claude je u toho · před 2 min" / "Claude teď neběží · naposledy …" / "Relace se zatím nepřihlásila". */
/** "A question of the project waits on your answer", in words — the name of the amber dot on a project's mark (`.proj-ask`). */
export const asksLabel = (asks: number) => tn(asks, "{n} zpráva čeká na tvoji odpověď|{n} zprávy čekají na tvoji odpověď|{n} zpráv čeká na tvoji odpověď");

export function sessionText(project: Project, now: string): string {
  const s = sessionOf(project.heartbeatAt, now);
  if (!s) return t("Relace se zatím nepřihlásila");
  const when = ago(project.heartbeatAt as string, now);
  const a = agentVars(agentOf(project));
  return s.live ? t("{Agent} je u toho · {when}", { ...a, when }) : t("{Agent} teď neběží · naposledy {when}", { ...a, when });
}

/**
 * Session as a dot (green = running, grey = not); the words appear in a tooltip on hover, focus or tap. Visible text
 * only for the exception: the session is not running AND something waits on it.
 */
/** How many things wait on Claude (shown only while the session is not running). */
function waitingCount(items?: Item[]) {
  return items ? waitingOnClaude(items).length + items.filter((i) => i.kind === "todo" && i.owner === "claude" && i.createdBy === "martin" && i.status === "open").length : 0;
}

export function SessionDot({ project, items, onDark, alert = true }: { project: Project; items?: Item[]; onDark?: boolean; alert?: boolean }) {
  const { now } = useBoard();
  const [open, setOpen] = useState(false);
  const id = useId();
  const s = sessionOf(project.heartbeatAt, now);
  const text = sessionText(project, now);
  return (
    <span className="sdot-wrap">
      <button type="button" className={`sdot${s?.live ? " on" : ""}${onDark ? " dark" : ""}`} aria-describedby={id} aria-label={text}
              onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }} onBlur={() => setOpen(false)} />
      <span role="tooltip" id={id} className={`tip-bubble${open ? " show" : ""}`}>{text}</span>
      {alert && <SessionAlert project={project} items={items} />}
    </span>
  );
}

/** The only visible exception of the session state: "Claude neběží · čeká N". */
export function SessionAlert({ project, items }: { project: Project; items?: Item[] }) {
  const { now } = useBoard();
  const s = sessionOf(project.heartbeatAt, now);
  const waiting = waitingCount(items);
  return !s?.live && waiting > 0 ? <span className="sdot-alert">{t("{Agent} neběží · čeká {n}", { ...agentVars(agentOf(project)), n: waiting })}</span> : null;
}

export function SessionState({ project, long }: { project: Project; long?: boolean }) {
  const { now } = useBoard();
  const s = sessionOf(project.heartbeatAt, now);
  if (!s) return <span className="session"><span className="dot" />{long ? t("Relace se zatím nepřihlásila") : t("bez relace")}</span>;
  const when = ago(project.heartbeatAt as string, now);
  const a = agentVars(agentOf(project));
  return (
    <span className={`session${s.live ? " on" : ""}`}>
      <span className="dot" />
      {s.live ? (long ? t("{Agent} je u toho · {when}", { ...a, when }) : t("{Agent} je u toho", a)) : long ? t("{Agent} teď neběží · naposledy {when}", { ...a, when }) : t("naposledy {when}", { when })}
    </span>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children}</div>;
}

/** "Čeká na Clauda: N" — answered and in-progress decisions, folded. */
export function WaitingOnClaude({ items, showProject }: { items: Item[]; showProject?: boolean }) {
  const waiting = waitingOnClaude(items);
  const a = useAgent(waiting.map((i) => i.projectId));
  if (!waiting.length) return null;
  return (
    <details className="fold section" style={{ marginTop: 20 }}>
      <summary>{t("Čeká na {agent4}: {n}", { ...a, n: waiting.length })} <IconChevron size={14} /></summary>
      <ul className="rows" style={{ marginTop: 6 }}>{waiting.map((it) => <DecisionRow key={it.id} it={it} showProject={showProject} />)}</ul>
    </details>
  );
}

/** "Odesláno Claudovi 15:03 · volba · Vzít zpět" after a tap in a list. */
export function useSentToast() {
  const { answer, items } = useBoard();
  const [sent, setSent] = useState<{ id: string; title: string; label: string; at: string } | null>(null);
  const it = sent ? items.find((i) => i.id === sent.id) : null;
  const a = useAgent(it?.projectId);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(null), 20_000);
    return () => clearTimeout(t);
  }, [sent]);
  const toast = sent && it && it.status === "answered" ? (
    <div className="toast fade-in" role="status" style={{ marginTop: 14 }}>
      <strong>{t("Odesláno {agent3}", a)}</strong>
      <span>{t("· {label} · „{title}“", { label: sent.label, title: sent.title })}</span>
      <button type="button" className="link" onClick={() => { void answer(it, null, null); setSent(null); }}>{t("Vzít zpět")}</button>
    </div>
  ) : null;
  return { toast, onSent: (i: Item, label: string) => setSent({ id: i.id, title: i.title, label, at: new Date().toISOString() }) };
}

// ---------------------------------------------------------------------------------------------------------------
// Theme: data-theme on <html> (the server renders it from the account); localStorage is only a quick copy.
// ---------------------------------------------------------------------------------------------------------------
export type Theme = "system" | "light" | "dark";
const listeners = new Set<() => void>();
const readTheme = (): Theme => {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
};
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, readTheme, () => "system" as Theme);
  const set = (t: Theme) => {
    if (t === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    try { if (t === "system") localStorage.removeItem("kokpit-theme"); else localStorage.setItem("kokpit-theme", t); } catch { /* private mode */ }
    void setAppearanceAction({ theme: t }); // kept with the account: an update or another device keeps it (migration 014)
    listeners.forEach((l) => l());
  };
  return [theme, set];
}

/** "Čekají na tebe 7 věcí, 3 spěchají." — the urgent count in red. */
export function Headline({ list, level = 1 }: { list: Item[]; level?: 1 | 2 }) {
  const { today } = useBoard();
  const h = headline(list, today);
  const Tag = level === 1 ? "h1" : "h2";
  return (
    <Tag className="headline" aria-live="polite" style={{ marginTop: 4 }}>
      {h.lead}{h.hot ? <>, <span className="hot">{h.hot}{"\u00a0"}{h.hotWord}</span>.</> : "."}
    </Tag>
  );
}

/** When an item came out or the session last changed it (Teď): small and quiet, the full times in the tooltip. */
export function PostedAt({ it }: { it: Pick<Item, "createdAt" | "updatedAt"> }) {
  const { now } = useBoard();
  const at = it.updatedAt > it.createdAt ? it.updatedAt : it.createdAt;
  const title = it.updatedAt > it.createdAt
    ? t("vzniklo {created} · změněno {changed}", { created: stamp(it.createdAt, now), changed: stamp(it.updatedAt, now) })
    : t("vzniklo {created}", { created: stamp(it.createdAt, now) });
  return <time className="posted tnum" dateTime={at} title={title}>{postedAt(at, now)}</time>;
}
