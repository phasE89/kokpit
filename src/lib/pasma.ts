/**
 * The rhythm strip above a detail chart (`detail.pasma`): the last N weeks as squares, the events of each week (days
 * with a `popis` in any series), a week over `max` events and every week of an empty run longer than `min` weeks
 * highlighted. Nothing is counted against a target — the picture shows "too much / too little" at a glance.
 */
import { dow, plusDays } from "./time.ts";

export type Pasma = { min?: number; max?: number; okno_dni: number; label: string };
export type StripSerie = { label: string; body: { den: string; value: number; plan?: boolean; popis?: string }[] };
export type Week = { start: string; end: string; events: { den: string; popis: string; plan: boolean }[]; over: boolean; gap: boolean; future: boolean };

export const monday = (day: string) => plusDays(day, -((dow(day) + 6) % 7));

export function weekStrip(serie: StripSerie[], p: Pasma, today: string): Week[] {
  const events = new Map<string, { den: string; popis: string; plan: boolean }>();
  for (const s of serie) for (const b of s.body) {
    if (b.popis) events.set(`${b.den}|${b.popis}`, { den: b.den, popis: b.popis, plan: !!b.plan });
  }
  const list = [...events.values()].sort((a, b) => a.den.localeCompare(b.den));
  // the strip ends with the later of this week and the last planned event inside the window
  const n = Math.max(1, Math.ceil(p.okno_dni / 7));
  const lastEvent = list.length ? list[list.length - 1].den : today;
  const endWeek = monday(lastEvent > today && lastEvent <= plusDays(today, p.okno_dni) ? lastEvent : today);
  const weeks: Week[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const start = plusDays(endWeek, -7 * i);
    const end = plusDays(start, 6);
    weeks.push({ start, end, events: list.filter((e) => e.den >= start && e.den <= end), over: false, gap: false, future: start > today });
  }
  if (p.max !== undefined) for (const w of weeks) w.over = w.events.length > p.max;
  if (p.min !== undefined) {
    // runs of empty past weeks longer than `min` weeks
    let run: Week[] = [];
    const flush = () => { if (run.length > (p.min as number)) for (const w of run) w.gap = true; run = []; };
    for (const w of weeks) { if (!w.events.length && !w.future) run.push(w); else flush(); }
    flush();
  }
  return weeks;
}
