/**
 * The computer's left panel folded to a narrow strip (icons of projects, counts): remembered per device in a cookie so
 * the server renders it folded before the first paint (like the look). The phone has no left panel.
 */
export const RAIL_COOKIE = "kokpit-panel";
export const RAIL_FOLDED = "sbaleny";

export const parseRailFolded = (v: string | null | undefined): boolean => v === RAIL_FOLDED;

/** `[` folds/unfolds — but never while typing (a text field, a select, an editable element) or with a modifier key. */
export function isRailKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (e.key !== "[" || e.ctrlKey || e.metaKey || e.altKey) return false;
  const tag = (target?.tagName ?? "").toUpperCase();
  return !(tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable);
}
