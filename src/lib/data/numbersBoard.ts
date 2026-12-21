/** "Čísla · Přehled" board (migration 017): stored whole per project, read by the Čísla tab. */
import type { Sql } from "../db.ts";
import { ANALYSES_SHOWN, validateAnalysis, validateBoard, type Analysis, type Board } from "../board.ts";

export async function setBoard(sql: Sql, projectId: string, raw: unknown): Promise<{ stored: true; updated_at: string }> {
  const b = validateBoard(raw);
  const [r] = await sql`insert into number_boards (project_id, body) values (${projectId}, ${sql.json(b as never)})
    on conflict (project_id) do update set body = excluded.body, updated_at = now() returning updated_at`;
  return { stored: true, updated_at: new Date(r.updated_at as string).toISOString() };
}

export async function getBoard(sql: Sql, projectId: string): Promise<Board | null> {
  const [r] = await sql`select body from number_boards where project_id = ${projectId}`;
  return r ? (r.body as Board) : null;
}

/** "Rozbor dne" (migration 037): one a day per project; the same day replaces it, older than 60 days go. */
export async function setAnalysis(sql: Sql, projectId: string, raw: unknown): Promise<{ stored: true; den: string; updated_at: string }> {
  const a = validateAnalysis(raw);
  const [r] = await sql`insert into number_analyses (project_id, den, body) values (${projectId}, ${a.den}, ${sql.json(a as never)})
    on conflict (project_id, den) do update set body = excluded.body, updated_at = now() returning updated_at`;
  await sql`delete from number_analyses where project_id = ${projectId} and den < current_date - 60`;
  return { stored: true, den: a.den, updated_at: new Date(r.updated_at as string).toISOString() };
}

/** The newest analyses first (at most ANALYSES_SHOWN). */
export async function getAnalyses(sql: Sql, projectId: string): Promise<Analysis[]> {
  const rows = await sql`select body from number_analyses where project_id = ${projectId} order by den desc limit ${ANALYSES_SHOWN}`;
  return rows.map((r) => r.body as Analysis);
}
