import { api, content, json } from "@/lib/api";
import { putMetrics } from "@/lib/data/metrics";
import { contentWritten } from "@/lib/data/projects";

export const dynamic = "force-dynamic";

/** PUT /api/v1/metrics {metrics: [...], points: [...], delete_missing?} — the first numbers also end the first setup. */
export const PUT = api(async (req, { sql, project }) => {
  const r = await putMetrics(sql, project, await content(req));
  await contentWritten(sql, project);
  return json(r);
});
