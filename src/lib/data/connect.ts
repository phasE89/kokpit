/**
 * Connecting a project from its folder (migration 020; `kokpit.py connect`). The client makes the token itself and
 * sends only its hash; nothing exists until the owner confirms the one request the client's link points to. The link
 * (a random id) and the code grant nothing — confirming needs the owner's session. Requests live 15 minutes.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { bad, conflict, notFound, KokpitError } from "../errors.ts";
import { getLang, t } from "../i18n.ts";
import { cleanLine } from "../text.ts";
import { audit, hit } from "./audit.ts";
import { connectSelf } from "./self.ts";
import { isUnconnected } from "../model.ts";
import { freeColor } from "./projects.ts";

const HEX64 = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9_-]{22}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export type ConnectRequest = { id: string; code: string; name: string; status: "pending" | "approved" | "refused"; slug: string | null; self: boolean; createdAt: string; expiresAt: string };
const toReq = (r: Record<string, unknown>): ConnectRequest => ({
  id: String(r.id), code: String(r.code), name: String(r.name), status: r.status as ConnectRequest["status"], slug: (r.slug as string | null) ?? null, self: !!r.self,
  createdAt: new Date(r.created_at as string).toISOString(), expiresAt: new Date(r.expires_at as string).toISOString(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Můj projekt" → "muj-projekt" (the same rule as the form's address). */
export const slugOf = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

/** An address for a project of this name that no project has yet: "muj-projekt", then "muj-projekt-2"… */
export async function freeSlug(sql: Sql, name: string): Promise<string> {
  const base = slugOf(name) || "projekt";
  const taken = new Set((await sql`select slug from projects where slug like ${base + "%"}`).map((x) => String(x.slug)));
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base.slice(0, 40 - String(i).length - 1).replace(/-+$/, "")}-${i}`;
  return slug;
}

/** The client's request (no login): at most 10 an hour from one address, 500 waiting at once. */
export async function createConnect(sql: Sql, raw: unknown, ip: string): Promise<{ id: string; code: string; expires_at: string; lang: string }> {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const name = cleanLine(o.name);
  if (!name || name.length > 80) throw bad("invalid_name", t("Název: 1–80 znaků."));
  if (typeof o.token_hash !== "string" || !HEX64.test(o.token_hash) || typeof o.poll_hash !== "string" || !HEX64.test(o.poll_hash) || o.token_hash === o.poll_hash)
    throw bad("invalid_hash", t("token_hash a poll_hash: sha256 šestnáctkově (64 znaků), každý jiný."));
  const hint = typeof o.token_hint === "string" && /^[A-Za-z0-9_-]{4}$/.test(o.token_hint) ? o.token_hint : null;
  if (!hint) throw bad("invalid_hint", t("token_hint: poslední 4 znaky tokenu."));
  const r = await hit(sql, `connect-ip:${ip}`, 10, 3600);
  if (!r.ok) throw new KokpitError(429, "rate_limited", t("Příliš mnoho žádostí o připojení — zkus to později."));
  await sql`delete from connect_requests where expires_at < now()`;
  const [{ n }] = await sql`select count(*)::int as n from connect_requests`;
  if (Number(n) >= 500) throw new KokpitError(429, "rate_limited", t("Příliš mnoho žádostí o připojení — zkus to později."));
  const [used] = await sql`select 1 from projects where token_hash = ${o.token_hash}`;
  if (used) throw conflict("token_used", t("Tenhle token už patří projektu."));
  const id = randomBytes(16).toString("base64url");
  const bytes = randomBytes(8);
  const code = Array.from(bytes, (b) => CODE_ALPHABET[b % 32]).join("");
  try {
    const [row] = await sql`insert into connect_requests (id, code, name, token_hash, token_hint, poll_hash, ip, self)
      values (${id}, ${code}, ${name}, ${o.token_hash}, ${hint}, ${o.poll_hash}, ${ip}, ${o.self === true}) returning expires_at`;
    return { id, code, expires_at: new Date(row.expires_at as string).toISOString(), lang: getLang() };
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw conflict("token_used", t("Tenhle token už patří projektu."));
    throw e;
  }
}

/** How the request stands, for the client that knows its poll secret: pending | approved (+ slug) | refused | expired. */
/** `permits` (approved only): the owner ticked "Povolovat příkazy tohoto projektu z Kokpitu" — the client stores it locally. */
export async function pollConnect(sql: Sql, raw: unknown): Promise<{ status: "pending" | "approved" | "refused" | "expired"; slug?: string; lang?: string; permits?: boolean }> {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (typeof o.id !== "string" || !ID.test(o.id) || typeof o.secret !== "string" || o.secret.length < 20 || o.secret.length > 200) throw notFound(t("Taková žádost tu není."));
  const [r] = await sql`select status, slug, poll_hash, permits, expires_at < now() as expired from connect_requests where id = ${o.id}`;
  const given = Buffer.from(sha(o.secret), "hex");
  if (!r || !timingSafeEqual(given, Buffer.from(String(r.poll_hash), "hex"))) throw notFound(t("Taková žádost tu není."));
  if (r.status === "approved") return { status: "approved", slug: String(r.slug), lang: getLang(), permits: r.permits === true };
  if (r.status === "refused") return { status: "refused" };
  return { status: r.expired ? "expired" : "pending" };
}

/** The one request of a link, for the owner's page (null = unknown or expired). */
export async function getConnect(sql: Sql, id: string): Promise<ConnectRequest | null> {
  if (!ID.test(id)) return null;
  const [r] = await sql`select id, code, name, status, slug, self, created_at, expires_at from connect_requests where id = ${id} and expires_at > now()`;
  return r ? toReq(r) : null;
}

/**
 * The owner confirms: the project is made with the request's token hash, in one transaction. Returns its slug.
 * `permits`: whether the client may answer Claude Code's permission prompts through Kokpit (the checkbox, default off).
 * `into`: instead of a new project, the request's token goes to this existing one — only a project no session has
 * ever connected to (`isUnconnected`: added in Kokpit, its folder file never reached a session), never Kokpit's own.
 */
export async function approveConnect(sql: Sql, id: string, ip: string | null, permits = false, into: string | null = null): Promise<{ slug: string }> {
  if (!ID.test(id)) throw notFound(t("Taková žádost tu není."));
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from connect_requests where id = ${id} for update`;
    if (!r || r.status === "refused") throw notFound(t("Taková žádost tu není."));
    if (r.status === "approved") return { slug: String(r.slug) }; // a second tap
    const [{ expired }] = await tx`select ${r.expires_at as string}::timestamptz < now() as expired`;
    if (expired) throw new KokpitError(410, "expired", t("Žádost o připojení vypršela — spusť příkaz ve složce znovu."));
    if (r.self) { // Kokpit's own folder: its token goes to the project "Kokpit"
      const { slug } = await connectSelf(tx as unknown as Sql, ip, { hash: String(r.token_hash), hint: String(r.token_hint) });
      await tx`update connect_requests set status = 'approved', slug = ${slug}, permits = ${permits === true} where id = ${id}`;
      return { slug };
    }
    if (into) {
      if (!UUID.test(into)) throw notFound(t("Projekt tu není."));
      const [p] = await tx`select id, slug, is_self, archived_at, heartbeat_at, setup_done_at from projects where id = ${into} for update`;
      if (!p) throw notFound(t("Projekt tu není."));
      if (!isUnconnected({ isSelf: !!p.is_self, archived: !!p.archived_at, heartbeatAt: p.heartbeat_at ? String(p.heartbeat_at) : null, setupDoneAt: p.setup_done_at === null ? null : String(p.setup_done_at) }))
        throw conflict("project_connected", t("K tomuhle projektu se už relace připojila — přidej nový projekt."));
      const slug = String(p.slug);
      await tx`update projects set token_hash = ${String(r.token_hash)}, token_hint = ${String(r.token_hint)}, token_created_at = now() where id = ${into}`;
      await tx`update connect_requests set status = 'approved', slug = ${slug}, permits = ${permits === true} where id = ${id}`;
      await audit(tx as unknown as Sql, { actor: "martin", action: "token.regenerate", projectId: String(p.id), detail: { hint: String(r.token_hint), connect: true, permits: permits === true }, ip });
      return { slug };
    }
    const slug = await freeSlug(tx as unknown as Sql, String(r.name));
    // a project just added waits for its session's first setup (migration 026)
    const [p] = await tx`insert into projects (slug, name, color, color2, description, areas, links, sort, token_hash, token_hint, token_created_at, setup_done_at)
      values (${slug}, ${String(r.name)}, ${await freeColor(tx as unknown as Sql)}, null, '', '[]'::jsonb, '[]'::jsonb,
              (select coalesce(max(sort), 0) + 10 from projects), ${String(r.token_hash)}, ${String(r.token_hint)}, now(), null)
      returning id`;
    await tx`update connect_requests set status = 'approved', slug = ${slug}, permits = ${permits === true} where id = ${id}`;
    await audit(tx as unknown as Sql, { actor: "martin", action: "project.create", projectId: String(p.id), detail: { slug, connect: true, permits: permits === true }, ip });
    await audit(tx as unknown as Sql, { actor: "martin", action: "token.create", projectId: String(p.id), detail: { hint: String(r.token_hint) }, ip });
    return { slug };
  }) as Promise<{ slug: string }>;
}

export async function refuseConnect(sql: Sql, id: string): Promise<void> {
  if (!ID.test(id)) return;
  await sql`update connect_requests set status = 'refused' where id = ${id} and status = 'pending'`;
}
