/** The account's appearance (settings.appearance, migration 014) — read for every page, written by Martin's action. */
import type { Sql } from "../db.ts";
import { bad } from "../errors.ts";
import { t } from "../i18n.ts";
import { audit } from "./audit.ts";
import { parseAppearance, validateAppearance, type Appearance } from "../appearance.ts";
import { forgetLocale } from "./locale.ts";

/** The stored appearance, or null when the database cannot be read (the page then keeps the device copy). */
export async function getAppearance(sql: Sql): Promise<Appearance | null> {
  try {
    const [r] = await sql`select appearance from settings where id = 1`;
    return parseAppearance(r?.appearance);
  } catch {
    return null;
  }
}

/** Merges a change into the stored appearance; unknown keys or values are refused (400). */
export async function setAppearance(sql: Sql, raw: unknown, ip: string | null): Promise<Appearance> {
  const v = validateAppearance(raw);
  if (!v.patch) throw bad("invalid_appearance", v.error ?? t("Vzhled není v pořádku."));
  const [r] = await sql`update settings set appearance = coalesce(appearance, '{}'::jsonb) || ${sql.json(v.patch as never)} where id = 1 returning appearance`;
  if (v.patch.lang) forgetLocale();
  await audit(sql, { actor: "martin", action: "appearance", detail: v.patch, ip });
  return parseAppearance(r?.appearance);
}
