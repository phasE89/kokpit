/**
 * Daily increments of cumulative numbers (Čísla → Za den). Pure; tests in test/unit/daily.test.ts.
 * A day's increment is the value on that day minus the value on the day before, both read from the history with the
 * last known point carried forward: a missing day therefore adds 0 and the next stored day carries the whole jump.
 * A negative difference (a data fix) is drawn as 0; `raw` keeps the real difference for the detail.
 * Days are Prague calendar days (`today` = `pragueDay(now)`), never the server's UTC date.
 */
import type { Series } from "./model.ts";
import { valueOn } from "./metrics.ts";
import { dayDiff, plusDays } from "./time.ts";
import { tk } from "./i18n.ts";

/** One day: `value` = increment drawn (≥ 0), `raw` = real difference, `known` = history covers the day and the one before. */
export type DayInc = { day: string; value: number; raw: number; known: boolean };

const tidy = (v: number) => Math.round(v * 1e6) / 1e6;

/** Increments for every day from `from` to `to` (inclusive, ascending); empty when `from` is after `to`. */
export function dailyIncrements(s: Series | undefined, from: string, to: string): DayInc[] {
  const out: DayInc[] = [];
  const n = dayDiff(from, to);
  for (let k = 0; k <= n; k++) {
    const day = plusDays(from, k);
    const cur = s ? valueOn(s, day) : null;
    const prev = s ? valueOn(s, plusDays(day, -1)) : null;
    if (cur === null || prev === null) { out.push({ day, value: 0, raw: 0, known: false }); continue; }
    const raw = tidy(cur - prev);
    out.push({ day, value: Math.max(0, raw), raw, known: true });
  }
  return out;
}

/** The increment on one day (null = history does not cover it). */
export function incrementOn(incs: DayInc[], day: string): DayInc | null {
  const d = incs.find((x) => x.day === day);
  return d && d.known ? d : null;
}

/**
 * Last 7 whole days (yesterday and the six before) against the 7 before them, as net changes. Today is left out:
 * a day in progress would make every morning look like a drop. Null when the history does not cover all 14 days.
 */
export function weekCompare(s: Series | undefined, today: string): { last: number; prev: number; pct: number | null } | null {
  const incs = dailyIncrements(s, plusDays(today, -14), plusDays(today, -1));
  if (incs.length !== 14 || incs.some((d) => !d.known)) return null;
  const sum = (a: DayInc[]) => tidy(a.reduce((t, d) => t + d.raw, 0));
  const prev = sum(incs.slice(0, 7));
  const last = sum(incs.slice(7));
  return { last, prev, pct: prev > 0 ? Math.round(((last - prev) / prev) * 100) : null };
}

/** Range presets of the daily view (labels marked for the dictionary: show them with `t(r.label)`). */
export const DAILY_RANGES = [
  { id: "14", label: tk("14 dní"), days: 14 },
  { id: "42", label: tk("6 týdnů"), days: 42 },
  { id: "all", label: tk("Vše"), days: null },
] as const;
export type DailyRangeId = (typeof DAILY_RANGES)[number]["id"];

/** First day drawn: the preset's start, for "Vše" the first day with an increment (never shorter than 14 days). */
export function dailyFrom(id: DailyRangeId, today: string, firstDay: string | null): string {
  const r = DAILY_RANGES.find((x) => x.id === id);
  const fortnight = plusDays(today, -13);
  if (r?.days) return plusDays(today, -(r.days - 1));
  if (!firstDay) return fortnight;
  const start = plusDays(firstDay, 1);
  return start < fortnight ? start : fortnight;
}

/** Earliest stored day among the given series (null without history). */
export function firstDayOf(series: (Series | undefined)[]): string | null {
  let first: string | null = null;
  for (const s of series) if (s?.days.length && (!first || s.days[0] < first)) first = s.days[0];
  return first;
}
