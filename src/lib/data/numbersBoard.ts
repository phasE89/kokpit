/** "Čísla · Přehled" board (migration 017): stored whole per project, read by the Čísla tab. */
import type { Sql } from "../db.ts";
import { validateBoard, type Board } from "../board.ts";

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
