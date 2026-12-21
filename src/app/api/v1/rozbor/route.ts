import { api, content, json } from "@/lib/api";
import { setAnalysis } from "@/lib/data/numbersBoard";
import { contentWritten } from "@/lib/data/projects";

export const dynamic = "force-dynamic";

/** PUT /api/v1/rozbor — one day's "Rozbor dne" on top of Čísla (docs/api.md); the same day again replaces it. */
export const PUT = api(async (req, { sql, project }) => {
  const r = await setAnalysis(sql, project.id, await content(req));
  await contentWritten(sql, project);
  return json(r);
});
