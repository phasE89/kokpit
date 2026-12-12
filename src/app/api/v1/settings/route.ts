import { api, json } from "@/lib/api";
import { apiWork } from "@/lib/data/projects";

export const dynamic = "force-dynamic";

/** GET /api/v1/settings — the project's work settings: `{settings: {model, effort, changed_at}}` ("auto" = not set). */
export const GET = api(async (_req, { project }) => json({ settings: apiWork(project.work) }));
