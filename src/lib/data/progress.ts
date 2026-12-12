/**
 * Progress reports (migration 016): the project's session says how the work on a message (or a decision, task, idea)
 * is going. POST /api/v1/progress; read by the page with the work-settings poll (workSettingsAction).
 */
import type { Q, Sql } from "../db.ts";
import { audit } from "./audit.ts";
import { bad, conflict, notFound } from "../errors.ts";
import { t } from "../i18n.ts";
import { STAVY, workName, type Krok, type Progress, type Stav } from "../progress.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = ["item", "prace", "stav", "veta", "pct", "kroky", "krok", "krok_hotovo", "nazev"];
const MAX_SLOTS = 8;

type Input = { item: string; slot: string; stav: Stav | null; veta: string | null; nazev: string | null; pct: number | null | undefined;
  kroky: Krok[] | null; add: string[]; tick: string[] };

const name = (v: unknown, what: string) => {
  if (typeof v !== "string" || !v.trim() || v.trim().length > 80) throw bad("invalid_progress", t("{field}: text 1–80 znaků.", { field: what }));
  return v.trim().replace(/\s+/g, " ");
};
const names = (v: unknown, what: string): string[] =>
  v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => name(x, what));

/** {item, prace?, stav?, veta?, pct?, kroky?, krok?, krok_hotovo?}; anything else = 400 invalid_progress. */
export function validateProgress(raw: unknown): Input {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("invalid_progress", t("Pošli {item, veta, stav?, pct?, kroky?}."));
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !FIELDS.includes(k));
  if (extra.length) throw bad("invalid_progress", t("Neznámé pole: {fields}.", { fields: extra.join(", ") }));
  if (typeof o.item !== "string" || !o.item || o.item.length > 200) throw bad("invalid_progress", t("item: id zprávy nebo klíč položky."));
  const slot = o.prace === undefined ? "1" : String(o.prace).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(slot)) throw bad("invalid_progress", t("prace: krátké označení (a–z, 0–9, -), např. 1, 2, nasazeni."));
  if (o.stav !== undefined && !STAVY.includes(o.stav as Stav)) throw bad("invalid_progress", `stav: ${STAVY.join(", ")}.`);
  let veta: string | null = null;
  if (o.veta !== undefined) {
    if (typeof o.veta !== "string" || !o.veta.trim()) throw bad("invalid_progress", t("veta: krátká věta, co se právě děje."));
    veta = o.veta.trim().replace(/\s+/g, " ");
    if (veta.length > 120) throw bad("invalid_progress", t("veta: nejvýš 120 znaků."));
  }
  let nazev: string | null = null;
  if (o.nazev !== undefined) {
    if (typeof o.nazev !== "string" || !o.nazev.trim()) throw bad("invalid_progress", t("nazev: krátký název práce."));
    nazev = o.nazev.trim().replace(/\s+/g, " ");
    if (nazev.length > 80) throw bad("invalid_progress", t("nazev: nejvýš 80 znaků."));
  }
  let pct: number | null | undefined;
  if (o.pct === null) pct = null;
  else if (o.pct !== undefined) {
    if (typeof o.pct !== "number" || !Number.isInteger(o.pct) || o.pct < 0 || o.pct > 100) throw bad("invalid_progress", t("pct: celé číslo 0–100 (odhad)."));
    pct = o.pct;
  }
  let kroky: Krok[] | null = null;
  if (o.kroky !== undefined) {
    if (!Array.isArray(o.kroky) || o.kroky.length > 12) throw bad("invalid_progress", t("kroky: nejvýš 12 × {nazev, hotovo}."));
    kroky = o.kroky.map((k) => {
      if (!k || typeof k !== "object") throw bad("invalid_progress", "kroky: {nazev, hotovo}.");
      const x = k as Record<string, unknown>;
      return { nazev: name(x.nazev, "kroky.nazev"), hotovo: x.hotovo === true };
    });
  }
  return { item: o.item, slot, stav: (o.stav as Stav | undefined) ?? null, veta, nazev, pct, kroky, add: names(o.krok, "krok"), tick: names(o.krok_hotovo, "krok_hotovo") };
}

/** Steps after a report: the full list replaces; then new steps are added and named ones ticked (added if missing). */
export function mergeSteps(cur: Krok[], v: Pick<Input, "kroky" | "add" | "tick">): Krok[] {
  const out = (v.kroky ?? cur).map((k) => ({ ...k }));
  const find = (n: string) => out.find((k) => k.nazev.toLowerCase() === n.toLowerCase());
  for (const n of v.add) if (!find(n)) out.push({ nazev: n, hotovo: false });
  for (const n of v.tick) { const k = find(n); if (k) k.hotovo = true; else out.push({ nazev: n, hotovo: true }); }
  if (out.length > 12) throw bad("invalid_progress", t("kroky: nejvýš 12."));
  return out;
}

/** Stores a report for one of the project's own items (by id or key). The first report of a slot needs `veta`. */
export async function reportProgress(sql: Sql, projectId: string, raw: unknown): Promise<Progress> {
  const v = validateProgress(raw);
  return sql.begin(async (tx) => {
    const [it] = UUID.test(v.item)
      ? await tx`select id, kind from items where project_id = ${projectId} and id = ${v.item}`
      : await tx`select id, kind from items where project_id = ${projectId} and key = ${v.item}`;
    if (!it || it.kind === "log" || it.kind === "tile") throw notFound(t("Taková zpráva ani položka v projektu není."));
    const [cur] = await tx`select * from progress where item_id = ${it.id} and slot = ${v.slot} for update`;
    if (!cur) {
      if (!v.veta) throw bad("invalid_progress", t("veta: první hlášení potřebuje větu, co se děje."));
      const [{ n }] = await tx`select count(*)::int as n from progress where item_id = ${it.id}`;
      if (n >= MAX_SLOTS) throw bad("invalid_progress", t("Nejvýš {n} prací u jedné zprávy.", { n: MAX_SLOTS }));
    }
    const kroky = mergeSteps(cur ? (cur.kroky as Krok[]) : [], v);
    const stav = v.stav ?? (cur?.stav as Stav | undefined) ?? "dela";
    const veta = v.veta ?? (cur?.veta as string);
    const pct = v.pct === undefined ? ((cur?.pct as number | null | undefined) ?? null) : v.pct;
    const nazev = v.nazev ?? ((cur?.nazev as string | null | undefined) ?? null);
    const [r] = await tx`insert into progress (project_id, item_id, slot, stav, veta, pct, kroky, nazev)
      values (${projectId}, ${it.id}, ${v.slot}, ${stav}, ${veta}, ${pct}, ${tx.json(kroky)}, ${nazev})
      on conflict (item_id, slot) do update set stav = excluded.stav, veta = excluded.veta, pct = excluded.pct,
        kroky = excluded.kroky, nazev = excluded.nazev, settled_at = null, updated_at = now()
      returning id::text`;
    const [row] = await listProgress(tx as unknown as Sql, { id: r.id as string });
    return row;
  });
}

/**
 * The owner wrote in the project (postMartinMessage) or answered the item (answerDecision): what waited on him there
 * is settled — each `ceka-na-tebe` row goes to `hotovo` (sentence, steps, percentage and name kept; `settled_at` marks it
 * as his, not Claude's finished work — migration 024). He has seen it;
 * the session can raise it again with a new report. Runs inside the caller's transaction.
 */
export async function settleWaiting(sql: Q, where: { projectId: string } | { itemId: string }): Promise<number> {
  const rows = "itemId" in where
    ? await sql`update progress set stav = 'hotovo', settled_at = now(), updated_at = now() where item_id = ${where.itemId} and stav = 'ceka-na-tebe' returning id`
    : await sql`update progress set stav = 'hotovo', settled_at = now(), updated_at = now() where project_id = ${where.projectId} and stav = 'ceka-na-tebe' returning id`;
  return rows.length;
}

/**
 * The owner taps "Vyřízeno" on one piece of work that waits on him: `ceka-na-tebe` → `hotovo`, nothing else. Already
 * done (another device, his message) = the row as it is; any other state = 409 not_waiting.
 */
export async function closeWaiting(sql: Sql, id: string, ip: string | null): Promise<Progress> {
  if (typeof id !== "string" || !UUID.test(id)) throw notFound(t("Taková práce tu už není."));
  return sql.begin(async (tx) => {
    const [r] = await tx`select p.stav, p.project_id, p.slot, i.key from progress p join items i on i.id = p.item_id
      join projects pr on pr.id = p.project_id and pr.archived_at is null where p.id = ${id} for update of p`;
    if (!r) throw notFound(t("Taková práce tu už není."));
    if (r.stav === "ceka-na-tebe") {
      await tx`update progress set stav = 'hotovo', settled_at = now(), updated_at = now() where id = ${id}`;
      await audit(tx, { actor: "martin", action: "progress.close", projectId: String(r.project_id), itemKey: (r.key as string | null) ?? null, detail: { slot: r.slot }, ip });
    } else if (r.stav !== "hotovo") {
      throw conflict("not_waiting", t("Tahle práce už na tebe nečeká."));
    }
    const [row] = await listProgress(tx as unknown as Sql, { id });
    return row;
  });
}

/**
 * What the project's session still has open (`GET /api/v1/progress`), the oldest report first — for the session
 * itself: a line it forgot keeps telling the owner "dělá se" (found 12. 12. 2026: one stayed for two days). `minutes` =
 * since the last report.
 */
export async function openProgress(sql: Sql, projectId: string) {
  const rows = await sql`select p.item_id::text as item, i.key, i.kind, p.slot, p.stav, p.nazev, p.veta, p.pct, p.updated_at,
      greatest(0, floor(extract(epoch from now() - p.updated_at) / 60))::int as minutes
    from progress p join items i on i.id = p.item_id
    where p.project_id = ${projectId} and p.stav in ('ceka', 'dela', 'ceka-na-tebe') order by p.updated_at limit 100`;
  return rows.map((r) => ({
    item: String(r.item), key: (r.key as string | null) ?? null, kind: String(r.kind), prace: String(r.slot), stav: r.stav as Stav,
    nazev: (r.nazev as string | null) ?? null, veta: String(r.veta), pct: r.pct === null ? null : Number(r.pct),
    updated_at: new Date(r.updated_at as string).toISOString(), minutes: Number(r.minutes),
  }));
}

/**
 * The page's view: everything active plus what changed in the last 7 days (done ones under recent messages), across
 * projects (or one row by id). Item title cut to 140 characters for "Právě se dělá".
 */
export async function listProgress(sql: Sql, only?: { id: string }): Promise<Progress[]> {
  // the related item (souvisi) and the Claude message just before (what a short button reply answered) for the fallback name
  const extra = sql`, rel.title as rel_title,
      prev.text as prev_text, prev.odpovedi as prev_replies`;
  const from = sql`from progress p join items i on i.id = p.item_id
      left join items rel on rel.project_id = p.project_id and rel.key = i.body->>'souvisi'
      left join lateral (select coalesce(c.body->>'text', c.title) as text, c.body->'odpovedi' as odpovedi from items c
         where c.project_id = p.project_id and c.kind = 'msg' and c.created_by = 'claude' and c.created_at < i.created_at
         order by c.created_at desc limit 1) prev on i.kind = 'msg'`;
  const rows = only
    ? await sql`select p.*, p.id::text as pid, i.title as item_title, i.kind as item_kind, i.body->>'text' as item_text ${extra} ${from} where p.id = ${only.id}`
    : await sql`select p.*, p.id::text as pid, i.title as item_title, i.kind as item_kind, i.body->>'text' as item_text ${extra} ${from}
        join projects pr on pr.id = p.project_id and pr.archived_at is null
        where p.stav in ('ceka', 'dela', 'ceka-na-tebe') or p.updated_at > now() - interval '7 days'
        order by p.updated_at desc limit 300`;
  return rows.map((r) => {
    const text = String(r.item_kind === "msg" && r.item_text ? r.item_text : r.item_title).replace(/\s+/g, " ").trim();
    return {
      id: String(r.pid), projectId: String(r.project_id), itemId: String(r.item_id), slot: String(r.slot), stav: r.stav as Stav,
      veta: String(r.veta), pct: r.pct === null ? null : Number(r.pct), kroky: r.kroky as Krok[],
      createdAt: new Date(r.created_at as string).toISOString(), updatedAt: new Date(r.updated_at as string).toISOString(),
      itemTitle: text.length > 140 ? `${text.slice(0, 139)}…` : text, itemKind: String(r.item_kind),
      nazev: workName({ nazev: r.nazev as string | null, kind: String(r.item_kind), text, rel: r.rel_title as string | null, prev: r.prev_text as string | null,
        replies: Array.isArray(r.prev_replies) ? (r.prev_replies as unknown[]).filter((x): x is string => typeof x === "string") : [] }),
      named: !!r.nazev,
      settled: r.settled_at != null,
    };
  });
}
