import { api, errorJson } from "@/lib/api";
import { assetData } from "@/lib/data/assets";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** GET /api/v1/assets/{id} — the stored image (WebP) of the project, e.g. an image Martin attached to a message. */
export const GET = api(async (_req, { sql, project }, params) => {
  const a = await assetData(sql, project, params.id ?? "");
  if (!a) return errorJson(404, "not_found", t("Takový obrázek tu není."));
  return new Response(new Uint8Array(a.data), { headers: { "Content-Type": "image/webp", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
});
