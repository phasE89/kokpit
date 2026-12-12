import { isMartin } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { ownerLocale } from "@/lib/api";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

const deny = async () => {
  await ownerLocale();
  return new Response(t("Nenalezeno."), { status: 404, headers: { "Cache-Control": "no-store" } });
};

/** Project logo for the signed-in owner: private cache, ETag = logo hash (the page asks with ?v=<hash>). */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await isMartin())) return deny();
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) return deny();
  const [r] = await getSql()`select logo, logo_type, logo_hash from projects where slug = ${slug} and logo is not null`;
  if (!r) return deny();
  const etag = `"${r.logo_hash}"`;
  const headers = {
    "Cache-Control": "private, max-age=86400",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(r.logo as Buffer), { headers: { ...headers, "Content-Type": String(r.logo_type) } });
}
