/**
 * Pure helpers for the Klubovna desk (Teď as a board of panels): which dated thing goes on the ticket, how high the
 * decision pile is, and how a message becomes a newspaper clipping. Tests in test/unit/look.test.ts.
 */
import { isOpen, urgencyOf, type Item } from "./model.ts";
import { dayDiff } from "./time.ts";

const hm = (it: Item) => (typeof it.body.cas === "string" ? it.body.cas : "99:99");

/**
 * Upcoming dated things from today on, nearest first (day, then time): open events, Martin's open todos and open
 * decisions with a day. Overdue ones are left out — they already head the "Čeká na tebe" list. The first one is the
 * ticket, the next few the fixture lines under it.
 */
export function upcoming(items: Item[], today: string, max = 5): Item[] {
  return items
    .filter((i) => i.due && isOpen(i) && dayDiff(today, i.due) >= 0
      && (i.kind === "event" || (i.kind === "todo" && i.owner === "martin") || (i.kind === "decision" && i.status === "open")))
    .sort((a, b) => (a.due as string).localeCompare(b.due as string)
      || (a.kind === "event" ? 0 : 1) - (b.kind === "event" ? 0 : 1)
      || hm(a).localeCompare(hm(b)) || urgencyOf(a, today).rank - urgencyOf(b, today).rank || a.id.localeCompare(b.id))
    .slice(0, max);
}

/** Open decisions waiting on Martin in the order of the Teď list (most urgent on top of the pile). */
export function pileOf(nowList: Item[]): Item[] {
  return nowList.filter((i) => i.kind === "decision" && i.status === "open");
}

/** Cards drawn under the top one: one per extra decision, at most `max` (height = count, capped). */
export const pileDepth = (n: number, max = 5) => Math.max(0, Math.min(max, n - 1));

/**
 * A message as a clipping: the headline is its first sentence (or first line), cut at a word near `max` characters;
 * the rest is the body (a cut headline ends with "…"; the full text is one tap away in Zprávy). Markdown-ish list marks and emphasis are dropped from the headline.
 */
export function clipping(text: string, max = 90): { head: string; rest: string } {
  const t = text.replace(/\r/g, "").trim();
  if (!t) return { head: "", rest: "" };
  const firstLine = t.split("\n")[0];
  const m = /^(.+?[.!?…])(\s|$)/.exec(firstLine);
  let head = (m ? m[1] : firstLine).replace(/^[-*•\d.)\s]+/, "").replace(/[*_`#]+/g, "").trim();
  const lead = m ? m[1] : firstLine;
  const rest = t.slice(t.indexOf(lead) + lead.length).trim();
  if (head.length > max) {
    const cut = head.lastIndexOf(" ", max - 1);
    head = `${head.slice(0, cut > max * 0.5 ? cut : max - 1).replace(/[,;:–—-]\s*$/, "")}…`;
  }
  return { head, rest: rest.replace(/[*_`#]+/g, "") };
}

/** Klubovna's desk (DeskGrid.tsx): px between panels (also in globals.css `.desk-masonry.packed`). */
export const DESK_GAP = 12;

/**
 * How many columns a desk of this width gets. `wide`: a fourth column on a very wide desk (Přehled, which has panels
 * enough to fill it). `min3`: from which width there are three — a look whose side columns are narrower than
 * Klubovna's (Noční stůl's binder: 1 : ½ : ½) asks for more with `--desk-min3` on the desk, so its panels never land
 * in columns too narrow for them.
 */
export const deskCols = (w: number, wide: boolean, min3 = 1080) => (wide && w >= 1640 ? 4 : w >= min3 ? 3 : w >= 680 ? 2 : 1);

/**
 * A panel a look fixes in place (`--desk-pin: 1 / 3` on its cell: columns from–to, 1-based, the end not included;
 * `-1` = to the last column) with the CSS `order` it is placed in. Pinned panels are placed first, in their order.
 */
export type DeskPin = { from: number; to: number; order: number };
export type DeskPlace = { from: number; to: number }; // columns, 0-based, `to` not included

/** "1 / 3" → columns; null when the cell is not pinned or the pin does not fit these columns. */
export function parsePin(v: string, cols: number, order = 0): DeskPin | null {
  const m = /^\s*(\d+)\s*(?:\/\s*(-?\d+))?\s*$/.exec(v);
  if (!m) return null;
  const from = Number(m[1]) - 1;
  const end = m[2] === undefined ? from + 1 : Number(m[2]) < 0 ? cols + 1 + Number(m[2]) : Number(m[2]) - 1;
  const to = Math.min(cols, end);
  return from >= 0 && from < cols && to > from ? { from, to, order } : null;
}

/** The sequence the panels are placed in: pinned ones first (by `order`, then page order), then the rest. */
function sequence(n: number, pins: (DeskPin | null)[]): number[] {
  const idx = Array.from({ length: n }, (_, i) => i);
  const pinned = idx.filter((i) => pins[i]).sort((a, b) => pins[a]!.order - pins[b]!.order || a - b);
  return [...pinned, ...idx.filter((i) => !pins[i])];
}

/**
 * Greedy packing: a pinned panel to its columns (under whatever already stands in them), every other one to the
 * shortest column — the first panel (what waits on the owner) so lands in column 0.
 */
export function packDesk(heights: number[], cols: number, pins: (DeskPin | null)[] = []): DeskPlace[] {
  const sum = Array(cols).fill(0) as number[];
  const out: DeskPlace[] = heights.map(() => ({ from: 0, to: 1 }));
  let first = true;
  for (const i of sequence(heights.length, pins)) {
    const pin = pins[i];
    let from: number, to: number;
    if (pin) ({ from, to } = pin);
    else { from = first && !pins.some(Boolean) ? 0 : sum.indexOf(Math.min(...sum)); to = from + 1; first = false; }
    out[i] = { from, to };
    if (!heights[i]) continue; // an empty cell (a panel with nothing to show) takes no place
    const top = Math.max(...sum.slice(from, to));
    for (let c = from; c < to; c++) sum[c] = top + heights[i] + DESK_GAP;
  }
  return out;
}

/** Height of the tallest column of an arrangement with pins. */
export function deskHeight(heights: number[], place: DeskPlace[], cols: number, pins: (DeskPin | null)[] = []): number {
  const sum = Array(cols).fill(0) as number[];
  for (const i of sequence(heights.length, pins)) {
    if (!heights[i] || !place[i]) continue;
    const { from, to } = place[i];
    const top = Math.max(...sum.slice(from, Math.min(cols, to)));
    for (let c = from; c < Math.min(cols, to); c++) sum[c] = top + heights[i] + DESK_GAP;
  }
  return Math.max(...sum);
}
