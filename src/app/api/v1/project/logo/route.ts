import { api, json } from "@/lib/api";
import { apiProject, projectById, setSessionLogo } from "@/lib/data/projects";
import { hit } from "@/lib/data/audit";
import { KokpitError } from "@/lib/errors";
import { LOGO_MAX_INPUT } from "@/lib/images";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** Logo uploads per project and hour: each one is decoded and re-encoded several times (sharp). */
const LOGO_PER_HOUR = 20;

/**
 * POST /api/v1/project/logo — body = the logo file (PNG, JPEG or WebP, ≤ 3.9 MB; never SVG): the same processing and
 * limits as the owner's upload in Nastavení (`processLogo`). Only the token's own project, and only while it has no logo
 * or one from the folder or a session — the owner's logo wins (409 `owner_logo`). Returns the project as `GET /project`.
 */
export const POST = api(async (req, { sql, project }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > LOGO_MAX_INPUT) throw new KokpitError(413, "logo_too_large", t("Logo může mít nejvýš 3,9 MB."));
  const r = await hit(sql, `api-logo:${project.id}`, LOGO_PER_HOUR, 3600);
  if (!r.ok) throw new KokpitError(429, "rate_limited", t("Logo jde nahrát nejvýš {n}× za hodinu.", { n: LOGO_PER_HOUR }));
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length > LOGO_MAX_INPUT) throw new KokpitError(413, "logo_too_large", t("Logo může mít nejvýš 3,9 MB."));
  await setSessionLogo(sql, project, buf);
  return json(apiProject(await projectById(sql, project.id)), 201);
});
