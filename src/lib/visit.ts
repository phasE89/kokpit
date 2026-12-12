/**
 * Přehled's "Od tvé poslední návštěvy" (owner's approved idea, 9. 12. 2026): since Martin last said "Mám přečteno",
 * (1) what newly waits on him and still does, (2) what Claude finished, (3) Claude's new messages per project. Pure: the
 * server sends a small bounded `Visit` (src/lib/data/visit.ts), progress comes from the page's poll; here the page
 * chooses, drops what was settled on this page since (an answer, "Vyřízeno"), orders and counts. Only active
 * projects; a kind tied to a tab the project hides (Návrhy, Zprávy) is left out. Unit tests: test/unit/visit.test.ts.
 */
import { awaitsReview, ideaState, isOpen, urgencyOf, visibleTabs, type Item, type ProjectData, type Visit, type VisitItem } from "./model.ts";
import { projectHref, workHref } from "./overview.ts";
import type { Progress } from "./progress.ts";
import { dayDiff, dayShort, pragueDay, pragueTime } from "./time.ts";
import { t } from "./i18n.ts";

/** How far back the block looks at most (an older mark counts from VISIT_DAYS ago: "za posledních 7 dní"). */
export const VISIT_DAYS = 7;
/** Rows a section shows on a computer; a phone shows fewer (CSS, `.ov-list`). */
export const VISIT_ROWS = 4;
export const VISIT_PHONE_ROWS = 3;

export type VisitRow = {
  key: string;
  p: ProjectData;
  kind: "decision" | "todo" | "idea" | "work";
  title: string;
  /** Second line: what Claude did (done), the sentence of a piece of work; null = the page says the kind. */
  note: string | null;
  at: string;
  href: string;
  /** Urgent or overdue (red). */
  hot: boolean;
  item?: VisitItem;
};
export type VisitMsgRow = { p: ProjectData; n: number; at: string; href: string };
export type VisitView = {
  since: string;
  capped: boolean;
  waiting: { rows: VisitRow[]; total: number };
  done: { rows: VisitRow[]; total: number };
  messages: { rows: VisitMsgRow[]; total: number };
};

const tabsOf = (p: ProjectData) => visibleTabs(p.project, p.items);
const TAB_OF = { decision: "ted", todo: "ukoly", idea: "navrhy" } as const;

/** Still waits on Martin by what this page knows now (its optimistic items, the Návrhy tab's fresher list). */
function stillWaits(v: VisitItem, p: ProjectData, fresher: Record<string, Item[] | "error">): boolean {
  if (v.kind === "idea") {
    const f = fresher[v.projectId];
    const cur = Array.isArray(f) ? f.find((x) => x.id === v.id) : undefined;
    return !cur || ideaState(cur) === "open";
  }
  const cur = p.items.find((x) => x.id === v.id);
  if (!cur) return true;
  return v.kind === "decision" ? cur.status === "open" : isOpen(cur);
}

/**
 * The block's content, or null when there is nothing (no mark yet, or all three sections empty).
 * `fresher`: the Návrhy tab's lists where loaded (an idea answered there leaves at once).
 */
export function visitView(visit: Visit | undefined, projects: ProjectData[], progress: Progress[] | null, today: string,
  fresher: Record<string, Item[] | "error"> = {}): VisitView | null {
  if (!visit?.since) return null;
  const since = visit.since;
  const active = new Map(projects.filter((p) => !p.project.archived).map((p) => [p.project.id, p]));
  const shows = (p: ProjectData, kind: VisitItem["kind"]) => kind !== "idea" || tabsOf(p).includes("navrhy");
  const after = (iso: string) => Date.parse(iso) > Date.parse(since);

  const itemRow = (v: VisitItem, p: ProjectData, done: boolean): VisitRow => ({
    key: v.id, p, kind: v.kind as VisitRow["kind"], title: v.title, note: done ? v.result : null, at: v.at,
    href: projectHref(p, TAB_OF[v.kind as keyof typeof TAB_OF] ?? "ted", v.id),
    hot: !done && v.kind !== "idea" && urgencyOf(v, today).stripe === "red", item: v,
  });
  const workRow = (w: Progress, p: ProjectData): VisitRow => ({
    key: `w-${w.id}`, p, kind: "work", title: w.nazev, note: w.veta, at: w.updatedAt, href: workHref(p, w), hot: false,
  });

  // (1) newly waits on Martin
  const waiting: VisitRow[] = [];
  for (const v of visit.waiting) {
    const p = active.get(v.projectId);
    if (p && shows(p, v.kind) && stillWaits(v, p, fresher)) waiting.push(itemRow(v, p, false));
  }
  const waitIds = new Set(visit.waiting.map((v) => v.id));
  for (const w of progress ?? []) {
    const p = active.get(w.projectId);
    if (p && w.stav === "ceka-na-tebe" && after(w.updatedAt) && !waitIds.has(w.itemId)) waiting.push(workRow(w, p));
  }
  waiting.sort((a, b) => Number(b.hot) - Number(a.hot) || b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  const waitingTotal = waiting.length + Math.max(0, visit.waitingTotal - visit.waiting.length);

  // (2) Claude finished
  const done: VisitRow[] = [];
  for (const v of visit.done) {
    const p = active.get(v.projectId);
    if (p && shows(p, v.kind)) done.push(itemRow(v, p, true));
  }
  const doneIds = new Set(visit.done.map((v) => v.id));
  for (const w of progress ?? []) {
    const p = active.get(w.projectId);
    if (p && w.stav === "hotovo" && !w.settled && after(w.updatedAt) && !doneIds.has(w.itemId)) done.push(workRow(w, p));
  }
  done.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  const doneTotal = done.length + Math.max(0, visit.doneTotal - visit.done.length);

  // (3) Claude's messages, per project
  const messages: VisitMsgRow[] = [];
  for (const m of visit.messages) {
    const p = active.get(m.projectId);
    if (p && tabsOf(p).includes("zpravy") && m.n > 0) messages.push({ p, n: m.n, at: m.at, href: projectHref(p, "zpravy") });
  }
  messages.sort((a, b) => b.at.localeCompare(a.at));

  if (!waiting.length && !done.length && !messages.length) return null;
  return {
    since, capped: visit.capped,
    waiting: { rows: waiting, total: waitingTotal },
    done: { rows: done, total: doneTotal },
    messages: { rows: messages, total: messages.length },
  };
}

/** "od 9:12" today, "od včera 18:40", "od po 7. 12. 18:40"; capped: "za posledních 7 dní". */
export function sinceText(since: string, capped: boolean, today: string): string {
  if (capped) return t("za posledních {n} dní", { n: VISIT_DAYS });
  const d = pragueDay(since), time = pragueTime(since);
  if (d === today) return t("od {time}", { time });
  if (dayDiff(d, today) === 1) return t("od včera {time}", { time });
  return t("od {day} {time}", { day: dayShort(d, today), time });
}

/** The word under a waiting thing's title: its kind ("Rozhodnutí", "Krok pro tebe", "Úkol pro tebe", "Nápad k posouzení"). */
export function waitingWord(r: Pick<VisitRow, "kind" | "item">): string {
  const v = r.item;
  if (r.kind === "decision") return v?.body.druh === "krok" ? t("Krok pro tebe") : v?.body.druh === "odpověď" ? t("Odpověď ke schválení") : t("Rozhodnutí");
  if (r.kind === "todo") return t("Úkol pro tebe");
  if (r.kind === "idea") return v && awaitsReview(v) ? t("Nápad k posouzení") : t("Nový nápad");
  return t("Čeká na tebe");
}
