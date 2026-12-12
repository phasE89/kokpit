/**
 * Text helpers: cleaning user/API input (control and bidi characters out), Czech plural forms and Czech
 * typography for text written by sessions (non-breaking space after one-letter prepositions).
 */

import { getLang } from "./i18n.ts";

// Control characters except TAB/LF, bidi overrides and isolates, zero-width and BOM, line/paragraph separators.
const INVISIBLE = new RegExp("[\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF\\u2028\\u2029]", "g");

/** One line: no control/bidi/zero-width characters, no line breaks, single spaces, trimmed. */
export function cleanLine(v: unknown): string {
  if (typeof v !== "string") return "";
  return v.replace(INVISIBLE, "").replace(/[\t\r\n]+/g, " ").replace(/ {2,}/g, " ").trim();
}

/** Multi-line text: like cleanLine but line breaks (LF) are kept; CRLF normalised; at most 2 empty lines in a row. */
export function cleanText(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(/\t/g, " ")
    .replace(/[ ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Czech plural: 1 věc, 2–4 věci, 5+ věcí. */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n);
  return a === 1 ? forms[0] : a >= 2 && a <= 4 ? forms[1] : forms[2];
}

/**
 * Non-breaking space after one-letter prepositions and conjunctions (k, s, v, z, o, u, a, i) and between a number
 * and a following short unit word. No lookbehind (older Safari).
 */
export function czTypo(s: string): string {
  if (getLang() !== "cs") return s;
  // twice: "a v úterý" — the second preposition shares its leading space with the first match
  const prep = (x: string) => x.replace(/(^|[\s(„])([KkSsVvZzOoUuAaIi]) +/g, "$1$2\u00a0");
  return prep(prep(s))
    .replace(/(\d) (%|Kč|km|kB|MB|min|h|dní|dny|dnů|týmů|týmy|klubů|USD|EUR)(?=$|[\s.,;:!?)“])/g, "$1\u00a0$2");
}

const NUMS: Record<string, [Intl.NumberFormat, Intl.NumberFormat]> = {
  cs: [new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 1 }), new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 })],
  en: [new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }), new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })],
};

/** A number in the language's form: Czech "1 318", "2,5" (non-breaking thousands separator), English "1,318", "2.5". */
export function num(v: number, digits?: 0 | 1): string {
  return NUMS[getLang()][digits === 0 ? 1 : 0].format(v).replace(/\s/g, " ");
}

/** Signed change: "+12", "−3", "0" (true minus sign). */
export function signed(v: number, digits?: 0 | 1): string {
  if (v === 0) return "0";
  return `${v > 0 ? "+" : "−"}${num(Math.abs(v), digits)}`;
}
