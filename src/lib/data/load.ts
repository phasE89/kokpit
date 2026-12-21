/**
 * What the app loads. The first load is everything needed to SEE every project and tab (lists, counts, the last
 * 31 days of numbers), kept small even at the API limits; heavy parts come on demand:
 *  - a decision's `co`, `navrh`, `proc`, `text`, `obrazky` and a todo's full note → `itemDetail()` (on "Víc");
 *  - the log (Záznam) → `projectLog()` (when the tab opens);
 *  - full number history → `projectHistory()` (when Čísla opens).
 * Přehled gets a small bounded feed on top (`loadOverviewFeed()`: a few of Claude's messages, log lines, ideas awaiting
 * review — text cut short) and "Od tvé poslední návštěvy" (`loadVisit()`, src/lib/data/visit.ts).
 * Called only after `requireMartin()`.
 */
import type { Sql } from "../db.ts";
import { ITEM_COLS, PROJECT_COLS, toItem, toMetric, toProject } from "./rows.ts";
import type { Dashboard, Item, OverviewFeed, ProjectData, Series } from "../model.ts";
import { pragueDay } from "../time.ts";
import { notFound } from "../errors.ts";
import { t } from "../i18n.ts";
import { toClaudeUsage } from "../usage.ts";
import { loadVisit } from "./visit.ts";
import { saveUsage } from "./usage.ts";
import { isAskTone } from "../sound.ts";
import { liveBeats, liveUsage } from "../quiet.ts";

/** How many days of history the charts get when Čísla opens. */
export const HISTORY_DAYS = 400;
/** Days of history in the first load (sparklines, change over 7 and 30 days). */
export const FIRST_DAYS = 31;
/** Closed items stay visible this many days. */
export const CLOSED_DAYS = 14;
export const LOG_MAX = 200;
const LEAD_MAX = 240;
const NOTE_MAX_FIRST = 300;
/** Characters of a post's text in the first load (the card shows about five lines of it). */
const POST_TEXT_FIRST = 600;

const cut = (s: unknown, n: number) => (typeof s === "string" ? (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s) : undefined);

/**
 * `body.detail` stays out of the first load; the item only says it has one (`_detail`) and, for a small bar preview
 * on a tile, carries the last 10 days summed over its series (`_spark`: [value, planned 0/1]).
 */
function stripDetail(i: Item): Item {
  const d = i.body.detail;
  if (!d || typeof d !== "object") return i;
  const { detail: _d, ...rest } = i.body;
  void _d;
  const serie = Array.isArray((d as { serie?: unknown }).serie) ? (d as { serie: { body: { den: string; value: number; plan?: boolean }[] }[] }).serie : [];
  const byDay = new Map<string, [number, number]>();
  for (const s of serie) for (const b of s.body ?? []) {
    const cur = byDay.get(b.den) ?? [0, 0];
    byDay.set(b.den, [cur[0] + b.value, cur[1] || (b.plan ? 1 : 0)]);
  }
  const days = [...byDay.keys()].sort();
  const lastActual = days.filter((x) => !byDay.get(x)?.[1]).slice(-10);
  const nextPlan = days.filter((x) => byDay.get(x)?.[1]).slice(0, Math.max(0, 12 - lastActual.length)).slice(0, 4);
  const spark = [...lastActual, ...nextPlan].map((x) => byDay.get(x) as [number, number]);
  return { ...i, body: { ...rest, _detail: true, ...(spark.length ? { _spark: spark } : {}) } };
}

/** Pixel size of the pictures of posts (`_w`, `_h`), so the feed of the Příspěvky card keeps their shape. */
async function postImageSizes(sql: Sql, items: Item[]): Promise<void> {
  const pics = (i: Item) => (i.kind === "post" && Array.isArray(i.body.obrazky) ? (i.body.obrazky as Record<string, unknown>[]) : []);
  const ids = [...new Set(items.flatMap((i) => pics(i).map((o) => o?.asset)).filter((a): a is string => typeof a === "string" && /^[0-9a-f-]{36}$/.test(a)))];
  if (!ids.length) return;
  const dims = new Map((await sql`select id::text as id, width, height from assets where id::text in ${sql(ids)} and width is not null`)
    .map((a) => [String(a.id), [Number(a.width), Number(a.height)]] as const));
  for (const i of items) {
    if (!pics(i).length) continue;
    i.body = { ...i.body, obrazky: pics(i).map((o) => { const d = typeof o?.asset === "string" ? dims.get(o.asset) : undefined; return d ? { ...o, _w: d[0], _h: d[1] } : o; }) };
  }
}

/** The light version of an item for the first load (see the module comment). */
export function lightItem(item: Item): Item {
  const i = stripDetail(item);
  const b = i.body;
  if (i.kind === "decision") {
    const more = ["co", "navrh", "proc", "text", "obrazky", "mail"].some((k) => b[k] !== undefined);
    const lead = typeof b.dopad === "string" ? undefined : cut(b.navrh ?? b.co, LEAD_MAX);
    const imgs = Array.isArray(b.obrazky) ? Math.min(2, b.obrazky.length) : 0;
    const first = Array.isArray(b.obrazky) ? (b.obrazky[0] as { asset?: unknown } | undefined) : undefined;
    const thumb = typeof first?.asset === "string" ? first.asset : null;
    return { ...i, body: { druh: b.druh, dopad: b.dopad, options: b.options, ...(lead ? { _lead: lead } : {}), ...(more ? { _more: true } : {}), ...(imgs ? { _imgs: imgs } : {}), ...(thumb ? { _thumb: thumb } : {}) } };
  }
  // a post's text is cut for the first load (the card shows a few lines; the detail loads it whole)
  if (i.kind === "post" && typeof b.text === "string" && b.text.length > POST_TEXT_FIRST)
    return { ...i, body: { ...b, text: cut(b.text, POST_TEXT_FIRST), _textCut: true } };
  if (i.kind === "todo" || i.kind === "event") {
    const long = typeof b.poznamka === "string" && b.poznamka.length > NOTE_MAX_FIRST;
    const more = long || ["co", "proc", "kroky"].some((k) => b[k] !== undefined);
    if (!more) return i;
    const { co: _co, proc: _proc, kroky: _kroky, ...rest } = b;
    void _co; void _proc; void _kroky;
    return { ...i, body: { ...rest, ...(long ? { poznamka: cut(b.poznamka, NOTE_MAX_FIRST), _noteCut: true } : {}), _more: true } };
  }
  return i;
}

function series(rows: Record<string, unknown>[], byProject: Map<string, ProjectData> | null): Series[] {
  const all: Series[] = [];
  let cur: Series | null = null;
  let curPid = "";
  for (const r of rows) {
    const pid = String(r.project_id);
    if (!cur || curPid !== pid || cur.key !== r.key || cur.area !== r.area) {
      cur = { key: String(r.key), area: String(r.area), days: [], values: [] };
      curPid = pid;
      if (byProject) byProject.get(pid)?.series.push(cur);
      all.push(cur);
    }
    cur.days.push(String(r.day));
    cur.values.push(Number(r.value));
  }
  return all;
}

/** Přehled's feed: at most FEED_PER_PROJECT rows of each kind from one project, FEED_MAX in all. */
export const FEED_PER_PROJECT = 6;
export const FEED_MAX = 12;
const FEED_TEXT = 160;
const FEED_TITLE = 140;
/** Item columns without `body` (the feed builds a small body of its own in the query). */
const FEED_COLS = ITEM_COLS.filter((c) => c !== "body");
/** A message's text as one plain line: Markdown marks and link targets out; lines joined (a list item by " · "). */
function plain(s: string): string {
  const lines = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-*+]|#{1,6}|>|\d+\.)\s+/, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  return lines.reduce((out, l) => (!out ? l : /[.:!?…]$/.test(out) ? `${out} ${l}` : `${out} · ${l}`), "");
}

/**
 * The overview's extra (src/lib/overview.ts): Claude's latest messages, the newest log lines and the ideas waiting for
 * Martin's verdict, of active projects only. One query per kind, each project's newest few by the items indexes (a
 * lateral per project, so one busy project does not push the others out); the body is built in the query from the few
 * fields shown — never images or whole texts.
 */
export async function loadOverviewFeed(sql: Sql): Promise<OverviewFeed> {
  const [messages, log, ideas] = await Promise.all([
    sql`select x.* from projects p cross join lateral (
          select ${sql(FEED_COLS)}, jsonb_build_object('text', left(coalesce(i.body->>'text', i.title), ${FEED_TEXT + 40}::int)) as body
          from items i where i.project_id = p.id and i.kind = 'msg' and i.created_by = 'claude'
          order by i.created_at desc limit ${FEED_PER_PROJECT}) x
        where p.archived_at is null order by x.created_at desc limit ${FEED_MAX}`,
    sql`select x.* from projects p cross join lateral (
          select ${sql(FEED_COLS)}, '{}'::jsonb as body
          from items i where i.project_id = p.id and i.kind = 'log'
          order by i.created_at desc limit ${FEED_PER_PROJECT}) x
        where p.archived_at is null order by x.created_at desc limit ${FEED_MAX}`,
    sql`select x.* from projects p cross join lateral (
          select ${sql(FEED_COLS)}, count(*) over () as waiting,
                 jsonb_strip_nulls(jsonb_build_object('skore', i.body->'skore', 'pracnost', i.body->'pracnost',
                   'prinos', left(i.body->>'prinos', ${FEED_TEXT + 40}::int), 'volby', i.body->'volby')) as body
          from items i where i.project_id = p.id and i.kind = 'idea' and i.status = 'open'
            and jsonb_typeof(i.body->'volby') = 'object' and i.body->'volby' <> '{}'::jsonb
          order by i.updated_at desc limit ${FEED_PER_PROJECT}) x
        where p.archived_at is null order by x.updated_at desc limit ${FEED_MAX}`,
  ]);
  const ideasWaiting: Record<string, number> = {};
  for (const r of ideas) ideasWaiting[String(r.project_id)] = Number(r.waiting);
  return {
    messages: messages.map((r) => {
      const i = toItem(r);
      return { ...i, title: cut(i.title, FEED_TITLE) as string, body: { text: cut(plain(String(i.body.text ?? i.title)), FEED_TEXT) } };
    }),
    log: log.map((r) => { const i = toItem(r); return { ...i, title: cut(i.title, FEED_TITLE) as string, result: cut(i.result, FEED_TEXT) ?? null }; }),
    ideas: ideas.map((r) => {
      const i = toItem(r);
      return { ...i, title: cut(i.title, FEED_TITLE) as string, body: { ...i.body, ...(typeof i.body.prinos === "string" ? { prinos: cut(i.body.prinos, FEED_TEXT) } : {}) } };
    }),
    ideasWaiting,
  };
}

/**
 * What idle watchers left in the cache instead of the database (src/lib/quiet.ts) is written down now that somebody
 * looks: the newest usage figure before the page is read, the signs of life after it (`liveInto`).
 */
async function usageFromCache(sql: Sql): Promise<void> {
  const live = await liveUsage();
  if (!live) return;
  try { await saveUsage(sql, live.raw, Date.parse(live.at)); } catch (e) { console.error("quiet: usage", (e as Error).message); }
}

async function liveInto(sql: Sql, list: ProjectData[]): Promise<void> {
  const live = await liveBeats(list.filter((p) => !p.project.archived).map((p) => ({ id: p.project.id, heartbeatAt: p.project.heartbeatAt })));
  for (const [id, v] of live) {
    const pd = list.find((p) => p.project.id === id);
    if (!pd) continue;
    const [r] = await sql`update projects set heartbeat_at = greatest(heartbeat_at, ${v.at}::timestamptz) where id = ${id} and heartbeat_at is not null returning heartbeat_at`;
    if (r) pd.project = { ...pd.project, heartbeatAt: String(r.heartbeat_at) };
  }
}

export async function loadDashboard(sql: Sql): Promise<Dashboard> {
  await usageFromCache(sql);
  const [nowRow] = await sql`select now() as now`;
  const now = String(nowRow.now);
  const [projects, items, metrics, points, settings, overview, visit] = await Promise.all([
    sql`select ${sql(PROJECT_COLS)},
          (select count(*)::int from items m where m.project_id = projects.id and m.kind = 'msg' and m.created_by = 'claude'
             and m.created_at > coalesce(projects.messages_seen_at, '-infinity'::timestamptz)) as unread_msgs,
          (select count(*)::int from items m where m.project_id = projects.id and m.kind = 'msg' and m.created_by = 'claude'
             and m.answered_at is null and m.body->'odpovedi'->0 is not null) as waiting_asks
        from projects order by archived_at nulls first, sort, name`,
    sql`
      select ${sql(ITEM_COLS)} from items i
      where exists (select 1 from projects p where p.id = i.project_id and p.archived_at is null)
        and i.kind not in ('log', 'idea', 'msg')
        and (i.status in ('open', 'answered', 'working') or coalesce(i.done_at, i.updated_at) > now() - make_interval(days => ${CLOSED_DAYS}))`,
    sql`select project_id, key, area, label, grp, value, unit, good, sort, cumulative, updated_at from metrics order by sort, key, area`,
    // last FIRST_DAYS days plus the newest point before them (value "30 days ago" when history is sparse)
    sql`select project_id, key, area, to_char(day, 'YYYY-MM-DD') as day, value from (
          select *, row_number() over (partition by project_id, key, area order by day desc) as rn,
                 max(day) filter (where day <= current_date - ${FIRST_DAYS}::int) over (partition by project_id, key, area) as before
          from metric_points) p
        where day > current_date - ${FIRST_DAYS}::int or day = before
        order by project_id, key, area, day`,
    sql`select claude_usage, limit_warn, remote_permits, push_messages, sound_hash, ask_tone, ask_sound_hash from settings where id = 1`,
    loadOverviewFeed(sql),
    loadVisit(sql),
  ]);

  const byProject = new Map<string, ProjectData>();
  const list: ProjectData[] = [];
  for (const r of projects) {
    const pd: ProjectData = { project: toProject(r), items: [], metrics: [], series: [] };
    byProject.set(pd.project.id, pd);
    list.push(pd);
  }
  const all = items.map((r) => ({ projectId: String(r.project_id), item: lightItem(toItem(r)) }));
  await postImageSizes(sql, all.map((x) => x.item));
  for (const x of all) byProject.get(x.projectId)?.items.push(x.item);
  for (const r of metrics) byProject.get(String(r.project_id))?.metrics.push(toMetric(r));
  series(points, byProject);
  await liveInto(sql, list);
  return { now, today: pragueDay(now), projects: list, usage: toClaudeUsage(settings[0]?.claude_usage), limitWarn: !!settings[0]?.limit_warn, pushMessages: settings[0]?.push_messages !== false, remotePermits: settings[0]?.remote_permits !== false, soundHash: (settings[0]?.sound_hash as string | null) ?? null,
    askSound: { tone: isAskTone(settings[0]?.ask_tone) ? settings[0].ask_tone : "zvonek", hash: (settings[0]?.ask_sound_hash as string | null) ?? null },
    overview, visit };
}

/** Full body of one item (decision details, full note). */
export async function itemDetail(sql: Sql, id: string): Promise<Record<string, unknown>> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const [r] = await sql`select body from items where id = ${id}`;
  if (!r) throw notFound();
  return (r.body as Record<string, unknown>) ?? {};
}

/** The newest LOG_MAX log rows of a project. */
export async function projectLog(sql: Sql, projectId: string): Promise<Item[]> {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw notFound();
  const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${projectId} and kind = 'log'
    order by created_at desc limit ${LOG_MAX}`;
  return rows.map(toItem);
}

/** Number history of a project for the charts (HISTORY_DAYS). */
export async function projectHistory(sql: Sql, projectId: string): Promise<Series[]> {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw notFound();
  const rows = await sql`select project_id, key, area, to_char(day, 'YYYY-MM-DD') as day, value from metric_points
    where project_id = ${projectId} and day > current_date - ${HISTORY_DAYS}::int order by key, area, day`;
  return series(rows, null);
}

export type TrailEntry = { at: string; action: string; actor: string; detail: Record<string, unknown> };

/** One item in full (for the detail panel) with its trail from the audit log. */
export async function itemFull(sql: Sql, id: string): Promise<{ item: Item; trail: TrailEntry[] }> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const [r] = await sql`select ${sql(ITEM_COLS)} from items where id = ${id}`;
  if (!r) throw notFound(t("Položka tu už není."));
  const item = toItem(r);
  // pixel size of uploaded images, so the detail can reserve their boxes
  const imgs = Array.isArray(item.body.obrazky) ? (item.body.obrazky as Record<string, unknown>[]) : [];
  const ids = imgs.map((o) => o?.asset).filter((a): a is string => typeof a === "string" && /^[0-9a-f-]{36}$/.test(a));
  if (ids.length) {
    const dims = new Map((await sql`select id::text as id, width, height from assets where project_id = ${item.projectId} and id::text in ${sql(ids)}`)
      .map((a) => [String(a.id), [Number(a.width), Number(a.height)]] as const));
    item.body = { ...item.body, obrazky: imgs.map((o) => {
      const d = typeof o?.asset === "string" ? dims.get(o.asset) : undefined;
      return d ? { ...o, _w: d[0], _h: d[1] } : o;
    }) };
  }
  const trail = item.key
    ? (await sql`select at, action, actor, detail from audit_log where project_id = ${item.projectId} and item_key = ${item.key}
        order by at, id limit 50`).map((t) => ({ at: String(t.at), action: String(t.action), actor: String(t.actor), detail: (t.detail as Record<string, unknown>) ?? {} }))
    : [];
  return { item, trail };
}

/** Ideas of a project for the Návrhy tab (light: the card's fields and the images; sections, numbers and metric come with the detail). */
export async function projectIdeas(sql: Sql, projectId: string): Promise<Item[]> {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw notFound();
  const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${projectId} and kind = 'idea' and status <> 'dropped'
    order by sort, created_at limit 500`;
  return rows.map((r) => {
    const i = toItem(r);
    const b = i.body;
    const first = Array.isArray(b.obrazky) ? (b.obrazky[0] as { asset?: unknown } | undefined) : undefined;
    return {
      ...i,
      body: {
        skore: b.skore, pracnost: b.pracnost, prinos: b.prinos, souvisi: b.souvisi, volby: b.volby, stitek: b.stitek,
        ...(typeof first?.asset === "string" ? { _thumb: first.asset } : {}),
        // image ids and captions (small): the card previews them and "Projít" pages through them without the detail
        ...(Array.isArray(b.obrazky) ? { _imgs: b.obrazky.length, obrazky: b.obrazky } : {}),
      },
    };
  });
}
