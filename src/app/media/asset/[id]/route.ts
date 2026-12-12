import { isMartin } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { ownerLocale } from "@/lib/api";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

const deny = async () => {
  await ownerLocale();
  return new Response(t("Nenalezeno."), { status: 404, headers: { "Cache-Control": "no-store" } });
};

/**
 * An item image for the signed-in owner; `?t=2` = card thumbnail (`t=1` = the same, older address: thumbnails were
 * regenerated 480 px wide and the new address skips week-long cached old ones). Private cache, ETag = content hash.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isMartin())) return deny();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return deny();
  const t = new URL(req.url).searchParams.get("t");
  const thumb = t === "1" || t === "2";
  const [r] = thumb
    ? await getSql()`select thumb as data, hash from assets where id = ${id}`
    : await getSql()`select data, hash from assets where id = ${id}`;
  if (!r) return deny();
  const etag = `"${r.hash}${thumb ? "t2" : ""}"`;
  const headers = {
    "Cache-Control": "private, max-age=604800, immutable",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(r.data as Buffer), { headers: { ...headers, "Content-Type": "image/webp" } });
}
