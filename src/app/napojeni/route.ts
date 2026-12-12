import { ownerLocale } from "@/lib/api";
import { guideFile, serveAgentFile } from "@/lib/agentfiles";
import { getLang, isLang } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/**
 * GET /napojeni — the connect guide for an agent (public, no login; `src/proxy.ts`): Czech `?lang=cs`, English
 * `?lang=en`, without it the installation's language. `.kokpit.json` points here (`navod`).
 */
async function guide(req: Request): Promise<Response> {
  const asked = new URL(req.url).searchParams.get("lang");
  let lang = isLang(asked) ? asked : null;
  if (!lang) {
    await ownerLocale();
    lang = getLang();
  }
  return serveAgentFile(req, guideFile(lang), "text/markdown; charset=utf-8", { "Content-Language": lang, Vary: "Accept-Encoding" });
}

export const GET = guide;
export const HEAD = guide;
