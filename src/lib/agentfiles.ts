/**
 * The connect guide and the session client, served to any agent without login (`/napojeni`, `/kokpit.py`): the
 * repository's own public files `client/CONNECT.md`, `client/NAPOJENI.md` and `client/kokpit.py`, exactly as this
 * deployment ships them (traced into the build by `next.config.ts` `outputFileTracingIncludes`). Nothing of the
 * installation is in them — no address, token, project or version. Read once per server instance.
 */
import "server-only";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Lang } from "./i18n.ts";

export type AgentFile = { body: string; sha256: string; etag: string };

const cache = new Map<string, AgentFile>();

function load(name: "kokpit.py" | "CONNECT.md" | "NAPOJENI.md", fix?: (s: string) => string): AgentFile {
  const hit = cache.get(name);
  if (hit) return hit;
  const raw = readFileSync(join(process.cwd(), "client", name), "utf8");
  const body = fix ? fix(raw) : raw;
  const sha256 = createHash("sha256").update(body, "utf8").digest("hex");
  const f = { body, sha256, etag: `"${sha256}"` };
  cache.set(name, f);
  return f;
}

/** The guide's links to its other-language twin point at this route, not at a repository file that is not served. */
export const guideLinks = (s: string) => s.replace(/\]\(NAPOJENI\.md\)/g, "](napojeni?lang=cs)").replace(/\]\(CONNECT\.md\)/g, "](napojeni?lang=en)");

export const guideFile = (lang: Lang): AgentFile => load(lang === "cs" ? "NAPOJENI.md" : "CONNECT.md", guideLinks);
export const clientFile = (): AgentFile => load("kokpit.py");

/** The response for one of them: strong ETag, `no-cache` (always revalidated, cheap with the ETag), never framed or run. */
export function serveAgentFile(req: Request, f: AgentFile, type: string, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Cache-Control": "no-cache",
    ETag: f.etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    ...extra,
  };
  const inm = req.headers.get("if-none-match");
  if (inm && inm.split(",").some((v) => v.trim() === f.etag)) return new Response(null, { status: 304, headers });
  return new Response(req.method === "HEAD" ? null : f.body, { headers });
}
