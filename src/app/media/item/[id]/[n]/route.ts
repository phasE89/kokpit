import { createHash } from "node:crypto";
import { isMartin } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { ownerLocale } from "@/lib/api";
import { t } from "@/lib/i18n";
import { thumbnail } from "@/lib/images";
import { safeImageSrc } from "@/lib/safe";

export const dynamic = "force-dynamic";

const SIZES = new Set([64, 96, 160]);
const deny = async () => {
  await ownerLocale();
  return new Response(t("Nenalezeno."), { status: 404, headers: { "Cache-Control": "no-store" } });
};

/** Small WebP thumbnail of a decision image (rows show it without carrying the image in the page data). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  if (!(await isMartin())) return deny();
  const { id, n } = await params;
  const w = Number(new URL(req.url).searchParams.get("w") ?? 96);
  const idx = Number(n);
  if (!/^[0-9a-f-]{36}$/.test(id) || !Number.isInteger(idx) || idx < 0 || idx > 1 || !SIZES.has(w)) return deny();
  const [r] = await getSql()`select body -> 'obrazky' -> ${idx}::int ->> 'src' as src, updated_at from items where id = ${id}`;
  const src = safeImageSrc(r?.src);
  if (!src) return deny();
  const etag = `"${createHash("sha256").update(`${id}:${idx}:${w}:${r.updated_at}`).digest("hex").slice(0, 16)}"`;
  const headers = {
    "Cache-Control": "private, max-age=3600",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(await thumbnail(src, w)), { headers: { ...headers, "Content-Type": "image/webp" } });
}
