import { api, content, json } from "@/lib/api";
import { setBoard } from "@/lib/data/numbersBoard";
import { contentWritten } from "@/lib/data/projects";

export const dynamic = "force-dynamic";

/** PUT /api/v1/board — the project's "Čísla · Přehled", whole (docs/api.md). Aggregates only; 400 invalid_board otherwise. */
export const PUT = api(async (req, { sql, project }) => {
  const r = await setBoard(sql, project.id, await content(req));
  await contentWritten(sql, project);
  return json(r);
});
