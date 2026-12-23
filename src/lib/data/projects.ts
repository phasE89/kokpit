/**
 * Projects: create, edit, archive, API token. A token is `kk_<43 chars>`; only sha256(token) is stored; it is
 * returned exactly once (creation or regeneration).
 */
import { PROJECT_COLORS, nextColor } from "../projcolor.ts";
import { createHash, randomBytes } from "node:crypto";
import type { Q, Sql } from "../db.ts";
import { bad, conflict, notFound } from "../errors.ts";
import { getLang, t } from "../i18n.ts";
import { PROJECT_COLS, toProject } from "./rows.ts";
import { audit, type Actor } from "./audit.ts";
import { SETUP_MAX_MIN, TABS, isTab, setupOf, type Project, type Tab } from "../model.ts";
import type { ProjectInput } from "../validate.ts";
import { logoColor, processLogo } from "../images.ts";
import { parseIcon } from "../icon.ts";
import { isEffort, isModel, parseSettings, type WorkSettings } from "../msgsettings.ts";
import { agentOf, agentVars, type AgentVars } from "../agent.ts";

export const hashToken = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

export function newToken(): { token: string; hash: string; hint: string } {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token), hint: token.slice(-4) };
}

/** Project of a bearer token (not archived), or null. */
export async function projectByToken(sql: Sql, token: string): Promise<Project | null> {
  if (!/^kk_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [r] = await sql`select ${sql(PROJECT_COLS)} from projects where token_hash = ${hashToken(token)} and archived_at is null`;
  return r ? toProject(r) : null;
}

/**
 * The project as its session sees it (`GET` / `PATCH /api/v1/project`, `POST /api/v1/project/logo`): slug, name, areas,
 * the language of this Kokpit, its first setup (migration 026: `setup` "waiting" | "running" | "done", `tabs` — null =
 * Kokpit's default — and every tab name), whether it has a logo and who set it (`logo_by` owner | folder | session) and
 * its emoji `icon` (migration 027; null = none).
 */
export const apiProject = (project: Project) => ({
  slug: project.slug, name: project.name, areas: project.areas, heartbeat_at: project.heartbeatAt, lang: getLang(),
  setup: setupOf(project, new Date().toISOString()) ?? "done", setup_done_at: project.setupDoneAt ?? null,
  tabs: project.tabs, tabs_all: TABS, logo: !!project.logoHash, logo_by: project.logoHash ? (project.logoBy ?? "owner") : null,
  icon: project.icon ?? null,
});

export async function projectById(sql: Sql, id: string): Promise<Project> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound(t("Projekt tu není."));
  const [r] = await sql`select ${sql(PROJECT_COLS)} from projects where id = ${id}`;
  if (!r) throw notFound(t("Projekt tu není."));
  return toProject(r);
}

export async function createProject(sql: Sql, p: ProjectInput, ip: string | null): Promise<{ project: Project; token: string }> {
  const tok = newToken();
  try {
    // a project the owner adds waits for its session's first setup (migration 026)
    const [r] = await sql`insert into projects (slug, name, color, color2, description, areas, links, sort, token_hash, token_hint, token_created_at, setup_done_at)
      values (${p.slug}, ${p.name}, ${p.color}, ${p.color2}, ${p.description}, ${sql.json(p.areas as never)}, ${sql.json(p.links as never)},
              (select coalesce(max(sort), 0) + 10 from projects), ${tok.hash}, ${tok.hint}, now(), null)
      returning ${sql(PROJECT_COLS)}`;
    const project = toProject(r);
    await audit(sql, { actor: "martin", action: "project.create", projectId: project.id, detail: { slug: p.slug }, ip });
    await audit(sql, { actor: "martin", action: "token.create", projectId: project.id, detail: { hint: tok.hint }, ip });
    return { project, token: tok.token };
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw conflict("slug_taken", t("Projekt s touhle adresou už existuje."));
    throw e;
  }
}

export async function updateProject(sql: Sql, id: string, p: ProjectInput, ip: string | null): Promise<Project> {
  await projectById(sql, id);
  try {
    const [r] = await sql`update projects set slug = ${p.slug}, name = ${p.name}, color = ${p.color}, color2 = ${p.color2},
        description = ${p.description}, areas = ${sql.json(p.areas as never)}, links = ${sql.json(p.links as never)}
      where id = ${id} returning ${sql(PROJECT_COLS)}`;
    await audit(sql, { actor: "martin", action: "project.update", projectId: id, detail: { slug: p.slug }, ip });
    return toProject(r);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw conflict("slug_taken", t("Projekt s touhle adresou už existuje."));
    throw e;
  }
}

export async function setArchived(sql: Sql, id: string, archived: boolean, ip: string | null) {
  await projectById(sql, id);
  await sql`update projects set archived_at = ${archived ? sql`now()` : null} where id = ${id}`;
  await audit(sql, { actor: "martin", action: archived ? "project.archive" : "project.restore", projectId: id, ip });
}

export async function moveProject(sql: Sql, id: string, dir: -1 | 1, ip: string | null) {
  const rows = await sql`select id from projects where archived_at is null order by sort, name`;
  const ids = rows.map((r) => String(r.id));
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  await sql.begin(async (tx) => {
    for (let k = 0; k < ids.length; k++) await tx`update projects set sort = ${(k + 1) * 10} where id = ${ids[k]}`;
  });
  await audit(sql, { actor: "martin", action: "project.move", projectId: id, ip });
}

export async function regenerateToken(sql: Sql, id: string, ip: string | null): Promise<string> {
  await projectById(sql, id);
  const tok = newToken();
  await sql`update projects set token_hash = ${tok.hash}, token_hint = ${tok.hint}, token_created_at = now() where id = ${id}`;
  await audit(sql, { actor: "martin", action: "token.regenerate", projectId: id, detail: { hint: tok.hint }, ip });
  return tok.token;
}

export async function setPrimaryMetric(sql: Sql, id: string, key: string | null) {
  if (key !== null && !/^[a-z0-9][a-z0-9_.-]{0,59}$/.test(key)) throw bad("invalid_metric", t("Takové číslo neznám."));
  await sql`update projects set primary_metric = ${key} where id = ${id}`;
}

/**
 * The owner's logo (Nastavení; `by: "folder"` = the logo the page found in the folder it just added). `null` removes it.
 * A logo set here by the owner is never replaced by a session (`setSessionLogo`).
 */
/** A logo on a colour nobody chose: the project takes the logo's main colour (src/lib/projcolor.ts). */
export async function colorFromLogo(sql: Sql, id: string, logo: Uint8Array) {
  const c = await logoColor(logo);
  if (c) await sql`update projects set color = ${c} where id = ${id} and upper(color) = any(${[...PROJECT_COLORS]}::text[])`;
}
/** The colour for a project being created: the one of the list the fewest active projects have. */
export async function freeColor(sql: Sql): Promise<string> {
  const rows = await sql`select color from projects where archived_at is null`;
  return nextColor(rows.map((r) => String(r.color)));
}

export async function setLogo(sql: Sql, id: string, file: Uint8Array | null, ip: string | null, by: "owner" | "folder" = "owner") {
  await projectById(sql, id);
  if (!file) {
    await sql`update projects set logo = null, logo_type = null, logo_hash = null, logo_by = null where id = ${id}`;
    await audit(sql, { actor: "martin", action: "project.logo", projectId: id, detail: { removed: true }, ip });
    return null;
  }
  const logo = await processLogo(file);
  await sql`update projects set logo = ${logo.data}, logo_type = ${logo.type}, logo_hash = ${logo.hash}, logo_by = ${by} where id = ${id}`;
  await colorFromLogo(sql, id, logo.data);
  await audit(sql, { actor: "martin", action: "project.logo", projectId: id, detail: { bytes: logo.data.length, type: logo.type, by }, ip });
  return logo.hash;
}

/**
 * The session's logo (`POST /api/v1/project/logo`): the same processing as the owner's upload (`processLogo`: PNG, JPEG
 * or WebP by its bytes, square, ≤ 256 px, re-encoded ≤ 64 kB; never SVG). Only while the project has no logo or its
 * logo came from the folder or a session — the owner's own logo wins (409 `owner_logo`, nothing changes).
 */
export async function setSessionLogo(sql: Sql, project: Project, file: Uint8Array): Promise<string> {
  const ownerLogo = () => conflict("owner_logo", t("Logo nahrál majitel — relace ho nemění. Ikonu (emoji) nastavit jde, ale ukáže se jen bez loga."));
  const [cur] = await sql`select logo_hash, logo_by from projects where id = ${project.id}`;
  if (cur?.logo_hash && cur.logo_by !== "folder" && cur.logo_by !== "session") throw ownerLogo();
  const logo = await processLogo(file);
  const r = await sql`update projects set logo = ${logo.data}, logo_type = ${logo.type}, logo_hash = ${logo.hash}, logo_by = 'session'
    where id = ${project.id} and (logo is null or logo_by in ('folder', 'session')) returning id`;
  if (!r.length) throw ownerLogo(); // the owner uploaded one meanwhile
  await colorFromLogo(sql, project.id, logo.data);
  await audit(sql, { actor: `project:${project.slug}`, action: "project.logo", projectId: project.id, detail: { bytes: logo.data.length, type: logo.type, by: "session" }, ip: null });
  return logo.hash;
}

/** The project's emoji icon (migration 027, `parseIcon`): `null` clears it. Returns the stored value. */
async function writeIcon(sql: Sql, id: string, raw: unknown, actor: Actor, ip: string | null): Promise<string | null> {
  const p = parseIcon(raw);
  if (!p.ok) throw bad("invalid_icon", p.error);
  await sql`update projects set icon = ${p.icon} where id = ${id}`;
  await audit(sql, { actor, action: "project.icon", projectId: id, detail: p.icon ? { icon: p.icon } : { removed: true }, ip });
  return p.icon;
}

/** The owner sets or clears the icon in Nastavení → Upravit projekt. */
export async function setIcon(sql: Sql, id: string, raw: unknown, ip: string | null): Promise<string | null> {
  await projectById(sql, id);
  return writeIcon(sql, id, raw, "martin", ip);
}

/** The session sets or clears its project's icon (`PATCH /api/v1/project {icon}`) — the token's own project only. */
export async function setSessionIcon(sql: Sql, project: Project, raw: unknown): Promise<string | null> {
  return writeIcon(sql, project.id, raw, `project:${project.slug}`, null);
}

/** The tabs a project shows (Martin's choice in Nastavení): known tabs only, in TABS order, Teď always. */
export function cleanTabs(raw: unknown): Tab[] {
  if (!Array.isArray(raw)) throw bad("invalid_tabs", t("Karty pošli jako seznam."));
  const want = new Set(raw.filter((t): t is Tab => typeof t === "string" && isTab(t)));
  want.add("ted");
  return TABS.filter((t) => want.has(t));
}

export async function setProjectTabs(sql: Sql, id: string, raw: unknown, ip: string | null): Promise<Tab[]> {
  await projectById(sql, id);
  const tabs = cleanTabs(raw);
  await sql`update projects set tabs = ${tabs} where id = ${id}`;
  await audit(sql, { actor: "martin", action: "project.tabs", projectId: id, detail: { tabs }, ip });
  return tabs;
}

/**
 * The session's own choice of tabs (`PATCH /api/v1/project`, its first setup or on the owner's word): known tab names
 * only — an unknown one is refused, not dropped, so the session learns it; Teď always. Only the token's own project.
 */
export async function setSessionTabs(sql: Sql, project: Project, raw: unknown): Promise<Tab[]> {
  if (!Array.isArray(raw) || raw.length > TABS.length * 2) throw bad("invalid_tabs", t("Karty pošli jako seznam."));
  const unknown = raw.filter((x) => typeof x !== "string" || !isTab(x));
  if (unknown.length) throw bad("invalid_tabs", t("Takové karty neznám: {tabs}. Karty: {all}.", { tabs: unknown.map(String).join(", "), all: TABS.join(", ") }));
  const tabs = cleanTabs(raw);
  await sql`update projects set tabs = ${tabs} where id = ${project.id}`;
  await audit(sql, { actor: `project:${project.slug}`, action: "project.tabs", projectId: project.id, detail: { tabs }, ip: null });
  return tabs;
}

/** Minutes the first setup may run after the session's first heartbeat (model.ts `SETUP_MAX_MIN`). */
const SETUP_MAX = `${SETUP_MAX_MIN} minutes`;

/**
 * The first setup is over (migration 026): the session said so (`setup_done`), wrote its first content, or the owner
 * tapped "Zobrazit projekt i tak". A project already done keeps its time. Returns whether anything changed.
 */
export async function finishSetup(sql: Sql, projectId: string, actor: Actor, by: "session" | "content" | "martin", ip: string | null = null): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw notFound(t("Projekt tu není."));
  const r = await sql`update projects set setup_done_at = now()
    where id = ${projectId} and (setup_done_at is null or setup_done_at > now()) returning id`;
  if (r.length) await audit(sql, { actor, action: "project.setup_done", projectId, detail: { by }, ip });
  return r.length > 0;
}

/** After a session's write that is content (items, log, numbers): an old client that never says `setup_done` still ends the setup. */
export async function contentWritten(sql: Sql, project: Project): Promise<void> {
  if (project.setupDoneAt === undefined || (project.setupDoneAt !== null && Date.parse(project.setupDoneAt) <= Date.now())) return;
  await finishSetup(sql, project.id, `project:${project.slug}`, "content");
}

/** The session's heartbeat; the first one starts the setup's clock (done by itself `SETUP_MAX_MIN` later at the latest). */
/** The words for a project's agent (src/lib/agent.ts) when only its id is at hand; not found = generic. */
export async function agentWords(sql: Q, projectId: string): Promise<AgentVars> {
  const [r] = /^[0-9a-f-]{36}$/.test(projectId) ? await sql`select agent, heartbeat_at from projects where id = ${projectId}` : [];
  return agentVars(r ? agentOf({ agent: typeof r.agent === "string" ? r.agent : null, heartbeatAt: r.heartbeat_at ? String(r.heartbeat_at) : null }) : { kind: "generic" });
}

/** `agent`: the name the client reported, already cleaned (src/lib/agent.ts); undefined = not reported, kept as it is. */
export async function beat(sql: Sql, projectId: string, agent?: string): Promise<{ heartbeat_at: string; setup_done_at: string | null }> {
  const [r] = await sql`update projects set heartbeat_at = now(),
      setup_done_at = coalesce(setup_done_at, now() + ${SETUP_MAX}::interval),
      agent = coalesce(${agent ?? null}::text, agent)
    where id = ${projectId} returning heartbeat_at, setup_done_at`;
  return { heartbeat_at: r.heartbeat_at as string, setup_done_at: (r.setup_done_at as string | null) ?? null };
}

/** Jira tickets on Teď (a separate panel) on or off. */
export async function setNowTickets(sql: Sql, id: string, on: boolean, ip: string | null): Promise<void> {
  await projectById(sql, id);
  await sql`update projects set now_tickets = ${on} where id = ${id}`;
  await audit(sql, { actor: "martin", action: "project.now_tickets", projectId: id, detail: { on }, ip });
}

/**
 * Martin switches the project's work settings (model, effort; Auto = null). A lasting state: all devices, all further
 * messages, answers and tasks, until he switches back (migration 013). Unknown values are refused, never turned into
 * Auto. The same value again changes nothing (no new time — the watcher would report a change that is none).
 */
export async function setWorkSettings(sql: Sql, id: string, raw: unknown, ip: string | null): Promise<WorkSettings> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound(t("Projekt tu není."));
  const p = parseSettings(raw);
  if (p.error) throw bad("invalid_model", p.error);
  const { model, effort } = p.settings;
  const [r] = await sql`update projects set work_model = ${model}, work_effort = ${effort},
      work_settings_at = case when work_model is not distinct from ${model}::text and work_effort is not distinct from ${effort}::text
                              then work_settings_at else now() end
    where id = ${id} and archived_at is null returning work_settings_at`;
  if (!r) throw notFound(t("Projekt tu není."));
  await audit(sql, { actor: "martin", action: "project.work", projectId: id, detail: { model: model ?? "auto", effort: effort ?? "auto" }, ip });
  return { model, effort, at: r.work_settings_at ? new Date(r.work_settings_at as string).toISOString() : null };
}

/** The work settings of every active project (the page asks every few seconds while visible — another device may switch). */
export async function listWorkSettings(sql: Sql): Promise<Record<string, WorkSettings>> {
  const rows = await sql`select id::text, work_model, work_effort, work_settings_at from projects where archived_at is null`;
  return Object.fromEntries(rows.map((r) => [String(r.id), {
    model: isModel(r.work_model) ? r.work_model : null, effort: isEffort(r.work_effort) ? r.work_effort : null,
    at: r.work_settings_at ? new Date(r.work_settings_at as string).toISOString() : null,
  }]));
}

/** API shape of the settings (`auto` spelled out, so a session never has to guess what null means). */
export const apiWork = (w: WorkSettings) => ({ model: w.model ?? "auto", effort: w.effort ?? "auto", changed_at: w.at });
