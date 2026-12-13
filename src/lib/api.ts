/**
 * Route handler helpers for `/api/v1/*`: bearer token → project, rate limits, JSON errors.
 * Limits: 300 requests / minute per project; 20 unauthenticated requests / minute per IP (token guessing).
 *
 * Quiet polls (src/lib/quiet.ts): a route may answer an idle watcher's question before the database is touched
 * (`quiet`), and every request that is not a GET wakes the project's watcher afterwards — unless the route says its
 * writes change nothing a watcher is told (`calm`: heartbeat, usage).
 */
import "server-only";
import { getSql, type Sql } from "./db.ts";
import { KokpitError } from "./errors.ts";
import { projectByToken } from "./data/projects.ts";
import { hit } from "./data/audit.ts";
import { ipOf } from "./auth/ip.ts";
import type { Project } from "./model.ts";
import { requestLocale } from "./data/locale.ts";
import { t } from "./i18n.ts";
import { generation, generationAll, wake } from "./quiet.ts";
import { secretIn } from "./secrets.ts";

const H = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };

export function json(data: unknown, status = 200, extra?: Record<string, string>) {
  return new Response(JSON.stringify(data), { status, headers: { ...H, ...extra } });
}

export function errorJson(status: number, code: string, message: string, details?: unknown, extra?: Record<string, string>) {
  return json({ error: { code, message, ...(details !== undefined ? { details } : {}) } }, status, extra);
}

/** `before`: the project's cache generation from before the token was checked (routes with `quiet`; null = keep nothing). */
export type Ctx = { sql: Sql; project: Project; ip: string; token: string; before: string | null };

export type ApiOptions = {
  /** Asked first, with the bearer token as sent (not verified): a Response = the answer without the database. */
  quiet?: (req: Request, token: string) => Promise<Response | null>;
  /** This route's writes change nothing that `GET /pending` returns: the project's watcher is not woken. */
  calm?: boolean;
};

/** The owner's language for an entry point that does not go through `api()` (no database → KOKPIT_LANG). */
export async function ownerLocale(): Promise<void> {
  let sql: Sql | null = null;
  try { sql = getSql(); } catch { /* no database */ }
  try { await requestLocale(sql); } catch { /* keep the language known so far */ }
}

/** Wraps a handler: authenticates, rate-limits, maps KokpitError to JSON and anything else to a 500 without details. */
export function api(handler: (req: Request, ctx: Ctx, params: Record<string, string>) => Promise<Response>, opt: ApiOptions = {}) {
  return async (req: Request, route: { params: Promise<Record<string, string>> }): Promise<Response> => {
    const ip = ipOf(req.headers);
    const m = /^Bearer\s+(\S+)$/.exec(req.headers.get("authorization") ?? "");
    if (opt.quiet && m) {
      try {
        const r = await opt.quiet(req, m[1]);
        if (r) return r;
      } catch (e) { console.error("quiet path", e); }
    }
    let sql: Sql;
    try {
      sql = getSql();
    } catch {
      return errorJson(503, "no_database", t("Databáze není nastavená."));
    }
    try {
      await requestLocale(sql);
      // read before the token is checked: what this request leaves in the cache must not outlive a write of the
      // owner that came after the check (a new token, a removed project)
      const all = opt.quiet && m ? await generationAll() : null;
      const project = m ? await projectByToken(sql, m[1]) : null;
      if (!project) {
        const r = await hit(sql, `api-ip:${ip}`, 20, 60);
        if (!r.ok) return errorJson(429, "rate_limited", t("Příliš mnoho požadavků bez platného tokenu."), undefined, { "Retry-After": String(r.retryAfter) });
        return errorJson(401, "unauthorized", t("Chybí nebo nesedí token projektu (Authorization: Bearer kk_…)."), undefined, { "WWW-Authenticate": "Bearer" });
      }
      const r = await hit(sql, `api:${project.id}`, 300, 60);
      if (!r.ok) return errorJson(429, "rate_limited", t("Příliš mnoho požadavků — zpomal."), undefined, { "Retry-After": String(r.retryAfter) });
      try {
        const before = opt.quiet ? await generation(project.id, all) : null;
        return await handler(req, { sql, project, ip, token: m![1], before }, await route.params);
      } finally {
        // after the write is committed (or failed half way): the watcher's next question goes to the database
        if (req.method !== "GET" && req.method !== "HEAD" && !opt.calm) await wake(project.id);
      }
    } catch (e) {
      if (e instanceof KokpitError) return errorJson(e.status, e.code, e.message, e.details);
      if ((e as { code?: string }).code === "P0001") return errorJson(409, "locked", (e as Error).message);
      console.error("api error", e);
      return errorJson(500, "server_error", t("Chyba serveru."));
    }
  };
}

/** Request body as JSON (max 2 MB); invalid JSON → 400. */
export async function body(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 2_000_000) throw new KokpitError(413, "too_large", t("Tělo požadavku je větší než 2 MB."));
  const text = await req.text();
  if (text.length > 2_000_000) throw new KokpitError(413, "too_large", t("Tělo požadavku je větší než 2 MB."));
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new KokpitError(400, "invalid_json", t("Tělo požadavku není platný JSON."));
  }
}

/**
 * A body an agent writes text into: as `body`, and nothing in it may look like a secret (src/lib/secrets.ts) —
 * answered 400 `looks_secret` before anything is stored. The answer names the place and the kind, never the text.
 */
export async function content(req: Request, skip: string[] = []): Promise<unknown> {
  const b = await body(req);
  // `skip`: fields of the body that are random by design (a permit's nonce) — never a text of the agent
  const checked = skip.length && b && typeof b === "object" && !Array.isArray(b)
    ? Object.fromEntries(Object.entries(b).filter(([k]) => !skip.includes(k))) : b;
  const hit = secretIn(checked);
  if (hit) {
    throw new KokpitError(400, "looks_secret",
      t("„{where}“ vypadá, že nese tajemství ({kind}). Tajemství do Kokpitu nepatří: pošli text bez něj (ukázku zkrať, např. kk_…).", { where: hit.path, kind: hit.kind }),
      [{ path: hit.path, message: hit.kind }]);
  }
  return b;
}

export const keyParam = (p: Record<string, string>) => {
  const k = decodeURIComponent(p.key ?? "");
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(k)) throw new KokpitError(404, "not_found", t("Taková položka tu není."));
  return k;
};
