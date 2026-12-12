/**
 * Appearance kept with the account (settings.appearance, migration 014): the look (Klasický / Klubovna), light / dark /
 * system (Klasický only) and the app icon. A missing key = not chosen yet: the device copy decides (cookie kokpit-look,
 * localStorage kokpit-theme — quick copies against a flash) and the page uploads it once. Pure helpers, no I/O.
 */
import { LOOKS, type Look } from "./look.ts";
import { isLang, t, tk, type Lang } from "./i18n.ts";
import { MENU_NAME_TAB, MENU_ROW_TAB, isTab, type Tab } from "./model.ts";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** App icon variants (public/ikony/<id>-180|192|512.png): the gauge on four backgrounds; navy is the default. */
export const ICONS = ["navy", "kobalt", "stribrna", "drevo"] as const;
export type IconId = (typeof ICONS)[number];
export const DEFAULT_ICON: IconId = "navy";
export const ICON_LABEL: Record<IconId, string> = { navy: tk("Noční"), kobalt: tk("Kobalt"), stribrna: tk("Stříbrná"), drevo: tk("Dřevo") };
/** The manifest's background colour per icon (the splash screen on Android). */
export const ICON_BG: Record<IconId, string> = { navy: "#132040", kobalt: "#212c70", stribrna: "#d2d7e0", drevo: "#362216" };
/** One sentence under "i" next to the icon choice. */
export const ICON_NOTE = tk("Na iPhonu se nová ikona ukáže, až Kokpit z plochy smažeš a znovu přidáš (pak se znovu přihlásíš); Android ji vymění sám, obvykle do dne.");

/**
 * `lang`: the language of the whole Kokpit (pages, notifications, answers of the API); missing = KOKPIT_LANG, else English.
 * `menuName` / `menuRow`: the tab a click on a project's name / elsewhere in its row of the left menu opens
 * (missing = `MENU_NAME_TAB` Teď / `MENU_ROW_TAB` Zprávy).
 */
export type Appearance = { look?: Look; theme?: Theme; icon?: IconId; lang?: Lang; menuName?: Tab; menuRow?: Tab };
const KEYS = ["look", "theme", "icon", "lang", "menuName", "menuRow"];

const isLook = (v: unknown): v is Look => typeof v === "string" && (LOOKS as readonly string[]).includes(v);
const isTheme = (v: unknown): v is Theme => typeof v === "string" && (THEMES as readonly string[]).includes(v);
export const isIcon = (v: unknown): v is IconId => typeof v === "string" && (ICONS as readonly string[]).includes(v);

/** A stored value (lenient: anything unknown is dropped, never thrown). */
export function parseAppearance(v: unknown): Appearance {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  return {
    ...(isLook(o.look) ? { look: o.look } : {}), ...(isTheme(o.theme) ? { theme: o.theme } : {}), ...(isIcon(o.icon) ? { icon: o.icon } : {}), ...(isLang(o.lang) ? { lang: o.lang } : {}),
    ...(isTabValue(o.menuName) ? { menuName: o.menuName } : {}), ...(isTabValue(o.menuRow) ? { menuRow: o.menuRow } : {}),
  };
}
const isTabValue = (v: unknown): v is Tab => typeof v === "string" && isTab(v);

/** The tabs the left menu opens (`menuTab` then falls back for a project without them). */
export const menuOf = (a: Appearance | null | undefined): { name: Tab; row: Tab } => ({ name: a?.menuName ?? MENU_NAME_TAB, row: a?.menuRow ?? MENU_ROW_TAB });

/** A change from the page (strict: unknown keys or values are refused). */
export function validateAppearance(raw: unknown): { patch: Appearance | null; error: string | null } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { patch: null, error: t("Vzhled: chybí údaje.") };
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !KEYS.includes(k));
  if (extra.length) return { patch: null, error: t("Vzhled: neznámé nastavení.") };
  if (o.look !== undefined && !isLook(o.look)) return { patch: null, error: t("Vzhled: takový styl není.") };
  if (o.theme !== undefined && !isTheme(o.theme)) return { patch: null, error: t("Vzhled: takový režim není.") };
  if (o.icon !== undefined && !isIcon(o.icon)) return { patch: null, error: t("Vzhled: taková ikona není.") };
  if (o.lang !== undefined && !isLang(o.lang)) return { patch: null, error: t("Vzhled: takový jazyk není.") };
  if ((o.menuName !== undefined && !isTabValue(o.menuName)) || (o.menuRow !== undefined && !isTabValue(o.menuRow)))
    return { patch: null, error: t("Menu: taková karta není.") };
  return { patch: parseAppearance(o), error: null };
}

export const iconOf = (a: Appearance | null | undefined): IconId => a?.icon ?? DEFAULT_ICON;
export const iconUrl = (icon: IconId, px: 180 | 192 | 512) => `/ikony/${icon}-${px}.png`;

/** The language of an installation: the owner's choice, else KOKPIT_LANG, else English. */
export const langOf = (a: Appearance | null | undefined, env?: string | null): Lang => a?.lang ?? (isLang(env) ? env : "en");
