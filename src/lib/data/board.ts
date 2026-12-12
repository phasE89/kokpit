/**
 * Martin's operations (called from server actions after `requireMartin()`): answer a decision, take it back,
 * todos and events. Messages are Czech and shown on the page.
 */
import type { Sql } from "../db.ts";
import { KokpitError, bad, conflict, notFound } from "../errors.ts";
import { ITEM_COLS, toItem } from "./rows.ts";
import { audit } from "./audit.ts";
import { settleWaiting } from "./progress.ts";
import { martinKey } from "./items.ts";
import { IDEA_OPTIONS, decisionOf, NOTE_MAX, OTHER, parseAreas } from "../model.ts";
import { cleanText } from "../text.ts";
import { validateTodo } from "../validate.ts";
import { pragueDay } from "../time.ts";
import { parseSettings } from "../msgsettings.ts";
import { t, tk } from "../i18n.ts";
import { agentWords } from "./projects.ts";
import { agentOf, agentVars } from "../agent.ts";

export const STALE = tk("Rozhodnutí se mezitím změnilo — obnov stránku.");

/**
 * Answer (`answer` = option id or "other" with a note) or take back (`answer` null). `seen` = `updated_at` exactly
 * as the page got it; a different value (Claude changed the wording or took it over meanwhile) → STALE, nothing written.
 * `settings` = the message settings sent with the answer (`{model}`, msgsettings.ts); an idea keeps a model only with
 * "udelat" (Později / Nedělat give the session no work). Taking back clears it with the answer.
 */
export async function answerDecision(sql: Sql, id: string, answer: string | null, noteRaw: string | null, seen: string, ip: string | null, settingsRaw: unknown = null) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const ps = parseSettings(settingsRaw);
  if (ps.error) throw bad("invalid_model", ps.error);
  if (answer !== null && (typeof answer !== "string" || answer.length > 80)) throw bad("invalid_answer", t("Rozhodnutí: taková volba tu není — obnov stránku."));
  const note = cleanText(noteRaw ?? "");
  if (note.length > NOTE_MAX) throw bad("invalid_note", t("Poznámka má nejvýš {max} znaků.", { max: NOTE_MAX }));
  if (!seen || !Number.isFinite(Date.parse(seen))) throw conflict("stale", t(STALE));
  return sql.begin(async (tx) => {
    const [row] = await tx`select ${tx(ITEM_COLS)}, updated_at = ${seen}::timestamptz as fresh from items where id = ${id} for update`;
    if (!row || (row.kind !== "decision" && row.kind !== "idea")) throw notFound(t("Rozhodnutí tu už není — obnov stránku."));
    if (!row.fresh) throw conflict("stale", t(STALE));
    const it = toItem(row);
    if (it.status === "working") throw conflict("working", t("Rozhodnutí už {agent} provádí — změnit ho teď nejde.", await agentWords(tx, it.projectId)));
    if (it.status === "done" || it.status === "dropped") throw conflict("closed", t("Rozhodnutí je už vyřízené — změnit ho nejde."));
    if (answer === null) {
      if (it.status !== "answered") return { id, status: it.status, updatedAt: it.updatedAt };
      const [u] = await tx`update items set status = 'open', answer = null, answer_note = null, answered_at = null, model = null, effort = null
        where id = ${id} returning status, updated_at`;
      await audit(tx, { actor: "martin", action: `${it.kind}.takeback`, projectId: it.projectId, itemKey: it.key, detail: { answer: it.answer }, ip });
      return { id, status: u.status as string, updatedAt: u.updated_at as string };
    }
    const d = it.kind === "idea" ? { options: IDEA_OPTIONS } : decisionOf(it);
    if (answer === OTHER && it.kind === "idea") {
      throw bad("invalid_answer", t("Návrh: vyber Udělat, Později, nebo Nedělat (poznámku přidej k volbě)."));
    } else if (answer === OTHER) {
      if (!note) throw bad("note_required", t("Napiš, jak to udělat jinak."));
    } else if (!d.options.some((o) => o.id === answer)) {
      throw bad("invalid_answer", t("Rozhodnutí: taková volba tu není — obnov stránku."));
    }
    const noWork = it.kind === "idea" && answer !== "udelat";
    const model = noWork ? null : ps.settings.model;
    const effort = noWork ? null : ps.settings.effort;
    const [u] = await tx`update items set status = 'answered', answer = ${answer}, answer_note = ${note || null}, answered_at = clock_timestamp(),
        model = ${model}, effort = ${effort}
      where id = ${id} returning status, updated_at, answered_at`;
    // the answer settles what this item's work waited on him for
    await settleWaiting(tx, { itemId: id });
    await audit(tx, { actor: "martin", action: `${it.kind}.answer`, projectId: it.projectId, itemKey: it.key, detail: { answer, note: note ? note.slice(0, 200) : undefined, model: model ?? undefined, effort: effort ?? undefined }, ip });
    return { id, status: u.status as string, updatedAt: u.updated_at as string, answeredAt: u.answered_at as string, model, effort };
  });
}

async function projectAreas(sql: Sql, projectId: string) {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw notFound(t("Projekt tu není."));
  const [p] = await sql`select areas, archived_at, agent, heartbeat_at from projects where id = ${projectId}`;
  if (!p) throw notFound(t("Projekt tu není."));
  return { areas: parseAreas(p.areas), agent: agentVars(agentOf({ agent: typeof p.agent === "string" ? p.agent : null, heartbeatAt: p.heartbeat_at ? String(p.heartbeat_at) : null })) };
}

export async function addTodo(sql: Sql, projectId: string, raw: unknown, ip: string | null) {
  const { areas, agent } = await projectAreas(sql, projectId);
  const v = validateTodo(raw, areas, pragueDay(new Date()), agent);
  if (!v.todo) throw bad("invalid_todo", v.error ?? t("Úkol není v pořádku."));
  const todo = v.todo;
  const [r] = await sql`insert into items (project_id, kind, key, owner, area, title, body, due, priority, model, effort, created_by)
    values (${projectId}, 'todo', ${martinKey()}, ${todo.owner}, ${todo.area}, ${todo.title}, ${sql.json((todo.note ? { poznamka: todo.note } : {}) as never)},
            ${todo.due}, ${todo.priority ?? 0}, ${todo.model ?? null}, ${todo.effort ?? null}, 'martin') returning id, key`;
  await audit(sql, { actor: "martin", action: "todo.add", projectId, itemKey: r.key as string, detail: { owner: todo.owner, model: todo.model ?? undefined, effort: todo.effort ?? undefined }, ip });
  return { id: String(r.id) };
}

export async function setTodoState(sql: Sql, id: string, state: string, ip: string | null) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const [row] = await sql`select kind, status, project_id, key from items where id = ${id}`;
  if (!row) throw notFound(t("Položka tu už není — obnov stránku."));
  const allowed = row.kind === "todo" ? ["done", "open", "dropped"] : row.kind === "event" ? ["done", "open"] : [];
  if (!allowed.includes(state)) throw bad("invalid_state", t("Úkol: tohle s touhle položkou udělat nejde."));
  if (row.status === "working" && state === "dropped") throw conflict("working", t("Úkol: {agent} na něm právě dělá — zrušit ho teď nejde.", await agentWords(sql, row.project_id as string)));
  await sql`update items set status = ${state}, done_at = ${state === "open" ? null : sql`now()`} where id = ${id}`;
  await audit(sql, { actor: "martin", action: `${row.kind}.${state}`, projectId: row.project_id as string, itemKey: row.key as string, ip });
  return { id, status: state };
}

export async function editTodo(sql: Sql, id: string, raw: unknown, ip: string | null) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const [row] = await sql`select ${sql(ITEM_COLS)} from items where id = ${id}`;
  if (!row || row.kind !== "todo") throw notFound(t("Úkol tu už není — obnov stránku."));
  const it = toItem(row);
  const { areas, agent } = await projectAreas(sql, it.projectId);
  const v = validateTodo({ owner: it.owner, priority: it.priority, ...(raw as object) }, areas, pragueDay(new Date()), agent);
  if (!v.todo) throw bad("invalid_todo", v.error ?? t("Úkol není v pořádku."));
  const todo = v.todo;
  const body = { ...it.body };
  if (todo.note) body.poznamka = todo.note; else delete body.poznamka;
  // a session's todo (created_by claude) has no model of Martin's; his own keeps the stored one unless the form sent one
  const mine = it.createdBy === "martin" && todo.owner === "claude";
  const model = !mine ? null : todo.model !== undefined ? todo.model : it.model ?? null;
  const effort = !mine ? null : todo.effort !== undefined ? todo.effort : it.effort ?? null;
  await sql`update items set title = ${todo.title}, owner = ${todo.owner}, area = ${todo.area}, due = ${todo.due}, priority = ${todo.priority ?? 0},
    body = ${sql.json(body as never)}, model = ${model}, effort = ${effort} where id = ${id}`;
  await audit(sql, { actor: "martin", action: "todo.edit", projectId: it.projectId, itemKey: it.key, ip });
  return { id };
}

export function errorText(e: unknown): string {
  if (e instanceof KokpitError) return e.message;
  console.error(e);
  return t("Něco se nepovedlo. Zkus to znovu.");
}

/** Martin may delete a todo he created himself (sessions' todos can only be closed). */
export async function deleteTodo(sql: Sql, id: string, ip: string | null) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const [row] = await sql`select kind, created_by, project_id, key, title from items where id = ${id}`;
  if (!row) throw notFound(t("Úkol tu už není — obnov stránku."));
  if (row.kind !== "todo" || row.created_by !== "martin") throw conflict("not_own", t("Úkol: smazat jde jen úkol, který jsi zadal ty."));
  await sql`delete from items where id = ${id}`;
  await audit(sql, { actor: "martin", action: "todo.delete", projectId: row.project_id as string, itemKey: row.key as string, detail: { title: String(row.title).slice(0, 120) }, ip });
  return { id };
}
