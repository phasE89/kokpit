import { api, json } from "@/lib/api";
import { uploadAsset } from "@/lib/data/assets";
import { KokpitError } from "@/lib/errors";
import { ASSET_MAX_INPUT } from "@/lib/images";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** POST /api/v1/assets — body = the image file (PNG, JPEG, WebP). Returns {asset, width, height, bytes}. */
export const POST = api(async (req, { sql, project }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > ASSET_MAX_INPUT) throw new KokpitError(413, "asset_too_large", t("Obrázek může mít nejvýš 4 MB."));
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length > ASSET_MAX_INPUT) throw new KokpitError(413, "asset_too_large", t("Obrázek může mít nejvýš 4 MB."));
  return json(await uploadAsset(sql, project, buf), 201);
});
