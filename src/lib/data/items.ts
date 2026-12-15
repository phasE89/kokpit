/**
 * Item operations of the session API (`/api/v1/*`). Every function works only inside the given project — the token
 * decides the project, never the request body. Rules (docs/api.md):
 *  - upsert by `key`; nothing changed = no write (an answered decision stays answered, `updated_at` stays);
 *  - a decision's wording changed while `answered` → the answer is dropped and it is `open` again ("reopened");
 *    while `working`/`done` → refused (409), nothing in the request is written;
 *  - `claim` is one statement: answered → working only when `answered_at` matches;
 *  - `done` of a decision only from `working`.
 */
import { mailDays } from "../calendar.ts";
import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import type { Sql } from "../db.ts";
import { conflict, bad, notFound, KokpitError } from "../errors.ts";
import { ITEM_COLS, toItem, apiItem } from "./rows.ts";
import { audit } from "./audit.ts";
import { SET_FIELDS, SET_STATUS, validateItem, type ItemInput, type FieldError } from "../validate.ts";
import { IDEA_OPTIONS, decisionOf, setupOf, type Item, type ItemStatus, type Project } from "../model.ts";
import { beat, contentWritten } from "./projects.ts";
import { assetRefs } from "../validate.ts";
import { pruneAssets } from "./assets.ts";
import { replyIdOf, replyPreviews, waitingQuestionsFor } from "./replies.ts";
import { cleanLine, cleanText } from "../text.ts";
import { pragueDay } from "../time.ts";
import { eventOfChange, type PushEvent } from "../push/events.ts";
import { t, tk } from "../i18n.ts";
import { agentOf, agentVars } from "../agent.ts";

/** JSON with sorted keys — compares jsonb bodies regardless of key order. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export const actorOf = (p: Project) => `project:${p.slug}` as const;

type Tx = postgres.TransactionSql<Record<string, never>>;

/**
 * Runs a session's writes in one transaction marked with the actor `token:<slug>` — the database trigger
 * (002_actor_guard.sql) then refuses anything a session must not do, whatever the code above it says.
 */
export function asProject<T>(sql: Sql, project: Project, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('kokpit.actor', ${`token:${project.slug}`}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** Limits per project (docs/api.md „Stropy“). */
export const LIMITS = {
  openItems: 300,
  openBodyBytes: 5 * 1024 * 1024,
  logRows: 2000,
  metricSeries: 200,
  historyDays: 3 * 366,
};

/** After a write: refuse when the project's open items exceed the limits (the transaction rolls back). */
export async function checkItemLimits(tx: Tx, projectId: string) {
  const [r] = await tx`select count(*)::int as n, coalesce(sum(octet_length(body::text)), 0)::bigint as bytes
    from items where project_id = ${projectId} and kind <> 'log' and status in ('open', 'answered', 'working')`;
  if (Number(r.n) > LIMITS.openItems)
    throw new KokpitError(413, "limit_items", t("Projekt by měl {n} neuzavřených položek — strop je {max}. Uzavři nebo stáhni staré.", { n: Number(r.n), max: LIMITS.openItems }));
  if (Number(r.bytes) > LIMITS.openBodyBytes)
    throw new KokpitError(413, "limit_bytes", t("Neuzavřené položky by měly {mb} MB obsahu — strop je 5 MB. Zmenši obrázky nebo texty, nebo uzavři staré.", { mb: (Number(r.bytes) / 1048576).toFixed(1) }));
}

/** Keeps the newest LIMITS.logRows log rows of a project. */
export async function trimLog(tx: Tx, projectId: string) {
  await tx`delete from items where id in (
    select id from items where project_id = ${projectId} and kind = 'log' order by created_at desc offset ${LIMITS.logRows})`;
}

/** Fields a session may change on an item Martin created. */
const MARTIN_STATUS: ItemStatus[] = ["open", "working", "done"];
const MARTIN_ONLY = tk("Položku zadal majitel — relace smí měnit jen stav (open, working, done) a výsledek.");

export type UpsertResult = { key: string; action: "created" | "updated" | "reopened" | "unchanged"; id: string; status: ItemStatus };

/** Validates the whole request first (400 with every field error), then writes everything in one transaction. */
/** `events`: filled with the push events of the write (docs/upozorneni.md) — use them only when this resolves. */
export async function upsertItems(sql: Sql, project: Project, raw: unknown, events?: PushEvent[]): Promise<UpsertResult[]> {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : null;
  if (!list) throw bad("invalid_body", t("Pošli seznam položek nebo {\"items\": [...]}."));
  if (list.length === 0) return [];
  if (list.length > 200) throw bad("too_many", t("Nejvýš 200 položek v jednom požadavku."));
  const today = pragueDay(new Date());
  const errors: FieldError[] = [];
  const inputs: ItemInput[] = [];
  const keys = new Set<string>();
  list.forEach((r, i) => {
    const v = validateItem(r, project.areas, today, i);
    errors.push(...v.errors);
    if (v.item) {
      if (keys.has(v.item.key)) errors.push({ path: `items[${i}].key`, message: t("klíč je v požadavku dvakrát") });
      keys.add(v.item.key);
      inputs.push(v.item);
    }
  });
  if (errors.length) throw bad("invalid_item", t("Některé položky nejsou v pořádku — nic se nezapsalo."), errors.slice(0, 100));

  const result = await asProject(sql, project, async (tx) => {
    const out: UpsertResult[] = [];
    const conflicts: { key: string; message: string }[] = [];
    for (const it of inputs) {
      const [row] = await tx`select ${tx(ITEM_COLS)} from items where project_id = ${project.id} and key = ${it.key} for update`;
      if (!row) {
        if (!it.kind) { conflicts.push({ key: it.key, message: t("nová položka potřebuje kind") }); continue; }
        if (!it.title) { conflicts.push({ key: it.key, message: t("nová položka potřebuje title") }); continue; }
        if (it.kind === "todo" && !it.owner) { conflicts.push({ key: it.key, message: t("nový úkol potřebuje owner (martin | claude)") }); continue; }
        if (it.key.startsWith("m-")) { conflicts.push({ key: it.key, message: t("klíče m-… patří položkám, které zadal majitel — zvol jiný") }); continue; }
        const status = it.status ?? (it.kind === "log" ? "done" : "open");
        const [ins] = await tx`
          insert into items (project_id, kind, key, owner, area, grp, title, body, status, priority, due, sort, result, done_at, created_by)
          values (${project.id}, ${it.kind}, ${it.key}, ${it.owner ?? null}, ${it.area ?? null}, ${it.grp ?? null}, ${it.title},
                  ${tx.json((it.body ?? {}) as never)}, ${status}, ${it.priority ?? 0}, ${it.due ?? null}, ${it.sort ?? 0},
                  ${it.result ?? null}, ${status === "done" || status === "dropped" ? tx`now()` : null}, 'claude')
          returning id, status`;
        out.push({ key: it.key, action: "created", id: String(ins.id), status: ins.status as ItemStatus });
        const ev = eventOfChange({ id: String(ins.id), kind: it.kind, owner: it.owner ?? null, before: null, after: { status: ins.status as ItemStatus, priority: it.priority ?? 0 } });
        if (ev) events?.push(ev);
        continue;
      }
      const cur = toItem(row);
      if (it.kind && it.kind !== cur.kind) { conflicts.push({ key: it.key, message: t("druh je {kind}, nejde změnit na {next} (založ nový klíč)", { kind: cur.kind, next: it.kind }) }); continue; }
      if (it.body !== undefined && !it.kind) { conflicts.push({ key: it.key, message: t("s body pošli i kind") }); continue; }
      const next = {
        title: it.title ?? cur.title,
        owner: it.owner !== undefined ? it.owner : cur.owner,
        area: it.area !== undefined ? it.area : cur.area,
        grp: it.grp !== undefined ? it.grp : cur.grp,
        body: it.body ?? cur.body,
        status: it.status ?? cur.status,
        priority: it.priority ?? cur.priority,
        due: it.due !== undefined ? it.due : cur.due,
        sort: it.sort ?? cur.sort,
        result: it.result !== undefined ? it.result : cur.result,
      };
      if (cur.kind === "todo" && !next.owner) { conflicts.push({ key: it.key, message: t("úkol musí mít owner") }); continue; }
      if (cur.createdBy === "martin") {
        const other = next.title !== cur.title || stable(next.body) !== stable(cur.body) || next.owner !== cur.owner || next.area !== cur.area
          || next.grp !== cur.grp || next.priority !== cur.priority || next.due !== cur.due || next.sort !== cur.sort;
        if (other || (next.status !== cur.status && !MARTIN_STATUS.includes(next.status))) { conflicts.push({ key: it.key, message: t(MARTIN_ONLY) }); continue; }
      }
      const bodyWording = (b: Record<string, unknown>) => (cur.kind === "idea" ? stable({ ...b, stav_poznamka: undefined }) : stable(b));
      const wording = next.title !== cur.title || bodyWording(next.body) !== bodyWording(cur.body);
      const changedBody = stable(next.body) !== stable(cur.body);
      const same = !wording && !changedBody && next.owner === cur.owner && next.area === cur.area && next.grp === cur.grp
        && next.status === cur.status && next.priority === cur.priority && next.due === cur.due && next.sort === cur.sort
        && next.result === cur.result;
      if (same) { out.push({ key: it.key, action: "unchanged", id: cur.id, status: cur.status }); continue; }
      if ((cur.kind === "decision" || cur.kind === "idea") && wording && (cur.status === "working" || cur.status === "done")) {
        conflicts.push({ key: it.key, message: cur.status === "working"
          ? t("rozhodnutí je rozpracované — znění měnit nejde, založ novou položku s jiným klíčem")
          : t("rozhodnutí je hotové — znění měnit nejde, založ novou položku s jiným klíčem") });
        continue;
      }
      if ((cur.kind === "decision" || cur.kind === "idea") && it.status && (cur.status === "answered" || cur.status === "working") && it.status !== cur.status && it.status === "open" && !wording) {
        conflicts.push({ key: it.key, message: t("zodpovězené rozhodnutí nejde upsertem vrátit do open — použij /set") });
        continue;
      }
      const closing = (next.status === "done" || next.status === "dropped") && !(cur.status === "done" || cur.status === "dropped");
      const reopening = !(next.status === "done" || next.status === "dropped") && (cur.status === "done" || cur.status === "dropped");
      const [upd] = await tx`
        update items set title = ${next.title}, owner = ${next.owner}, area = ${next.area}, grp = ${next.grp},
          body = ${tx.json(next.body as never)}, status = ${next.status}, priority = ${next.priority}, due = ${next.due},
          sort = ${next.sort}, result = ${next.result},
          done_at = case when ${closing} then now() when ${reopening} then null else done_at end
        where id = ${cur.id} returning status`;
      const reopened = (cur.kind === "decision" || cur.kind === "idea") && cur.status === "answered" && upd.status === "open";
      const ev = eventOfChange({ id: cur.id, kind: cur.kind, owner: next.owner, before: { status: cur.status, priority: cur.priority }, after: { status: upd.status as ItemStatus, priority: next.priority } });
      if (ev) events?.push(ev);
      out.push({ key: it.key, action: reopened ? "reopened" : "updated", id: cur.id, status: upd.status as ItemStatus });
      if (reopened) await audit(tx, { actor: actorOf(project), action: "decision.reworded", projectId: project.id, itemKey: it.key, detail: { dropped_answer: cur.answer } });
      if (cur.createdBy === "martin")
        await audit(tx, { actor: actorOf(project), action: "martin-item.update", projectId: project.id, itemKey: it.key, detail: { status: [cur.status, next.status], result: next.result !== cur.result } });
    }
    if (conflicts.length) throw conflict("conflict", t("Některé položky nejde zapsat — nic se nezapsalo."), conflicts);
    // images by asset id must be this project's assets (a token never points to another project's file)
    const refs = [...new Set(inputs.flatMap((i) => assetRefs(i.body)))];
    if (refs.length) {
      const found = await tx`select id::text from assets where project_id = ${project.id} and id = any(${refs}::uuid[])`;
      const ok = new Set(found.map((r) => String(r.id)));
      const missing = refs.filter((r) => !ok.has(r));
      if (missing.length) throw conflict("unknown_asset", t("Obrázek s tímhle id v projektu není — nahraj ho přes POST /api/v1/assets."), missing);
    }
    await checkItemLimits(tx, project.id);
    if (inputs.some((i) => i.kind === "log")) await trimLog(tx, project.id);
    return out;
  });
  if (inputs.some((i) => i.status === "dropped")) await pruneAssets(sql, project.id);
  await contentWritten(sql, project);
  return result;
}

export async function listItems(sql: Sql, project: Project, q: { kind?: string | null; status?: string | null }) {
  const kind = q.kind && /^[a-z]+$/.test(q.kind) ? q.kind : null;
  const status = q.status && /^[a-z]+$/.test(q.status) ? q.status : null;
  const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${project.id}
    and (${kind}::text is null or kind = ${kind}) and (${status}::text is null or status = ${status})
    and (kind <> 'log' or created_at > now() - interval '30 days')
    order by kind, status, sort, created_at limit 1000`;
  return rows.map((r) => apiItem(toItem(r)));
}

/**
 * What waits on the session: answered decisions (with the option label), ideas Martin chose to do ("udelat"), his open todos for Claude and his messages not yet seen (POST /messages/{id}/seen). "Později" / "Nedělat" do not wake the session.
 * `model` (sonnet | opus | fable) and `effort` (low … max) go along only when Martin picked one — absent = Auto (older clients ignore them).
 * A message carries `otazky` when questions of the session asked before it still wait on him (`[{id, text}]`): the session says
 * whether the message answers one (POST /messages/{id}/answered) — until then the question stays marked on his page.
 */
export async function pending(sql: Sql, project: Project) {
  const rows = await sql`select ${sql(ITEM_COLS)} from items where project_id = ${project.id}
    and ((kind = 'decision' and status = 'answered') or (kind = 'idea' and status = 'answered' and answer = 'udelat')
         or (kind = 'todo' and owner = 'claude' and created_by = 'martin' and status = 'open')
         or (kind = 'msg' and created_by = 'martin' and status = 'open'))
    order by coalesce(answered_at, created_at)`;
  // Martin's message about an item (written in its detail): the item's key and title go along
  const relKeys = [...new Set(rows.filter((r) => r.kind === "msg").map((r) => (r.body as Record<string, unknown> | null)?.souvisi).filter((k): k is string => typeof k === "string"))];
  const rels = new Map<string, { key: string; title: string; kind: string }>();
  if (relKeys.length) {
    for (const r of await sql`select key, title, kind from items where project_id = ${project.id} and kind <> 'msg' and key = any(${relKeys}::text[])`)
      rels.set(String(r.key), { key: String(r.key), title: String(r.title), kind: String(r.kind) });
  }
  // Martin's reply to a message: who wrote that one and a snippet go along (the session need not have it loaded)
  const replies = await replyPreviews(sql, project.id, rows.filter((r) => r.kind === "msg").map((r) => replyIdOf((r.body ?? {}) as Record<string, unknown>)).filter((x): x is string => !!x));
  const asks = await waitingQuestionsFor(sql, project.id, rows.filter((r) => r.kind === "msg").map((r) => String(r.id)));
  return rows.map((r) => {
    const i = toItem(r);
    if (i.kind === "decision" || i.kind === "idea") {
      const d = i.kind === "idea" ? { options: IDEA_OPTIONS } : decisionOf(i);
      return {
        type: i.kind, key: i.key, title: i.title, answer: i.answer,
        answer_label: i.answer === "other" ? t("Napsat jinak") : optionLabel(i.kind, d.options, i.answer),
        answer_note: i.answerNote, answered_at: i.answeredAt, area: i.area, ...(i.model ? { model: i.model } : {}), ...(i.effort ? { effort: i.effort } : {}),
      };
    }
    if (i.kind === "msg") {
      const images = (Array.isArray(i.body.obrazky) ? i.body.obrazky : [])
        .map((o) => (o as { asset?: unknown }).asset).filter((a): a is string => typeof a === "string" && /^[0-9a-f-]{36}$/.test(a));
      const rel = typeof i.body.souvisi === "string" ? rels.get(i.body.souvisi) ?? { key: i.body.souvisi, title: null, kind: null } : null;
      const replyId = replyIdOf(i.body);
      const reply = replyId ? replies.get(replyId) ?? { id: replyId, created_by: null, text: null } : null;
      return { type: "msg" as const, id: i.id, text: typeof i.body.text === "string" ? i.body.text : i.title, created_at: i.createdAt, ...(images.length ? { images } : {}), ...(rel ? { souvisi: rel } : {}), ...(reply ? { odpoved_na: reply } : {}), ...(asks.has(i.id) ? { otazky: asks.get(i.id) } : {}), ...(i.model ? { model: i.model } : {}), ...(i.effort ? { effort: i.effort } : {}) };
    }
    return { type: "todo" as const, key: i.key, title: i.title, note: typeof i.body.poznamka === "string" ? i.body.poznamka : null, due: i.due, area: i.area, priority: i.priority, created_at: i.createdAt, ...(i.model ? { model: i.model } : {}), ...(i.effort ? { effort: i.effort } : {}) };
  });
}

/** answered → working in ONE statement, only when `answered_at` is exactly what the session saw. */
/** The label of the chosen option: an idea's fixed options are Kokpit's words (translated), a decision's are the session's. */
function optionLabel(kind: string, options: { id: string; label: string }[], answer: string | null): string | null {
  const label = options.find((o) => o.id === answer)?.label;
  if (label === undefined) return answer;
  return kind === "idea" ? t(label) : label;
}

export async function claim(sql: Sql, project: Project, key: string, answeredAt: unknown) {
  if (typeof answeredAt !== "string" || !Number.isFinite(Date.parse(answeredAt)))
    throw bad("invalid_answered_at", t("Pošli answered_at přesně tak, jak ho vrátil /pending."));
  const r = await asProject(sql, project, async (tx) => {
    const [r] = await tx`update items set status = 'working'
      where project_id = ${project.id} and key = ${key} and status = 'answered' and answered_at = ${answeredAt}::timestamptz
        and (kind = 'decision' or (kind = 'idea' and answer = 'udelat'))
      returning key, kind, title, answer, answer_note, answered_at, model, effort, body`;
    if (r) await audit(tx, { actor: actorOf(project), action: `${r.kind}.claim`, projectId: project.id, itemKey: key, detail: { answer: r.answer } });
    return r;
  });
  if (!r) {
    const [cur] = await sql`select kind, status from items where project_id = ${project.id} and key = ${key}`;
    if (!cur) throw notFound();
    throw conflict("not_claimed", t("NEPŘEVZATO — odpověď se mezitím změnila, byla vzata zpět, nebo už je převzatá. Nic neprovádět."), { status: cur.status, kind: cur.kind });
  }
  const dec = r.kind === "idea" ? null : decisionOf({ body: r.body as Record<string, unknown> });
  const d = dec ?? { options: IDEA_OPTIONS };
  return {
    key: r.key, title: r.title, answer: r.answer, answer_note: r.answer_note, answered_at: r.answered_at, ...(r.model ? { model: r.model as string } : {}), ...(r.effort ? { effort: r.effort as string } : {}),
    answer_label: r.answer === "other" ? t("Napsat jinak") : optionLabel(r.kind as string, d.options, r.answer as string | null),
    // What the owner had in front of them when they chose: what the options start (`co`) and the exact wording that
    // goes out (`text`). The session that claims is often not the one that wrote the decision (a new session, a
    // compacted one) and has nothing else to carry the answer out by.
    ...(dec?.co ? { co: dec.co } : {}), ...(dec?.text ? { text: dec.text } : {}),
  };
}

export async function done(sql: Sql, project: Project, key: string, resultRaw: unknown) {
  const result = cleanText(resultRaw ?? "");
  if (result.length > 4000) throw bad("invalid_result", t("result má nejvýš 4000 znaků."));
  return asProject(sql, project, async (tx) => {
    const [r] = await tx`update items set status = 'done', result = ${result || null}, done_at = now()
      where project_id = ${project.id} and key = ${key} and status not in ('done', 'dropped')
        and (kind <> 'decision' or status = 'working') and (kind <> 'idea' or status in ('open', 'working'))
      returning kind, title, area, created_by`;
    if (!r) {
      const [cur] = await tx`select kind, status from items where project_id = ${project.id} and key = ${key}`;
      if (!cur) throw notFound();
      if ((cur.kind === "decision" || cur.kind === "idea") && cur.status !== "working")
        throw conflict("not_working", cur.kind === "idea"
          ? t("Návrh jde dokončit jen po převzetí (claim) — teď je ve stavu {status}.", { status: String(cur.status) })
          : t("Rozhodnutí jde dokončit jen po převzetí (claim) — teď je ve stavu {status}.", { status: String(cur.status) }));
      throw conflict("already_closed", t("Položka už je uzavřená."));
    }
    if (r.kind !== "decision" && r.kind !== "log" && r.kind !== "idea") {
      await tx`insert into items (project_id, kind, title, area, status, result, created_by)
        values (${project.id}, 'log', ${String(r.title).slice(0, 300)}, ${r.area}, 'done', ${result || null}, 'claude')`;
      await trimLog(tx, project.id);
    }
    await audit(tx, { actor: actorOf(project), action: r.created_by === "martin" ? "martin-item.done" : `${r.kind}.done`, projectId: project.id, itemKey: key, detail: { result: result.slice(0, 300) } });
    return { key, status: "done" as const };
  });
}

/** `POST /items/{key}/set` — a limited set of fields. */
export async function setFields(sql: Sql, project: Project, key: string, raw: unknown, events?: PushEvent[]) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("invalid_body", t("Pošli objekt s poli ke změně."));
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !(SET_FIELDS as readonly string[]).includes(k));
  if (extra.length) throw bad("invalid_field", t("Tohle přes /set měnit nejde: {fields} (jde: {allowed}).", { fields: extra.join(", "), allowed: SET_FIELDS.join(", ") }));
  if (!Object.keys(o).length) throw bad("invalid_body", t("Nic ke změně."));
  const out = await asProject(sql, project, async (tx) => {
    const [row] = await tx`select ${tx(ITEM_COLS)} from items where project_id = ${project.id} and key = ${key} for update`;
    if (!row) throw notFound();
    const cur = toItem(row);
    if (cur.createdBy === "martin") {
      const extra = Object.keys(o).filter((k) => k !== "status" && k !== "result");
      if (extra.length || (o.status !== undefined && !MARTIN_STATUS.includes(o.status as ItemStatus))) throw conflict("martin_item", t(MARTIN_ONLY));
    }
    const today = pragueDay(new Date());
    const v = validateItem({ key, kind: cur.kind, ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== "status")) }, project.areas, today);
    if (v.errors.length || !v.item) throw bad("invalid_item", t("Hodnoty nejsou v pořádku."), v.errors);
    const it = v.item;
    let status = cur.status;
    if (o.status !== undefined) {
      const s = o.status as ItemStatus;
      if (!SET_STATUS[cur.kind].includes(s)) throw bad("invalid_status", t("U druhu {kind} jde přes /set jen: {allowed}.", { kind: cur.kind, allowed: SET_STATUS[cur.kind].join(", ") }));
      if ((cur.kind === "decision" || cur.kind === "idea") && s === "answered" && cur.status !== "working")
        throw conflict("invalid_transition", t("Do answered jde rozhodnutí vrátit jen z working (relace převzetí vzdává)."));
      status = s;
    }
    if ((cur.kind === "decision" || cur.kind === "idea") && it.title && it.title !== cur.title && (cur.status === "working" || cur.status === "done"))
      throw conflict("locked", t("Rozhodnutí už {agent} provádí nebo je hotové — znění měnit nejde, založ novou položku.", agentVars(agentOf(project))));
    const clearAnswer = (cur.kind === "decision" || cur.kind === "idea") && status === "open" && cur.status !== "open";
    const closing = (status === "done" || status === "dropped") && !(cur.status === "done" || cur.status === "dropped");
    const reopening = !(status === "done" || status === "dropped") && (cur.status === "done" || cur.status === "dropped");
    const [upd] = await tx`update items set
        title = ${it.title ?? cur.title}, owner = ${it.owner !== undefined ? it.owner : cur.owner},
        area = ${it.area !== undefined ? it.area : cur.area}, grp = ${it.grp !== undefined ? it.grp : cur.grp},
        priority = ${it.priority ?? cur.priority}, due = ${it.due !== undefined ? it.due : cur.due}, sort = ${it.sort ?? cur.sort},
        result = ${it.result !== undefined ? it.result : cur.result}, status = ${status},
        answer = case when ${clearAnswer} then null else answer end,
        answer_note = case when ${clearAnswer} then null else answer_note end,
        answered_at = case when ${clearAnswer} then null else answered_at end,
        done_at = case when ${closing} then now() when ${reopening} then null else done_at end
      where id = ${cur.id} returning ${tx(ITEM_COLS)}`;
    if (cur.createdBy === "martin")
      await audit(tx, { actor: actorOf(project), action: "martin-item.set", projectId: project.id, itemKey: key, detail: { from: cur.status, to: status, result: o.result !== undefined } });
    else if (o.status !== undefined && o.status !== cur.status)
      await audit(tx, { actor: actorOf(project), action: `${cur.kind}.status`, projectId: project.id, itemKey: key, detail: { from: cur.status, to: status } });
    const after = toItem(upd);
    const ev = eventOfChange({ id: cur.id, kind: cur.kind, owner: after.owner, before: { status: cur.status, priority: cur.priority }, after: { status: after.status, priority: after.priority } });
    if (ev) events?.push(ev);
    return apiItem(after);
  });
  if (o.status === "dropped") await pruneAssets(sql, project.id);
  return out;
}

export async function addLog(sql: Sql, project: Project, raw: unknown) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const title = cleanLine(o.title);
  if (!title || title.length > 300) throw bad("invalid_title", t("title: 1–300 znaků."));
  const result = o.result == null ? null : cleanText(o.result);
  if (result && result.length > 4000) throw bad("invalid_result", t("result má nejvýš 4000 znaků."));
  let area: string | null = null;
  if (o.area != null && o.area !== "") {
    if (typeof o.area !== "string" || !project.areas.some((a) => a.code === o.area)) throw bad("invalid_area", t("Taková oblast v projektu není."));
    area = o.area;
  }
  const out = await asProject(sql, project, async (tx) => {
    const [r] = await tx`insert into items (project_id, kind, title, area, status, result, created_by)
      values (${project.id}, 'log', ${title}, ${area}, 'done', ${result || null}, 'claude') returning id`;
    await trimLog(tx, project.id);
    return { id: String(r.id) };
  });
  await contentWritten(sql, project);
  return out;
}

/**
 * "Claude je u toho"; the first heartbeat of a project just added starts its setup's clock (migration 026). `agent`:
 * the agent the client reported, cleaned (migration 028); undefined = an older client, the stored one stays.
 */
export async function heartbeat(sql: Sql, project: Project, agent?: string) {
  const r = await beat(sql, project.id, agent);
  const setup = project.setupDoneAt === undefined ? null : setupOf({ setupDoneAt: r.setup_done_at, isSelf: project.isSelf }, r.heartbeat_at);
  return { heartbeat_at: r.heartbeat_at, setup: setup ?? "done" };
}

/** Key for Martin's own items (todos added in the UI) — the session needs a key for /claim, /done, /set. */
export const martinKey = () => `m-${randomBytes(6).toString("base64url").replace(/[^A-Za-z0-9]/g, "x")}`;

export function isKokpitError(e: unknown): e is KokpitError {
  return e instanceof KokpitError;
}

export type { Item };

/** Mass mails per day for the Termíny calendar: the tiles of the group "Maily" with a `detail.serie` (src/lib/calendar.ts). */
export async function projectMailDays(sql: Sql, projectId: string) {
  const rows = await sql`select title, body->'detail'->'serie' as serie, body->'detail'->'rozesilky' as rozesilky from items
    where project_id = ${projectId} and kind = 'tile' and grp = 'Maily' and status not in ('dropped', 'done')`;
  return mailDays(rows.map((r) => ({ title: String(r.title), serie: r.serie, rozesilky: r.rozesilky })));
}
