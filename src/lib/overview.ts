/**
 * Přehled — the panels under what waits on Martin, picked by Kokpit from what projects already send: what Claude is
 * doing now, his latest messages, status tiles that are not fine, the last lines of the log and ideas waiting for a
 * verdict. Pure (no I/O): the server sends a small bounded feed (`loadOverviewFeed`), the page chooses and orders here.
 * Only active projects; a kind tied to a tab the project has hidden is left out (it would link to a tab not shown).
 * Unit tests: test/unit/overview.test.ts.
 */
import { awaitsReview, isOpen, visibleTabs, type Item, type OverviewFeed, type ProjectData, type Tab } from "./model.ts";
import { activeList, type Progress } from "./progress.ts";

export type { OverviewFeed };

export const EMPTY_FEED: OverviewFeed = { messages: [], log: [], ideas: [], ideasWaiting: {} };

/** Rows a panel shows on a computer; a phone shows fewer (CSS, `.ov-list`). */
export const PANEL_ROWS = 5;
export const PHONE_ROWS = 3;

export type Row<T> = { p: ProjectData; it: T };

const tabsOf = (p: ProjectData) => visibleTabs(p.project, p.items);

/** Active projects that show the tab, by id. */
function withTab(projects: ProjectData[], tab: Tab): Map<string, ProjectData> {
  return new Map(projects.filter((p) => !p.project.archived && tabsOf(p).includes(tab)).map((p) => [p.project.id, p]));
}

/** Address of a project's tab — Teď when the project hides it; `d` opens an item's detail over it. */
export function projectHref(p: ProjectData, tab: Tab, d?: string): string {
  const shown = tabsOf(p).includes(tab) ? tab : "ted";
  const base = shown === "ted" ? `/p/${p.project.slug}` : `/p/${p.project.slug}/${shown}`;
  return d ? `${base}?d=${encodeURIComponent(d)}` : base;
}

/** Právě se dělá: running and queued work across active projects; what waits on Martin first, then the newest change. */
export function workNow(progress: Progress[] | null, projects: ProjectData[]): Row<Progress>[] {
  const byId = new Map(projects.filter((p) => !p.project.archived).map((p) => [p.project.id, p]));
  return activeList((progress ?? []).filter((w) => byId.has(w.projectId)))
    .map((it) => ({ p: byId.get(it.projectId) as ProjectData, it }));
}

/** Where a piece of work leads: a message → Zprávy, anything else → its detail on its tab. */
const TAB_OF: Record<string, Tab> = { decision: "ted", todo: "ukoly", event: "terminy", tile: "stav", plan: "plan", idea: "navrhy", ticket: "jira", post: "prispevky", thread: "fb", group: "skupiny", comment: "komentare", lead: "poptavky" };
export function workHref(p: ProjectData, w: Pick<Progress, "itemKind" | "itemId">): string {
  return w.itemKind === "msg" ? projectHref(p, "zpravy") : projectHref(p, TAB_OF[w.itemKind] ?? "ted", w.itemId);
}

/** Od Clauda: Claude's messages, newest first (never Martin's own). */
export function claudeMessages(feed: OverviewFeed, projects: ProjectData[]): Row<Item>[] {
  const ok = withTab(projects, "zpravy");
  return feed.messages.filter((m) => m.kind === "msg" && m.createdBy === "claude" && ok.has(m.projectId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((it) => ({ p: ok.get(it.projectId) as ProjectData, it }));
}

/** Pozor: status tiles that are not fine — "hoří" (bad) before "pozor" (warn), then project order, then tile order. */
export function attentionTiles(projects: ProjectData[]): Row<Item>[] {
  const ok = withTab(projects, "stav");
  const rank = (i: Item) => (i.body.tone === "bad" ? 0 : 1);
  const order = new Map([...ok.values()].map((p, k) => [p.project.id, k]));
  return [...ok.values()].flatMap((p) => p.items)
    .filter((i) => i.kind === "tile" && isOpen(i) && (i.body.tone === "bad" || i.body.tone === "warn"))
    .sort((a, b) => rank(a) - rank(b) || (order.get(a.projectId) ?? 0) - (order.get(b.projectId) ?? 0)
      || a.sort - b.sort || a.title.localeCompare(b.title, "cs"))
    .map((it) => ({ p: ok.get(it.projectId) as ProjectData, it }));
}

/** Co se stalo: the last log lines across projects, newest first. */
export function logLines(feed: OverviewFeed, projects: ProjectData[]): Row<Item>[] {
  const ok = withTab(projects, "zaznam");
  return feed.log.filter((l) => l.kind === "log" && ok.has(l.projectId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((it) => ({ p: ok.get(it.projectId) as ProjectData, it }));
}

/**
 * Nápady k posouzení: ideas waiting for a verdict, newest change first. `fresher` = the Návrhy tab's own list where it
 * was loaded: an idea answered there leaves the panel at once, without waiting for the next refresh.
 */
export function reviewIdeas(feed: OverviewFeed, projects: ProjectData[], fresher: Record<string, Item[] | "error"> = {}): { rows: Row<Item>[]; total: number } {
  const ok = withTab(projects, "navrhy");
  const rows = feed.ideas
    .map((i) => { const f = fresher[i.projectId]; return (Array.isArray(f) ? f.find((x) => x.id === i.id) : undefined) ?? i; })
    .filter((i) => i.kind === "idea" && ok.has(i.projectId) && awaitsReview(i))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
    .map((it) => ({ p: ok.get(it.projectId) as ProjectData, it }));
  // the count per project from the server, less what was answered here since
  let total = 0;
  for (const pid of ok.keys()) {
    const f = fresher[pid];
    total += Array.isArray(f) ? f.filter(awaitsReview).length : feed.ideasWaiting[pid] ?? 0;
  }
  return { rows, total: Math.max(total, rows.length) };
}
