/**
 * Image assets of a project (ideas and decisions reference them by id). Uploaded by the project's session token,
 * served only to the signed-in owner (/media/asset/<id>). Limits per project and for the whole Kokpit; orphans older
 * than a day are pruned (when an item is dropped, and when an upload would not fit).
 */
import type { Q, Sql } from "../db.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import type { Project } from "../model.ts";
import { processAsset } from "../images.ts";
import { asProject } from "./items.ts";
import { audit } from "./audit.ts";

const MB = 1024 * 1024;
/** `count` and `bytes` per project; `total` for all projects together, so that images never fill a small (0.5 GB) database. */
export const ASSET_LIMITS = { count: 2000, bytes: 160 * MB, total: 300 * MB };

/** Refuses (413 limit_assets) an image of `size` bytes that would not fit, after images nothing uses have been pruned. */
async function ensureRoom(tx: Q, projectId: string, size: number): Promise<void> {
  const over = async (): Promise<string | null> => {
    const [c] = await tx`select count(*) filter (where project_id = ${projectId})::int as n,
      coalesce(sum(bytes) filter (where project_id = ${projectId}), 0)::bigint as b, coalesce(sum(bytes), 0)::bigint as total from assets`;
    if (Number(c.n) + 1 > ASSET_LIMITS.count) return t("Projekt má nejvýš {max} obrázků — nepoužívané se mažou samy po dni, nebo stáhni staré položky.", { max: ASSET_LIMITS.count });
    if (Number(c.b) + size > ASSET_LIMITS.bytes) return t("Obrázky projektu by měly víc než {max} MB.", { max: ASSET_LIMITS.bytes / MB });
    if (Number(c.total) + size > ASSET_LIMITS.total) return t("Obrázky všech projektů by měly víc než {max} MB.", { max: ASSET_LIMITS.total / MB });
    return null;
  };
  if (!(await over())) return;
  await pruneAssets(tx, null);
  const why = await over();
  if (why) throw new KokpitError(413, "limit_assets", why);
}

export async function uploadAsset(sql: Sql, project: Project, input: Uint8Array) {
  const a = await processAsset(input);
  return asProject(sql, project, async (tx) => {
    await ensureRoom(tx, project.id, a.data.length);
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
    await ensureRoom(tx, projectId, a.data.length);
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
export async function pruneAssets(sql: Q, projectId: string | null, minAgeHours = 24): Promise<number> {
  const r = await sql`
    delete from assets a
    where (${projectId}::uuid is null or a.project_id = ${projectId}::uuid)
      and a.created_at < now() - make_interval(hours => ${minAgeHours})
      and not exists (
        select 1 from items i, jsonb_array_elements(case when jsonb_typeof(i.body -> 'obrazky') = 'array' then i.body -> 'obrazky' else '[]'::jsonb end) o
        where i.project_id = a.project_id and i.status <> 'dropped' and o ->> 'asset' = a.id::text)`;
  return r.count;
}
