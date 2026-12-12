/**
 * Two languages, one code: Czech is written in the code, English comes from the dictionary (i18n/en.ts) under the
 * Czech text as the key. `t("Odebrat {name} z Kokpitu?", { name })`; counts `tn(3, "úkol|úkoly|úkolů")` (Czech
 * 1 / 2–4 / 5+, English "task|tasks"). A missing English text falls back to Czech (test/unit/i18n.test.ts lists them).
 *
 * One Kokpit has one owner and one language (settings.appearance.lang), so the language is a value of the module:
 * the server sets it at the start of each request, the page before its first render. Default Czech (unit tests).
 */
import { EN } from "./i18n/en.ts";

export const LANGS = ["cs", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_LABEL: Record<Lang, string> = { cs: "Čeština", en: "English" };
export const isLang = (v: unknown): v is Lang => typeof v === "string" && (LANGS as readonly string[]).includes(v);

let lang: Lang = "cs";
export const getLang = (): Lang => lang;
export function setLang(l: Lang) { lang = l; }

type Vars = Record<string, string | number>;
const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

/** A Czech text that needs two English ones is told apart by a prefix: `t("karta::Stav")` → "Stav" / "Status". */
const bare = (cs: string) => cs.replace(/^[a-z0-9-]+::/, "");

/** The text in the current language; `{name}` places are filled from `vars`. */
export function t(cs: string, vars?: Vars): string {
  return fill(lang === "en" ? EN[cs] ?? bare(cs) : bare(cs), vars);
}

/**
 * Marks a Czech text kept in a constant (a table of labels made when the module loads, before the language is known):
 * `{ ted: tk("Teď") }`, shown with `t(TAB_LABEL[tab])`. Returns the text as it is; the dictionary check finds it.
 */
export const tk = (cs: string): string => cs;

/** A counted word: Czech forms "one|few|many", English "one|other"; `{n}` and `vars` are filled. */
export function tn(n: number, csForms: string, vars?: Vars): string {
  const a = Math.abs(n);
  let s: string;
  if (lang === "en" && EN[csForms] !== undefined) {
    const f = EN[csForms].split("|");
    s = a === 1 ? f[0] : f[1] ?? f[0];
  } else {
    const f = bare(csForms).split("|");
    s = a === 1 ? f[0] : a >= 2 && a <= 4 ? f[1] ?? f[0] : f[2] ?? f[1] ?? f[0];
  }
  return fill(s, { n, ...vars });
}

/** Locale of numbers and clock time. */
export const locale = (): string => (lang === "en" ? "en-GB" : "cs-CZ");
