import { api, body, json } from "@/lib/api";
import { t } from "@/lib/i18n";
import { bad } from "@/lib/errors";
import { apiProject, finishSetup, projectById, setSessionIcon, setSessionTabs } from "@/lib/data/projects";
import { parseIcon } from "@/lib/icon";

export const dynamic = "force-dynamic";

const USAGE = () => t("Pošli {\"tabs\": [...]}, {\"icon\": \"🏺\"} nebo {\"setup_done\": true}.");

/** GET /api/v1/project — which project this token belongs to. */
export const GET = api(async (_req, { project }) => json(apiProject(project)));

/**
 * PATCH /api/v1/project {tabs?: [...], icon?: "🏺" | null, setup_done?: true} — the session's first setup: the tabs that
 * make sense for the project (known names only, Teď always), its emoji icon (one emoji, `src/lib/icon.ts`; null clears)
 * and "the setup is done". Only the token's own project; nothing else changes here. All checked before anything is written.
 */
export const PATCH = api(async (req, { sql, project }) => {
  const b = await body(req);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw bad("invalid_body", USAGE());
  const o = b as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => k !== "tabs" && k !== "setup_done" && k !== "icon");
  if (extra.length || (o.tabs === undefined && o.setup_done === undefined && o.icon === undefined)) throw bad("invalid_body", USAGE());
  if (o.setup_done !== undefined && o.setup_done !== true) throw bad("invalid_setup", t("setup_done jen jako true."));
  const icon = o.icon === undefined ? null : parseIcon(o.icon);
  if (icon && !icon.ok) throw bad("invalid_icon", icon.error);
  if (o.tabs !== undefined) await setSessionTabs(sql, project, o.tabs);
  if (o.icon !== undefined) await setSessionIcon(sql, project, o.icon);
  if (o.setup_done === true) await finishSetup(sql, project.id, `project:${project.slug}`, "session");
  return json(apiProject(await projectById(sql, project.id)));
});
