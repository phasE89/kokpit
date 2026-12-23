/**
 * Kokpit data model and the pure logic of the pages: urgency, the "Teď" list, headline, counts, sorting, decisions,
 * tiles, session state, log. No I/O. Unit tests: test/unit/model.test.ts. Shapes of `body`: docs/datovy-model.md.
 */
import type { ClaudeUsage } from "./usage.ts";
import type { EffortId, ModelId, WorkSettings } from "./msgsettings.ts";
import { dayDiff, plusDays, pragueDay } from "./time.ts";
import { t, tk, tn } from "./i18n.ts";
import { safeHref, safeImageSrc } from "./safe.ts";
import type { Sound } from "./sound.ts";

/** `msg` = a message between Martin and the session (written only through /api/v1/messages and the Zprávy tab). */
/** `post` = a post for a social network (the Příspěvky tab, migration 034; src/lib/posts.ts). */
/** `thread`, `group`, `comment`, `lead` = the social-network desk (migration 039; src/lib/social.ts). */
export type ItemKind = "decision" | "todo" | "plan" | "event" | "tile" | "log" | "idea" | "msg" | "ticket" | "post" | "thread" | "group" | "comment" | "lead";
export type ItemStatus = "open" | "answered" | "working" | "done" | "dropped";
export type Owner = "martin" | "claude";
export type Tone = "ok" | "warn" | "bad" | "info";

export const KINDS: readonly ItemKind[] = ["decision", "todo", "plan", "event", "tile", "log", "idea", "ticket", "post", "thread", "group", "comment", "lead"];
export const STATUSES: readonly ItemStatus[] = ["open", "answered", "working", "done", "dropped"];

export type Item = {
  id: string;
  projectId: string;
  kind: ItemKind;
  key: string | null;
  owner: Owner | null;
  area: string | null;
  grp: string | null;
  title: string;
  body: Record<string, unknown>;
  status: ItemStatus;
  /** 0 normal, 1 important, 2 urgent */
  priority: number;
  /** Prague day `YYYY-MM-DD` */
  due: string | null;
  sort: number;
  answer: string | null;
  answerNote: string | null;
  answeredAt: string | null;
  /** Who should do it (Martin's message, his task for Claude, the model sent with his answer); null = Auto. */
  model?: ModelId | null;
  /** How thoroughly (the helper's `effort`), same rules as `model`; null = Auto. */
  effort?: EffortId | null;
  result: string | null;
  doneAt: string | null;
  createdBy: Owner;
  createdAt: string;
  updatedAt: string;
  /** Browser only: a change sent to the server that has not come back yet (optimistic render). */
  pending?: boolean;
};

export type Area = { code: string; label: string; flag: string | null };
/** Who set a project's logo: the owner (Nastavení, script), the page from the picked folder, or the project's session. */
export type LogoBy = "owner" | "folder" | "session";
export type Link = { label: string; href: string };

export type Project = {
  id: string;
  slug: string;
  name: string;
  color: string;
  color2: string | null;
  description: string;
  sort: number;
  areas: Area[];
  links: Link[];
  primaryMetric: string | null;
  heartbeatAt: string | null;
  archived: boolean;
  tokenHint: string | null;
  tokenCreatedAt: string | null;
  /** Version of the logo (served by /media/logo/<slug>?v=…); null = the icon or the monogram. */
  logoHash: string | null;
  /** Who set the logo (migration 027): the owner's wins over a session's; null = no logo. Missing = the owner's. */
  logoBy?: LogoBy | null;
  /** One emoji on the project's colour when there is no logo (migration 027, src/lib/icon.ts); null = the letter. */
  icon?: string | null;
  /** Claude's messages newer than Martin's last visit of the Zprávy tab. */
  unreadMsgs: number;
  /** Claude's questions that wait on Martin's answer (a message with quick replies, not answered yet); missing = 0. */
  waitingAsks?: number;
  /** Push notifications for this project (all of Martin's devices). */
  push: boolean;
  /** Kokpit's own project (migration 021): the channel to the Claude in Kokpit's folder. */
  isSelf?: boolean;
  /** Tabs the project shows (Martin's choice in Nastavení); null = the default (`visibleTabs`). */
  tabs: Tab[] | null;
  /** Jira tickets as a separate panel on Teď (Nastavení; default off). */
  nowTickets: boolean;
  /** The project's work settings — model and effort the session hands work to helpers with (migration 013). */
  work: WorkSettings;
  /**
   * First setup by the session (migration 026, `setupOf`): null = added, the session has not checked in yet; a future
   * time = being set up, done by itself then; a past time = done. Missing = done (data from before the migration).
   */
  setupDoneAt?: string | null;
  /**
   * The agent its client reported (migration 028, src/lib/agent.ts): a name, "" = not told, null = never reported
   * (Claude when the project ever sent a heartbeat). Missing = null.
   */
  agent?: string | null;
};

export type Metric = {
  key: string;
  /** "" = whole project */
  area: string;
  label: string;
  grp: string;
  value: number;
  unit: string;
  good: "up" | "down" | "none";
  sort: number;
  /** A running total: daily increments make sense (Čísla → Za den). */
  cumulative: boolean;
  updatedAt: string;
};

/** History of one metric (and area): days ascending, one value per day. */
export type Series = { key: string; area: string; days: string[]; values: number[] };

export type ProjectData = { project: Project; items: Item[]; metrics: Metric[]; series: Series[] };
/** `pushKey`: the public VAPID key when push is configured on the server (the page sets it, not the loader).
 *  `usage`: Claude plan usage sent from Martin's computer (left panel); null = nothing came yet. */
/** `remotePermits`: Claude Code's permission prompts may be answered from Kokpit (Nastavení; migration 022). */
/** `visit`: Přehled's "Od tvé poslední návštěvy" (`loadVisit`, src/lib/visit.ts; migration 024). */
export type Dashboard = { now: string; today: string; projects: ProjectData[]; pushKey?: string | null; usage?: ClaudeUsage | null; limitWarn?: boolean; pushMessages?: boolean; remotePermits?: boolean; soundHash?: string | null; askSound?: Sound; overview?: OverviewFeed; visit?: Visit };

/** One thing of "Od tvé poslední návštěvy": a decision, Martin's task or an idea (light: no body but `druh`, `volby`). */
export type VisitItem = Pick<Item, "id" | "projectId" | "kind" | "title" | "status" | "answer" | "priority" | "due" | "body" | "result"> & {
  /** When it began to wait on Martin (created; an idea awaiting review: its last change) / when Claude finished it. */
  at: string;
};

/**
 * What changed since Martin last said "Mám přečteno" (`settings.visit_mark`), from the server: things that newly wait on
 * him and still do, things Claude finished, Claude's messages per project. Progress rows come from the page's poll.
 * Each list is the newest VISIT_MAX at most; `*Total` counts all of them.
 */
export type Visit = {
  /** The stored mark (null only before the first load set it). */
  mark: string | null;
  /** The boundary used: the mark, but at most VISIT_DAYS back (`capped`). */
  since: string | null;
  capped: boolean;
  waiting: VisitItem[];
  waitingTotal: number;
  done: VisitItem[];
  doneTotal: number;
  messages: { projectId: string; n: number; at: string }[];
};

/** What the dashboard carries for the overview's panels (`loadOverviewFeed`, src/lib/overview.ts): a few light items
 *  of active projects, bodies cut short — never whole bodies or images. */
export type OverviewFeed = {
  /** Claude's latest messages (`body.text` cut short, nothing else of the body). */
  messages: Item[];
  /** The newest log lines (title and result cut short). */
  log: Item[];
  /** Ideas waiting for Martin's verdict (`awaitsReview`): score, benefit, captions of the answer buttons. */
  ideas: Item[];
  /** How many ideas wait in each project (the feed carries only a few of them). */
  ideasWaiting: Record<string, number>;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export const isOpen = (i: Pick<Item, "status">) => i.status !== "done" && i.status !== "dropped";

// ---------------------------------------------------------------------------------------------------------------
// Areas and links of a project (stored as jsonb)
// ---------------------------------------------------------------------------------------------------------------

export function parseAreas(v: unknown): Area[] {
  const out: Area[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(v) ? v : []) {
    const o = obj(raw);
    const code = str(o.code)?.trim();
    if (!code || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(code) || seen.has(code)) continue;
    seen.add(code);
    const flag = str(o.flag)?.trim().toUpperCase() ?? null;
    out.push({ code, label: str(o.label)?.trim().slice(0, 40) || code, flag: flag && /^[A-Z]{2}$/.test(flag) ? flag : null });
  }
  return out.slice(0, 12);
}

export function parseLinks(v: unknown): Link[] {
  const out: Link[] = [];
  for (const raw of Array.isArray(v) ? v : []) {
    const o = obj(raw);
    const href = safeHref(o.href);
    const label = str(o.label)?.trim().slice(0, 60);
    if (href && label) out.push({ label, href });
  }
  return out.slice(0, 30);
}

// ---------------------------------------------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------------------------------------------

export type OptionTone = "primary" | "neutral" | "danger";
export type Option = { id: string; label: string; tone: OptionTone };
export type Image = { popis: string; src: string };
/** A proposed e-mail (`body.mail` of a decision or a message): plain text. */
export type Mail = { od: string | null; komu: string; predmet: string; text: string; pocet: number | null };
export function mailOf(v: unknown): Mail | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" && x.trim() ? x : null);
  const komu = s(o.komu), predmet = s(o.predmet), text = s(o.text);
  if (!komu || !predmet || !text) return null;
  return { od: s(o.od), komu, predmet, text, pocet: typeof o.pocet === "number" && Number.isInteger(o.pocet) && o.pocet > 0 ? o.pocet : null };
}
export type Decision = {
  /** Label of the kind: "Rozhodnutí", "Odpověď ke schválení", "Krok pro tebe" */
  druh: string;
  co: string | null;
  navrh: string | null;
  proc: string | null;
  /** One sentence why it matters (the line under the title); otherwise the start of `navrh`. */
  dopad: string | null;
  /** Exact text that will be sent (pre-wrap). */
  text: string | null;
  obrazky: Image[];
  /** A proposed e-mail, shown as an e-mail card (`body.mail`). */
  mail: Mail | null;
  /** Only the first `primary` keeps the tone (one main action per row). */
  options: Option[];
  /** First load only: start of the proposal when there is no `dopad`; details not loaded yet. */
  lead: string | null;
  more: boolean;
};

export const DRUH: Record<string, string> = { "rozhodnutí": tk("Rozhodnutí"), "odpověď": tk("Odpověď ke schválení"), "krok": tk("Krok pro tebe") };
/** Reserved answer id of "Napsat jinak…" — accepted only with a note. */
export const OTHER = "other";
export const NOTE_MAX = 2000;
export const OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,39}$/;

export function decisionOf(it: Pick<Item, "body">): Decision {
  const b = it.body;
  const seen = new Set<string>();
  let primary = false;
  const options: Option[] = [];
  for (const raw of Array.isArray(b.options) ? b.options : []) {
    const o = obj(raw);
    const id = typeof o.id === "string" ? o.id : null;
    const label = str(o.label)?.trim();
    if (!id || !OPTION_ID.test(id) || !label || id === OTHER || seen.has(id)) continue;
    seen.add(id);
    let tone: OptionTone = o.tone === "danger" ? "danger" : o.tone === "primary" ? "primary" : "neutral";
    if (tone === "primary") {
      if (primary) tone = "neutral";
      else primary = true;
    }
    options.push({ id, label, tone });
  }
  const obrazky: Image[] = [];
  for (const raw of Array.isArray(b.obrazky) ? b.obrazky : []) {
    const o = obj(raw);
    // a data URI, or an uploaded asset (served by /media/asset/<id>)
    const src = safeImageSrc(o.src) ?? (typeof o.asset === "string" && /^[0-9a-f-]{36}$/.test(o.asset) ? `/media/asset/${o.asset}` : null);
    if (src && obrazky.length < 2) obrazky.push({ popis: str(o.popis) ?? "", src });
  }
  const druh = str(b.druh);
  return {
    druh: druh ? (DRUH[druh] ? t(DRUH[druh]) : druh) : t("Rozhodnutí"),
    co: str(b.co), navrh: str(b.navrh), proc: str(b.proc), dopad: str(b.dopad), text: str(b.text),
    obrazky, mail: mailOf(b.mail), options, lead: str(b._lead), more: b._more === true,
  };
}

/** Client-side check of an answer — same rules as the server: an option, or "other" with a note; note ≤ 2000. */
export function answerError(d: Pick<Decision, "options">, answer: string, note: string | null): string | null {
  const n = (note ?? "").trim();
  if (n.length > NOTE_MAX) return t("Poznámka má nejvýš {max} znaků.", { max: NOTE_MAX });
  if (answer === OTHER) return n ? null : t("Napiš, jak to udělat jinak.");
  return d.options.some((o) => o.id === answer) ? null : t("Taková volba tu není — obnov stránku.");
}

export function answerLabel(d: Pick<Decision, "options">, answer: string | null): string | null {
  if (!answer) return null;
  if (answer === OTHER) return t("Jinak");
  return d.options.find((o) => o.id === answer)?.label ?? answer;
}

export function primaryOption(d: Pick<Decision, "options">): Option | null {
  return d.options.find((o) => o.tone === "primary") ?? null;
}

/** Decisions waiting on Claude (answered or being executed), oldest answer first. */
export function waitingOnClaude(items: Item[]): Item[] {
  return items
    .filter((i) => i.kind === "decision" && (i.status === "answered" || i.status === "working"))
    .sort((a, b) => (a.answeredAt ?? a.updatedAt).localeCompare(b.answeredAt ?? b.updatedAt));
}

// ---------------------------------------------------------------------------------------------------------------
// Urgency and the "Teď" list
// ---------------------------------------------------------------------------------------------------------------

/** Stripe colour: red only "spěchá / po termínu", amber "důležité / dnes", grey the rest. */
export type Stripe = "red" | "amber" | "grey";
export type Urgency = { rank: 0 | 1 | 2 | 3; stripe: Stripe; tag: string | null };

/**
 * (0) urgent (priority 2), (1) overdue or due today, (2) important (priority 1), (3) the rest. A word label only for
 * the first two levels ("spěchá", "po termínu", "dnes"): Czech, compared by the rows; shown with `t(tag)`.
 */
export function urgencyOf(it: Pick<Item, "priority" | "due" | "status" | "kind">, today: string): Urgency {
  if (it.priority >= 2) return { rank: 0, stripe: "red", tag: tk("spěchá") };
  if (it.due && isOpen(it) && !(it.kind === "decision" && it.status !== "open")) {
    const d = dayDiff(today, it.due);
    if (d < 0) return { rank: 1, stripe: "red", tag: tk("po termínu") };
    if (d === 0) return { rank: 1, stripe: "amber", tag: tk("dnes") };
  }
  if (it.priority === 1) return { rank: 2, stripe: "amber", tag: null };
  return { rank: 3, stripe: "grey", tag: null };
}

/**
 * What waits on Martin: open decisions, open events overdue or today, Martin's todos overdue, today, important or
 * urgent. Order: urgency rank; within it the due day (earlier first), then age (oldest first).
 */
export function nowList(items: Item[], today: string): Item[] {
  const due = (i: Item) => !!i.due && dayDiff(today, i.due) <= 0;
  return items
    .filter((i) =>
      (i.kind === "decision" && i.status === "open")
      || (i.kind === "event" && isOpen(i) && due(i))
      || (i.kind === "ticket" && isOpen(i) && i.priority >= 2)
      || (i.kind === "todo" && i.owner === "martin" && isOpen(i) && (due(i) || i.priority >= 1)))
    .sort((a, b) => urgencyOf(a, today).rank - urgencyOf(b, today).rank
      || (a.due ?? "9999").localeCompare(b.due ?? "9999")
      || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Headline in two parts so the page can colour the urgent count: lead "Čekají na tebe 3 věci", hot 1, hotWord "spěchá". */
export function headline(list: Item[], today: string): { lead: string; hot: number; hotWord: string } {
  if (!list.length) return { lead: t("Nic nečeká"), hot: 0, hotWord: "" };
  const n = list.length;
  const hot = list.filter((i) => urgencyOf(i, today).stripe === "red").length;
  return {
    lead: tn(n, "Čeká na tebe {n} věc|Čekají na tebe {n} věci|Čeká na tebe {n} věcí"),
    hot,
    hotWord: tn(hot, "spěchá|spěchají|spěchá"),
  };
}

/** "Čekají na tebe 3 věci, 1 spěchá." / "Nic nečeká." (spěchá = red stripe). */
export function nowHeadline(list: Item[], today: string): string {
  if (!list.length) return t("Nic nečeká.");
  const n = list.length;
  const hot = list.filter((i) => urgencyOf(i, today).stripe === "red").length;
  const head = tn(n, "Čeká na tebe {n} věc|Čekají na tebe {n} věci|Čeká na tebe {n} věcí");
  return hot ? `${head}, ${hot} ${tn(hot, "spěchá|spěchají|spěchá")}.` : `${head}.`;
}

/** Counts on tabs: Teď (rows waiting), Úkoly (my open), Termíny (overdue and today). */
export function tabCounts(items: Item[], today: string) {
  return {
    ted: nowList(items, today).length,
    ukoly: items.filter((i) => i.kind === "todo" && i.owner === "martin" && isOpen(i)).length,
    terminy: items.filter((i) => i.kind === "event" && i.due && isOpen(i) && dayDiff(today, i.due) <= 0).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Todos and events
// ---------------------------------------------------------------------------------------------------------------

/** Open: overdue → today → priority → due → sort → age; closed (done/dropped) newest first. */
export function sortTodos(items: Item[], today: string): { open: Item[]; closed: Item[] } {
  const open = items.filter(isOpen);
  const closed = items.filter((i) => !isOpen(i));
  const when = (i: Item) => (!i.due ? 2 : dayDiff(today, i.due) < 0 ? 0 : dayDiff(today, i.due) === 0 ? 1 : 2);
  open.sort((a, b) => when(a) - when(b) || b.priority - a.priority
    || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.sort - b.sort || a.createdAt.localeCompare(b.createdAt));
  closed.sort((a, b) => (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt));
  return { open, closed };
}

/** Events with a date: open ascending (overdue first by nature), done separately newest first. */
export function sortEvents(items: Item[]): { open: Item[]; done: Item[] } {
  const ev = items.filter((i) => i.kind === "event" && i.due);
  return {
    open: ev.filter(isOpen).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || a.sort - b.sort),
    done: ev.filter((i) => i.status === "done").sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? "")),
  };
}

/**
 * Dated things for the 14-day timeline: open events, Martin's open todos and open decisions with a due day, from
 * anything overdue up to today + 13. Returns days (14) and the overdue bucket.
 */
export function timeline(items: Item[], today: string, days = 14): { overdue: Item[]; days: { day: string; items: Item[] }[] } {
  const dated = items.filter((i) => i.due && isOpen(i)
    && (i.kind === "event" || (i.kind === "todo" && i.owner === "martin") || (i.kind === "decision" && i.status === "open")));
  const overdue = dated.filter((i) => dayDiff(today, i.due as string) < 0).sort((a, b) => (a.due as string).localeCompare(b.due as string));
  const out = Array.from({ length: days }, (_, k) => ({ day: plusDays(today, k), items: [] as Item[] }));
  for (const i of dated) {
    const k = dayDiff(today, i.due as string);
    if (k >= 0 && k < days) out[k].items.push(i);
  }
  for (const d of out) d.items.sort((a, b) => urgencyOf(a, today).rank - urgencyOf(b, today).rank || a.title.localeCompare(b.title, "cs"));
  return { overdue, days: out };
}

// ---------------------------------------------------------------------------------------------------------------
// Tiles, session, plan, log
// ---------------------------------------------------------------------------------------------------------------

export type Tile = { id: string; label: string; value: string; tone: Tone | null; note: string | null; href: string | null };

/** Tiles by group (`grp`, none = "Ostatní"), groups by smallest sort then name. */
export function groupTiles(items: Item[]): { grp: string; tiles: Tile[] }[] {
  const tiles = items.filter((i) => i.kind === "tile" && isOpen(i))
    .sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title, "cs"));
  const groups = new Map<string, { min: number; tiles: Tile[] }>();
  for (const x of tiles) {
    const g = x.grp ?? t("Ostatní");
    const tone = x.body.tone;
    const tile: Tile = {
      id: x.id,
      label: x.title,
      value: typeof x.body.value === "number" ? String(x.body.value) : str(x.body.value) ?? "—",
      tone: tone === "ok" || tone === "warn" || tone === "bad" || tone === "info" ? tone : null,
      note: str(x.body.note),
      href: safeHref(x.body.href),
    };
    const cur = groups.get(g);
    if (cur) { cur.tiles.push(tile); cur.min = Math.min(cur.min, x.sort); }
    else groups.set(g, { min: x.sort, tiles: [tile] });
  }
  return [...groups.entries()]
    .sort((a, b) => a[1].min - b[1].min || a[0].localeCompare(b[0], "cs"))
    .map(([grp, v]) => ({ grp, tiles: v.tiles }));
}

/** Minutes without a heartbeat after which the session counts as not running. */
export const HEARTBEAT_STALE_MIN = 15;

export type Session = { live: boolean; minutes: number } | null;

/** Session state from the last heartbeat: live up to 15 minutes; null = never seen. Future time = right now. */
export function sessionOf(heartbeatAt: string | null, now: string): Session {
  const at = heartbeatAt ? Date.parse(heartbeatAt) : NaN;
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((Date.parse(now) - at) / 60_000));
  return { live: minutes <= HEARTBEAT_STALE_MIN, minutes };
}

/** How long the first setup may take after the session's first heartbeat before it counts as done by itself. */
export const SETUP_MAX_MIN = 30;

/**
 * The first setup of a project just added (migration 026), read against `now`: "waiting" = no session has checked in
 * yet, "running" = the session is on it (until `setupDoneAt`), null = done. Kokpit's own project and a removed one
 * never are in setup.
 */
export function setupOf(project: { setupDoneAt?: string | null; isSelf?: boolean; archived?: boolean }, now: string): "waiting" | "running" | null {
  if (project.setupDoneAt === undefined || project.isSelf || project.archived) return null;
  if (project.setupDoneAt === null) return "waiting";
  const at = Date.parse(project.setupDoneAt);
  return Number.isFinite(at) && at > Date.parse(now) ? "running" : null;
}

/** Tabs a project in its first setup shows: Teď (the setup panel) and Zprávy (the owner can always write to it). */
export const SETUP_TABS: Tab[] = ["ted", "zpravy"];

/** The tabs the project shows now: in its first setup only `SETUP_TABS`, else `visibleTabs`. */
export function projectTabs(project: Pick<Project, "tabs" | "setupDoneAt" | "isSelf"> & { archived?: boolean }, items: Pick<Item, "kind" | "status">[], now: string): Tab[] {
  return setupOf(project, now) ? SETUP_TABS : visibleTabs(project, items);
}

export type Plan = {
  title: string | null;
  stav: string | null;
  milnik: string | null;
  milnikDatum: string | null;
  hotovo: string[];
  poznamka: string | null;
};

export function planOf(it: Item | undefined): Plan {
  const b = it?.body ?? {};
  const md = typeof b.milnik_datum === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.milnik_datum) ? b.milnik_datum : null;
  return {
    title: it?.title ?? null,
    stav: str(b.stav),
    milnik: str(b.milnik),
    milnikDatum: md,
    hotovo: Array.isArray(b.hotovo) ? b.hotovo.filter((x): x is string => typeof x === "string" && !!x.trim()) : [],
    poznamka: str(b.poznamka),
  };
}

/** A plan "runs" (stav starting "Naostro"/"Běží"/"Hotovo") — shown as a positive state word. */
export const planLive = (stav: string | null) => !!stav && /^\s*(naostro|běží|spuštěno)/i.test(stav);

export type LogEntry = { id: string; at: string; title: string; result: string | null; decision: boolean; area: string | null };

/** Log: `log` items and closed decisions, newest first, at most `max`, grouped by Prague day. */
export function logByDay(items: Item[], max = 60): { day: string; entries: LogEntry[] }[] {
  const entries: LogEntry[] = [];
  for (const i of items) {
    if (i.kind === "log") entries.push({ id: i.id, at: i.createdAt, title: i.title, result: i.result, decision: false, area: i.area });
    else if (i.kind === "decision" && !isOpen(i))
      entries.push({ id: i.id, at: i.doneAt ?? i.updatedAt, title: i.title, result: i.status === "dropped" ? t("Staženo") : i.result, decision: true, area: i.area });
  }
  entries.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  const out: { day: string; entries: LogEntry[] }[] = [];
  for (const e of entries.slice(0, max)) {
    const day = pragueDay(e.at);
    const last = out[out.length - 1];
    if (last && last.day === day) last.entries.push(e);
    else out.push({ day, entries: [e] });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Tabs of a project page
// ---------------------------------------------------------------------------------------------------------------

export const TABS = ["ted", "zpravy", "ukoly", "jira", "prispevky", "fb", "skupiny", "komentare", "poptavky", "rust", "plan", "navrhy", "cisla", "terminy", "stav", "zaznam"] as const;
export type Tab = (typeof TABS)[number];
export const TAB_LABEL: Record<Tab, string> = {
  ted: tk("Teď"), zpravy: tk("Zprávy"), ukoly: tk("Úkoly"), jira: "Jira", prispevky: tk("Příspěvky"), fb: tk("Zprávy ze sítí"), skupiny: tk("Skupiny"), komentare: tk("Komentáře"), poptavky: tk("Poptávky"), rust: tk("Růst"), plan: tk("Plán"), navrhy: tk("Návrhy"), cisla: tk("Čísla"), terminy: tk("Termíny"), stav: tk("Stav"), zaznam: tk("Záznam"),
};
/**
 * Tabs a project shows, in TABS order. Martin's choice (`project.tabs`) wins; without it all but Jira and Příspěvky —
 * Jira while the project has open tickets, Příspěvky while it has a post that is not taken down. Teď is always there
 * (a hidden tab's address goes to it).
 */
export function visibleTabs(project: Pick<Project, "tabs">, items: Pick<Item, "kind" | "status">[]): Tab[] {
  if (project.tabs) return TABS.filter((t) => t === "ted" || project.tabs!.includes(t));
  const tickets = items.some((i) => i.kind === "ticket" && i.status !== "done" && i.status !== "dropped");
  const has = (kind: ItemKind) => items.some((i) => i.kind === kind && i.status !== "dropped");
  const posts = has("post");
  // the social desk (039): each card while the project has something for it; Růst with the posts it measures
  const when: Partial<Record<Tab, boolean>> = { jira: tickets, prispevky: posts, fb: has("thread"), skupiny: has("group"), komentare: has("comment"), poptavky: has("lead"), rust: posts };
  return TABS.filter((t) => when[t] ?? true);
}

/** The phone's bottom bar: Teď and the next three visible tabs by this preference; the rest go under „Víc“. */
const BAR_PREF: Tab[] = ["ted", "zpravy", "ukoly", "jira", "prispevky", "fb", "poptavky", "skupiny", "komentare", "rust", "cisla", "terminy", "plan", "navrhy", "stav", "zaznam"];
export function barTabs(visible: Tab[]): { bar: Tab[]; more: Tab[] } {
  const bar = BAR_PREF.filter((t) => visible.includes(t)).slice(0, 4);
  return { bar, more: visible.filter((t) => !bar.includes(t)) };
}

export const isTab = (s: string | undefined): s is Tab => !!s && (TABS as readonly string[]).includes(s);

/**
 * A project's row in the left menu (Shell.tsx `RailProject`) has two targets: its name opens `MENU_NAME_TAB`, the rest
 * of the row `MENU_ROW_TAB`. The owner can change both (settings.appearance `menuName` / `menuRow`).
 */
export const MENU_NAME_TAB: Tab = "ted";
export const MENU_ROW_TAB: Tab = "zpravy";
/** The tab a menu click opens: the chosen one when the project shows it, else the project's first tab (Teď). */
export function menuTab(want: Tab, shown: readonly Tab[]): Tab {
  return shown.includes(want) ? want : shown[0] ?? "ted";
}

/** App routes, all rendered by one page: "/", "/p/<slug>[/<tab>]", "/nastaveni", "/novy-projekt". */
export type Route =
  | { view: "overview" }
  | { view: "project"; slug: string; tab: Tab }
  | { view: "settings" }
  | { view: "new" }
  | { view: "missing" };

/** Cookie with the slug of the last opened project (not a secret; the server only uses it if the project exists). */
export const LAST_PROJECT_COOKIE = "kokpit-posledni";

export function parseRoute(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (!parts.length) return { view: "overview" };
  if (parts[0] === "nastaveni" && parts.length === 1) return { view: "settings" };
  if (parts[0] === "novy-projekt" && parts.length === 1) return { view: "new" };
  if (parts[0] === "p" && parts[1] && parts.length <= 3) {
    if (parts.length === 3 && !isTab(parts[2])) return { view: "missing" };
    return { view: "project", slug: parts[1], tab: isTab(parts[2]) ? parts[2] : "ted" };
  }
  return { view: "missing" };
}

export function routePath(r: Route): string {
  switch (r.view) {
    case "overview": return "/";
    case "settings": return "/nastaveni";
    case "new": return "/novy-projekt";
    case "project": return r.tab === "ted" ? `/p/${r.slug}` : `/p/${r.slug}/${r.tab}`;
    default: return "/";
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Ideas (kind "idea"): the project's backlog; Martin answers Udělat / Později / Nedělat like a decision
// ---------------------------------------------------------------------------------------------------------------

export const IDEA_OPTIONS: Option[] = [
  { id: "udelat", label: tk("Udělat"), tone: "primary" },
  { id: "pozdeji", label: tk("Později"), tone: "neutral" },
  { id: "nedelat", label: tk("Nedělat"), tone: "danger" },
];

export type IdeaAnswerId = "udelat" | "pozdeji" | "nedelat";
/** Own captions of the three answer buttons (`body.volby`); the answer values stay udelat / pozdeji / nedelat. */
export type IdeaVolby = Partial<Record<IdeaAnswerId, string>>;
export const VOLBY_MAX = 24;

/** The three answer options with the idea's own captions where it has them. */
export function ideaOptions(volby?: IdeaVolby | null): Option[] {
  return IDEA_OPTIONS.map((o) => ({ ...o, label: volby?.[o.id as IdeaAnswerId] ?? t(o.label) }));
}

export type IdeaState = "done" | "working" | "chosen" | "open" | "later" | "no" | "dropped";
export const IDEA_STATES: { key: IdeaState; label: string }[] = [
  { key: "done", label: tk("Hotovo") }, { key: "working", label: tk("Dělá se") }, { key: "chosen", label: tk("Zadáno") },
  { key: "open", label: tk("Návrh") }, { key: "later", label: tk("Později") }, { key: "no", label: tk("Nedělat") },
];

/** One state for the backlog view: done, being done, chosen to do, proposal, later, no. */
export function ideaState(it: Pick<Item, "status" | "answer">): IdeaState {
  if (it.status === "done") return "done";
  if (it.status === "dropped") return "dropped";
  if (it.status === "working") return "working";
  if (it.status === "answered") return it.answer === "udelat" ? "chosen" : it.answer === "pozdeji" ? "later" : it.answer === "nedelat" ? "no" : "open";
  return "open";
}

/** Label of a state for this idea: chosen / later / no use the idea's own captions of the answer buttons. */
export function ideaStateLabel(s: IdeaState, volby?: IdeaVolby | null): string {
  const label = IDEA_STATES.find((x) => x.key === s)?.label;
  const base = label ? t(label) : "";
  const id = s === "chosen" ? "udelat" : s === "later" ? "pozdeji" : s === "no" ? "nedelat" : null;
  return (id && volby?.[id]) || base;
}

export type IdeaSection = { nadpis: string; text: string };
/** w, h: pixel size of the full image (added by the detail load) — reserves the box, no jump while loading. */
export type IdeaImage = { popis: string; asset: string; w: number | null; h: number | null };
export type Idea = {
  skore: number | null;
  pracnost: string | null;
  prinos: string | null;
  oddily: IdeaSection[];
  cisla: { label: string; value: string; note: string | null }[];
  metrika: { label: string; ted: string; cil: string } | null;
  obrazky: IdeaImage[];
  stavPoznamka: string | null;
  volby: IdeaVolby | null;
  /** Short state chip ("hotovo na zkoušku"). */
  stitek: string | null;
  /** First image (light payload) for the card thumbnail. */
  thumb: string | null;
};

const ASSET_ID = /^[0-9a-f-]{36}$/;
const posInt = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 4096 ? v : null);

function volbyOf(v: unknown): IdeaVolby | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const out: IdeaVolby = {};
  for (const k of ["udelat", "pozdeji", "nedelat"] as const) { const t = str(r[k]); if (t) out[k] = t; }
  return Object.keys(out).length ? out : null;
}

export function ideaOf(it: Pick<Item, "body">): Idea {
  const b = it.body;
  const sk = Number(b.skore);
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const o = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const obrazky = arr(b.obrazky).map(o).filter((x) => typeof x.asset === "string" && ASSET_ID.test(x.asset))
    .map((x) => ({ popis: str(x.popis) ?? "", asset: String(x.asset), w: posInt(x._w), h: posInt(x._h) }));
  const m = o(b.metrika);
  return {
    skore: Number.isFinite(sk) && sk >= 1 && sk <= 10 ? Math.round(sk) : null,
    pracnost: str(b.pracnost),
    prinos: str(b.prinos),
    oddily: arr(b.oddily).map(o).filter((x) => str(x.nadpis) && str(x.text)).map((x) => ({ nadpis: String(x.nadpis), text: String(x.text) })),
    cisla: arr(b.cisla).map(o).filter((x) => str(x.label) && (typeof x.value === "number" || str(x.value)))
      .map((x) => ({ label: String(x.label), value: String(x.value), note: str(x.note) })),
    metrika: str(m.label) && (str(m.ted) || typeof m.ted === "number") && (str(m.cil) || typeof m.cil === "number")
      ? { label: String(m.label), ted: String(m.ted), cil: String(m.cil) } : null,
    obrazky,
    stavPoznamka: str(b.stav_poznamka),
    volby: volbyOf(b.volby),
    stitek: str(b.stitek),
    thumb: typeof b._thumb === "string" && ASSET_ID.test(b._thumb) ? b._thumb : obrazky[0]?.asset ?? null,
  };
}

/** Ideas sorted for the backlog: score (high first), then title. */
export function sortIdeas(items: Item[]): Item[] {
  return [...items].sort((a, b) => (Number(b.body.skore) || 0) - (Number(a.body.skore) || 0) || a.title.localeCompare(b.title, "cs"));
}

/** An idea waiting for Martin's verdict on finished work: still open and with its own answer captions (`body.volby`,
 *  e.g. Nasadit / Upravit / Zahodit) — the session sets those only on ideas it has built and wants reviewed. */
export function awaitsReview(it: Pick<Item, "status" | "answer" | "body">): boolean {
  const v = it.body.volby;
  return ideaState(it) === "open" && !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0;
}

/** The group the Návrhy tab opens on: the one with the most ideas awaiting review; none = null (all groups). */
export function reviewGroup(items: Pick<Item, "status" | "answer" | "body" | "grp">[]): string | null {
  const n = new Map<string, number>();
  for (const it of items) if (it.grp && awaitsReview(it)) n.set(it.grp, (n.get(it.grp) ?? 0) + 1);
  let best: string | null = null;
  for (const [g, c] of n) if (best === null || c > (n.get(best) ?? 0)) best = g;
  return best;
}

/** Idea states in the address (?stav=…), Czech and readable. */
export const IDEA_STATE_SLUG: Record<IdeaState, string> = {
  done: "hotovo", working: "dela-se", chosen: "udelat", open: "navrh", later: "pozdeji", no: "nedelat", dropped: "stazeno",
};
export function ideaStateFromSlug(s: string | null): IdeaState | null {
  if (!s) return null;
  const hit = (Object.entries(IDEA_STATE_SLUG) as [IdeaState, string][]).find(([, v]) => v === s);
  return hit && hit[0] !== "dropped" ? hit[0] : null;
}
/** "All groups" in the address (?skupina=vse) — needed because the tab may open on a group by itself. */
export const ALL_GROUPS = "vse";

/** Effort column of the matrix: S, M or L from "S", "S–M", "M", "L"… (first letter wins; unknown = null). */
export function effortColumn(p: string | null): "S" | "M" | "L" | null {
  const m = /[SML]/i.exec(p ?? "");
  return m ? (m[0].toUpperCase() as "S" | "M" | "L") : null;
}

/**
 * A project added in Kokpit that no session has ever connected to (no heartbeat, first setup not started): the folder
 * pick made it, but its `.kokpit.json` never reached a session. A connect request may attach to it instead of adding a
 * second project of the same folder (Nový projekt → „Připojit k …“, and the confirmation of `kokpit.py connect`).
 */
export function isUnconnected(p: { isSelf?: boolean; archived: boolean; heartbeatAt: string | null; setupDoneAt?: string | null }): boolean {
  return !p.isSelf && !p.archived && !p.heartbeatAt && p.setupDoneAt === null;
}
