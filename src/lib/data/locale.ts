/**
 * The language and time zone of this installation for one request: the owner's language (settings.appearance.lang,
 * else KOKPIT_LANG, else English) and KOKPIT_TZ. Read at most once in 15 s per server instance; a change made here
 * (setAppearance) is seen at once. Sets the values of lib/i18n.ts and lib/time.ts and returns them for the page.
 */
import type { Sql } from "../db.ts";
import { setLang, type Lang } from "../i18n.ts";
import { getTz, setTz } from "../time.ts";
import { langOf } from "../appearance.ts";
import { getAppearance } from "./appearance.ts";

let known: { lang: Lang; at: number } | null = null;
export function forgetLocale() { known = null; }

export async function requestLocale(sql: Sql | null): Promise<{ lang: Lang; tz: string }> {
  setTz(process.env.KOKPIT_TZ?.trim());
  if (!known || Date.now() - known.at > 15_000) {
    const ap = sql ? await getAppearance(sql) : null;
    // the database cannot be read: keep what we knew, else the environment
    if (ap || !known) known = { lang: langOf(ap, process.env.KOKPIT_LANG?.trim()), at: ap ? Date.now() : 0 };
  }
  setLang(known.lang);
  return { lang: known.lang, tz: getTz() };
}
