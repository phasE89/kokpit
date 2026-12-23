/**
 * A project's colour when nobody chose one (the owner 22. 12. 2026: "proč je default vždycky modrej?" and, of a logo
 * on the default blue, "divný background kolem loga"):
 *  - a new project takes the colour of `PROJECT_COLORS` that the fewest projects have, so neighbours differ;
 *  - a logo set while the colour is still one of these (nobody chose it) gives the project its own main colour.
 * A colour the owner chose in Settings (anything outside the list) is never touched.
 */
export const DEFAULT_COLOR = "#4B55C8";
/** Calm and dark enough for white text on them (contrast ≥ 4.5 : 1). */
export const PROJECT_COLORS = ["#4B55C8", "#1F7A5A", "#B4532A", "#7A3E9D", "#1B6E8C", "#A63A50", "#566B1F", "#8A6212", "#2F5D9E", "#6B4B3A"] as const;

export const isAutoColor = (c: string | null | undefined): boolean => !!c && (PROJECT_COLORS as readonly string[]).includes(c.toUpperCase());

/** The colour for a new project: the least used of the list among `used` (the first one on a tie). */
export function nextColor(used: (string | null | undefined)[]): string {
  const n = new Map<string, number>(PROJECT_COLORS.map((c) => [c, 0]));
  for (const u of used) { const k = (u ?? "").toUpperCase(); if (n.has(k)) n.set(k, n.get(k)! + 1); }
  let best: string = PROJECT_COLORS[0];
  for (const c of PROJECT_COLORS) if (n.get(c)! < n.get(best)!) best = c;
  return best;
}

/** A picture's main colour made fit for a project: its hue kept, never pale, never glaring (white text stays readable). */
export function tameColor(r: number, g: number, b: number): string {
  const [R, G, B] = [r, g, b].map((v) => Math.min(255, Math.max(0, v)) / 255);
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d > 0) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = (h * 60 + 360) % 360;
  const l0 = (max + min) / 2;
  const s0 = d === 0 ? 0 : d / (1 - Math.abs(2 * l0 - 1));
  const s = Math.min(0.62, s0);
  const rgb = (l: number): number[] => {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r1 + m, g1 + m, b1 + m];
  };
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const whiteOn = (v: number[]) => 1.05 / (0.2126 * lin(v[0]) + 0.7152 * lin(v[1]) + 0.0722 * lin(v[2]) + 0.05);
  // yellows and greens are bright at the same lightness: go darker until white text reads (≥ 4.5 : 1, with a margin)
  let l = Math.min(0.4, Math.max(0.24, l0));
  while (l > 0.16 && whiteOn(rgb(l)) < 4.8) l -= 0.02;
  return `#${rgb(l).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}
