"use client";
/**
 * Klubovna's desk laid out by the real heights of its panels (zakladatel 4. 12. 2026: "vlevo místo a uprostřed toho je
 * moc — nějak dynamicky"). The panels stay in their reading order in the page (keyboard, screen reader); only their
 * place on the screen is chosen: the first panel (what waits on Martin) top left, every next one into the currently
 * shortest column. The first column is wider (1.45 : 1 : 1 — what waits has the long titles; Neon). A CSS grid with tiny rows: each panel spans as many rows as it is tall, `dense` packs it up.
 * Phone (one column): the page order, nothing measured. The arrangement changes only when the number of columns
 * changes or a new one is clearly better (≥ 60 px lower) — no jumping while reading when a row is added.
 * `lead`: a panel over the desk (Přehled's "Od tvé poslední návštěvy"), by default across all columns; a look may pin
 * it — or any other panel — to columns of its choice with `--desk-pin` on the cell (desk.ts `parsePin`), so that
 * another panel stands beside it (Noční stůl: the calendar top right; zakladatel 12. 12. 2026).
 */
import { Children, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DESK_GAP as GAP, deskCols, deskHeight, packDesk, parsePin, type DeskPlace } from "@/lib/desk";

const ROW = 4;      // px per grid row

const TEMPLATE: Record<number, string> = {
  2: "minmax(0, 1.25fr) minmax(0, 1fr)",
  3: "minmax(0, 1.45fr) minmax(0, 1fr) minmax(0, 1fr)",
  4: "minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)",
};

export function DeskGrid({ children, wide = false, lead }: { children: ReactNode; wide?: boolean; lead?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const items = [...(lead ? [lead] : []), ...Children.toArray(children).filter(Boolean)];
  const nLead = lead ? 1 : 0;
  const [lay, setLay] = useState<{ cols: number; place: DeskPlace[]; spans: number[] } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // a look may ask for three columns only from a wider desk (--desk-min3, px)
      const cols = deskCols(el.clientWidth, wide, parseFloat(getComputedStyle(el).getPropertyValue("--desk-min3")) || undefined);
      const cells = Array.from(el.children) as HTMLElement[];
      const heights = cells.map((c) => (c.firstElementChild as HTMLElement | null)?.getBoundingClientRect().height ?? 0);
      const pins = cells.map((c) => {
        const cs = getComputedStyle(c);
        return parsePin(cs.getPropertyValue("--desk-pin"), cols, Number(cs.order) || 0);
      });
      setLay((prev) => {
        const spans = heights.map((h) => Math.max(1, Math.ceil((h + GAP) / ROW)));
        if (cols === 1) return prev && prev.cols === 1 && same(prev.spans, spans) ? prev : { cols, place: heights.map(() => ({ from: 0, to: 1 })), spans };
        const fresh = packDesk(heights, cols, pins);
        // keep the arrangement unless the columns or the pins changed or the new one is clearly better
        const keep = prev && prev.cols === cols && prev.place.length === heights.length &&
          pins.every((pin, i) => !pin || (prev.place[i].from === pin.from && prev.place[i].to === pin.to)) &&
          deskHeight(heights, prev.place, cols, pins) - deskHeight(heights, fresh, cols, pins) < 60;
        const place = keep ? prev!.place : fresh;
        return prev && prev.cols === cols && samePlace(prev.place, place) && same(prev.spans, spans) ? prev : { cols, place, spans };
      });
    };
    const ask = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(ask);
    ro.observe(el);
    // the cells too: a panel that draws itself only later (data of a poll) appears in a cell that was empty
    for (const c of Array.from(el.children)) { ro.observe(c); if (c.firstElementChild) ro.observe(c.firstElementChild); }
    measure();
    return () => { ro.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [items.length, wide]);

  const multi = lay && lay.cols > 1;
  return (
    // `wide` (Přehled, many panels): held invisible on a computer until laid out — the server's first paint cannot know the
    // heights, and its arrangement would jump under the pointer a moment later
    // `data-cols`: how many columns the panels were laid into — a look that draws its own columns keys its template on it
    <div ref={ref} className={`desk desk-masonry${multi ? " packed" : ""}${wide ? " desk-hold" : ""}`} data-laid={lay ? "" : undefined}
         data-cols={multi ? lay!.cols : undefined} style={multi ? { gridTemplateColumns: TEMPLATE[lay!.cols] } : undefined}>
      {items.map((child, i) => (
        <div key={i} className={i < nLead ? "desk-cell desk-lead" : "desk-cell"}
             style={multi ? { gridColumn: col(lay!.place[i]), gridRowEnd: `span ${lay!.spans[i] ?? 1}` } : undefined}>
          {child}
        </div>
      ))}
    </div>
  );
}

const col = (p?: DeskPlace) => (!p ? "1" : p.to - p.from > 1 ? `${p.from + 1} / ${p.to + 1}` : `${p.from + 1}`);
const samePlace = (a: DeskPlace[], b: DeskPlace[]) => a.length === b.length && a.every((v, i) => v.from === b[i].from && v.to === b[i].to);
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
