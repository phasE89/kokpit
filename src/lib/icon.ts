/**
 * A project's symbol icon (migration 027): exactly one emoji — one grapheme cluster of at most 16 UTF-16 units that is
 * a pictograph (with skin tone, variation selector and ZWJ joins), a flag (two regional indicators or a tag sequence)
 * or a keycap (1\uFE0F\u20E3 #\uFE0F\u20E3). No letters, digits, words, markup or control characters. Used by the API, the owner's server
 * action, the page's field and when a row is read. Rendered only as a text node, never as HTML.
 */
import { t } from "./i18n.ts";

export const ICON_MAX_UNITS = 16;

const PICT = String.raw`\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\uFE0E)?`;
const EMOJI = new RegExp(`^${PICT}(?:\\u200D${PICT})*$`, "u");
const FLAG = /^\p{Regional_Indicator}{2}$/u;
const TAG_FLAG = /^\u{1F3F4}[\u{E0020}-\u{E007E}]{1,6}\u{E007F}$/u;
const KEYCAP = /^[0-9#*]\uFE0F?\u20E3$/u;

/** How many user-visible characters (grapheme clusters) `s` has. */
function graphemes(s: string): number {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) return Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment(s)).length;
  return [...s].length; // no segmenter: count code points (stricter: a ZWJ sequence then fails, never passes wrongly)
}

/** True for exactly one emoji as described above. */
export function isIcon(s: unknown): s is string {
  if (typeof s !== "string" || s.length === 0 || s.length > ICON_MAX_UNITS) return false;
  if (!(EMOJI.test(s) || FLAG.test(s) || TAG_FLAG.test(s) || KEYCAP.test(s))) return false;
  return graphemes(s) === 1;
}

/**
 * Input of the API or the owner's field → the icon to store: one emoji, `null` (clear), or an error text. Taken exactly as
 * sent (no trimming, no normalising): an empty string, a space or a second character is refused.
 */
export function parseIcon(raw: unknown): { ok: true; icon: string | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, icon: null };
  if (typeof raw !== "string") return { ok: false, error: t("Ikona je jeden emoji jako text, nebo null (smazat).") };
  if (isIcon(raw)) return { ok: true, icon: raw };
  return { ok: false, error: t("Ikona je jeden emoji, ne text.") };
}

/** What `ProjectMark` shows: the hourglass of the first setup, Kokpit's wrench, the logo, the emoji or the letter. */
export type MarkKind = "setup" | "self" | "logo" | "icon" | "letter";

export function markOf(
  p: { logoHash: string | null; icon?: string | null; isSelf?: boolean },
  inSetup: boolean,
  real = false,
): MarkKind {
  if (!real && inSetup) return "setup";
  if (p.isSelf && !p.logoHash) return "self";
  if (p.logoHash) return "logo";
  if (isIcon(p.icon)) return "icon";
  return "letter";
}
