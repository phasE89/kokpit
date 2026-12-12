/**
 * The project "Kokpit" (migration 021): Kokpit's own project in every installation — where the owner asks the Claude
 * in Kokpit's folder for changes to Kokpit itself. Made once on first load with the cards that fit (Teď, Zprávy,
 * Úkoly, Návrhy, Stav, Záznam) and one task: connect that Claude. Removing it (archive) keeps it removed.
 */
import type { Sql } from "../db.ts";
import { t } from "../i18n.ts";
import { UNKNOWN, agentVars } from "../agent.ts";
import { audit } from "./audit.ts";
import { freeSlug } from "./connect.ts";
import { hashToken, newToken } from "./projects.ts";

export const SELF_TABS = ["ted", "zpravy", "ukoly", "navrhy", "stav", "zaznam"];
export const SELF_TODO = "kokpit-pripojit";
let known = false;

/** The project and its first task, inside a transaction. */
async function insertSelf(tx: Sql): Promise<void> {
      // no agent is known yet: the texts name Claude, Codex or another (src/lib/agent.ts)
      const a = agentVars(UNKNOWN), long = agentVars(UNKNOWN, "long");
      const slug = await freeSlug(tx, "Kokpit");
      const [p] = await tx`insert into projects (slug, name, color, description, areas, links, sort, tabs, is_self)
        values (${slug}, 'Kokpit', '#4B55C8', ${t("Tenhle Kokpit: vzhled, karty, opravy a aktualizace — udělá je ve složce Kokpitu {agent}.", long)},
                '[]'::jsonb, '[]'::jsonb, (select coalesce(max(sort), 0) + 10 from projects), ${SELF_TABS}, true)
        returning id`;
      const body = {
        co: t("Kokpit má vlastní projekt: sem píšeš, co chceš na Kokpitu změnit — jiný vzhled, jiné karty, opravu, aktualizaci. Udělá to ve složce Kokpitu {agent}.", long),
        proc: t("Bez připojení tu nikdo nečte. Po připojení můžeš psát do Zpráv třeba „udělej mi tmavě zelený vzhled“."),
        kroky: [
          t("Otevři složku, kam sis Kokpit stáhl (git clone), a spusť v ní {program4}.", long),
          t("Řekni mu: „Připoj se ke Kokpitu.“ Nebo v Kokpitu: Přidat projekt → Vybrat složku → složka Kokpitu."),
          t("Otevři odkaz, který vypíše, porovnej kód a potvrď. Tenhle úkol se pak odškrtne sám."),
        ],
      };
      await tx`insert into items (project_id, kind, key, owner, title, body, priority, created_by)
        values (${p.id}, 'todo', ${SELF_TODO}, 'martin', ${t("Připoj {agent4} ve složce Kokpitu", a)}, ${tx.json(body as never)}, 1, 'claude')`;
}

async function create(sql: Sql): Promise<void> {
  try {
    await sql.begin((tx) => insertSelf(tx as unknown as Sql));
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e; // made at the same moment by another request
  }
}

/** Makes the project once per installation (checked once per server instance). */
export async function ensureSelfProject(sql: Sql): Promise<void> {
  if (known) return;
  const [r] = await sql`select 1 from projects where is_self`;
  if (!r) await create(sql);
  known = true;
}

/**
 * Gives Kokpit's project a token: from a connect request (only its hash is known — `hash`, `hint`) or a new one made
 * here (returned). Brings the project back if it was removed and ticks off the "connect" task. Runs inside `tx`.
 */
export async function connectSelf(tx: Sql, ip: string | null, given?: { hash: string; hint: string }): Promise<{ slug: string; token: string | null }> {
  let [p] = await tx`select id, slug from projects where is_self for update`;
  if (!p) {
    await insertSelf(tx);
    [p] = await tx`select id, slug from projects where is_self for update`;
  }
  const tok = given ? null : newToken();
  const hash = given?.hash ?? tok!.hash;
  const hint = given?.hint ?? tok!.hint;
  await tx`update projects set token_hash = ${hash}, token_hint = ${hint}, token_created_at = now(), archived_at = null where id = ${p.id}`;
  await tx`update items set status = 'done', result = ${t("Připojeno.")}, done_at = now(), updated_at = now()
    where project_id = ${p.id} and key = ${SELF_TODO} and status <> 'done'`;
  await audit(tx, { actor: "martin", action: "token.create", projectId: String(p.id), detail: { hint, self: true }, ip });
  return { slug: String(p.slug), token: tok?.token ?? null };
}

export { hashToken };
