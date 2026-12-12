/**
 * Look (styl) of Kokpit, remembered per device in a cookie so the server renders the right one before first paint:
 * "klasicky" (the calm operations board), "klubovna" (dark desk with panels and paper objects), the scenes built on
 * the Klubovna layout (`SCENES`: "stul", a desk at night — src/app/looks/<id>.css with its photographs in
 * src/app/looks/<id>/) and any extra look of src/app/looks/ (colours on
 * the Klasický layout — how to add one: src/app/looks/index.css). "tabulka" is such a look with its own frame: the
 * Klasický board drawn as a spreadsheet window (src/app/looks/tabulka.css, src/components/app/Sheet.tsx). Light / dark mode is a separate choice and applies
 * to Klasický only; every other look has one fixed palette.
 */
import { tk } from "./i18n.ts";

export const LOOK_COOKIE = "kokpit-look";
export const LOOKS = ["klasicky", "klubovna", "stul", "tabulka"] as const;
export type Look = (typeof LOOKS)[number];
export const LOOK_LABEL: Record<Look, string> = {
  klasicky: tk("Klasický"), klubovna: tk("Klubovna"), stul: tk("Noční stůl"), tabulka: tk("Tabulka"),
};

/** Scenes: looks that keep Klubovna's markup (panels on a desk) and re-compose it with their own stylesheet. */
/** Tabulka: the browser tab names a neutral workbook and shows a plain sheet icon instead of Kokpit's (layout.tsx,
 *  App.tsx); the installed app's icon and name (manifest, apple-icon) stay. */
export const SHEET_DOC = tk("Rozpis prací");
export const SHEET_EXT = ".ods";
export const SHEET_ICON = "/tabulka.svg";

export const SCENES: readonly Look[] = ["stul"];
/** The look uses the desk layout (Klubovna or one of its scenes) — the components render panels instead of the plain board. */
export const isDesk = (l: Look): boolean => l === "klubovna" || SCENES.includes(l);
/**
 * What <html> carries: `data-look` is the layout the stylesheets are written against ("klubovna" for every desk look,
 * absent for Klasický), `data-tema` the scene on top of it. A scene's rules are `[data-look="klubovna"][data-tema="…"]`.
 */
export function lookAttrs(l: Look): { look?: string; tema?: string } {
  if (SCENES.includes(l)) return { look: "klubovna", tema: l };
  return l === "klasicky" ? {} : { look: l };
}

/** The look of an account (and a device) that has not chosen one: Klubovna (zakladatel 4. 12. 2026). */
export const DEFAULT_LOOK: Look = "klubovna";

/** Cookie value → look; anything unknown (or missing) is Klasický (the cookie stores only looks other than Klasický). */
export function parseLook(v: string | null | undefined): Look {
  return (LOOKS as readonly string[]).includes(v ?? "") ? (v as Look) : "klasicky";
}

/** Readable text colour on a project colour: dark ink on light colours, white otherwise (WCAG relative luminance). */
export function inkOn(hex: string): "#ffffff" | "#14161c" {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#ffffff";
  const n = parseInt(m[1], 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // contrast with white vs. with near-black: pick the larger
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.06) ? "#ffffff" : "#14161c";
}
