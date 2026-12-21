import { isMartin } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { soundFile } from "@/lib/data/sound";
import { ownerLocale } from "@/lib/api";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

const deny = async () => {
  await ownerLocale();
  return new Response(t("Nenalezeno."), { status: 404, headers: { "Cache-Control": "no-store" } });
};

/** A sound file of the owner's (a new message, or what waits on him), for him only; `?v=<hash>` says which. */
export async function GET(req: Request) {
  if (!(await isMartin())) return deny();
  const r = await soundFile(getSql(), new URL(req.url).searchParams.get("v") ?? "");
  if (!r) return deny();
  const etag = `"${r.hash}"`;
  const headers = {
    "Cache-Control": "private, max-age=604800",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(r.data), { headers: { ...headers, "Content-Type": r.type } });
}
