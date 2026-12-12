/**
 * Image assets of a project (ideas and decisions reference them by id). Uploaded by the project's session token,
 * served only to the signed-in owner (/media/asset/<id>). Limits per project; orphans older than a day are pruned.
 */
import type { Sql } from "../db.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import type { Project } from "../model.ts";
import { processAsset } from "../images.ts";
import { asProject } from "./items.ts";
import { audit } from "./audit.ts";

export const ASSET_LIMITS = { count: 400, bytes: 80 * 1024 * 1024 };

export async function uploadAsset(sql: Sql, project: Project, input: Uint8Array) {
  const a = await processAsset(input);
  return asProject(sql, project, async (tx) => {
    const [c] = await tx`select count(*)::int as n, coalesce(sum(bytes), 0)::bigint as b from assets where project_id = ${project.id}`;
    if (Number(c.n) + 1 > ASSET_LIMITS.count) throw new KokpitError(413, "limit_assets", t("Projekt má nejvýš {max} obrázků — nepoužívané se mažou samy po dni, nebo stáhni staré položky.", { max: ASSET_LIMITS.count }));
    if (Number(c.b) + a.data.length > ASSET_LIMITS.bytes) throw new KokpitError(413, "limit_assets", t("Obrázky projektu by měly víc než 80 MB."));
    const [r] = await tx`insert into assets (project_id, mime, data, thumb, width, height, bytes, hash)
      values (${project.id}, 'image/webp', ${a.data}, ${a.thumb}, ${a.width}, ${a.height}, ${a.data.length}, ${a.hash}) returning id::text`;
    await audit(tx, { actor: `project:${project.slug}`, action: "asset.upload", projectId: project.id, detail: { id: r.id, bytes: a.data.length } });
    return { asset: String(r.id), width: a.width, height: a.height, bytes: a.data.length };
  });
}

/** Martin's image for a message in the Zprávy tab: same store and limits, PNG/JPEG/WebP/GIF, checked by content. */
export async function uploadMartinAsset(sql: Sql, projectId: string, input: Uint8Array, ip: string | null) {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw new KokpitError(404, "not_found", t("Projekt tu není."));
  const a = await processAsset(input, { gif: true });
  return sql.begin(async (tx) => {
    const [p] = await tx`select id from projects where id = ${projectId} and archived_at is null`;
    if (!p) throw new KokpitError(404, "not_found", t("Projekt tu není."));
    const [c] = await tx`select count(*)::int as n, coalesce(sum(bytes), 0)::bigint as b from assets where project_id = ${projectId}`;
    if (Number(c.n) + 1 > ASSET_LIMITS.count) throw new KokpitError(413, "limit_assets", t("Projekt má nejvýš {max} obrázků.", { max: ASSET_LIMITS.count }));
    if (Number(c.b) + a.data.length > ASSET_LIMITS.bytes) throw new KokpitError(413, "limit_assets", t("Obrázky projektu by měly víc než 80 MB."));
    const [r] = await tx`insert into assets (project_id, mime, data, thumb, width, height, bytes, hash)
      values (${projectId}, 'image/webp', ${a.data}, ${a.thumb}, ${a.width}, ${a.height}, ${a.data.length}, ${a.hash}) returning id::text`;
    await audit(tx, { actor: "martin", action: "asset.upload", projectId, detail: { id: r.id, bytes: a.data.length }, ip });
    return { asset: String(r.id) };
  }) as Promise<{ asset: string }>;
}

/** The stored (WebP) image of a project, for the session's client; null when the project has no such image. */
export async function assetData(sql: Sql, project: Project, id: string): Promise<{ data: Buffer; hash: string } | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [r] = await sql`select data, hash from assets where id = ${id} and project_id = ${project.id}`;
  return r ? { data: r.data as Buffer, hash: String(r.hash) } : null;
}

/** Deletes assets no item of the project references, older than `minAgeHours` (a fresh upload may wait for its item). */
export async function pruneAssets(sql: Sql, projectId: string | null, minAgeHours = 24): Promise<number> {
  const r = await sql`
    delete from assets a
    where (${projectId}::uuid is null or a.project_id = ${projectId}::uuid)
      and a.created_at < now() - make_interval(hours => ${minAgeHours})
      and not exists (
        select 1 from items i, jsonb_array_elements(case when jsonb_typeof(i.body -> 'obrazky') = 'array' then i.body -> 'obrazky' else '[]'::jsonb end) o
        where i.project_id = a.project_id and i.status <> 'dropped' and o ->> 'asset' = a.id::text)`;
  return r.count;
}
