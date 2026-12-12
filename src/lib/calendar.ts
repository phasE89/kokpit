/**
 * Termíny as a calendar (zakladatel 4. 12. 2026): the month grid, what each day holds and when to fold the done ones.
 * Pure — unit-tested in test/unit/calendar.test.ts.
 */
import { getLang, locale } from "./i18n.ts";
import { dayDiff, plusDays, dow } from "./time.ts";

const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A short day without the weekday for axes and week labels: "14. 12." / "14 Dec"; `sp` is the space between. */
export function dayMonthShort(day: string, sp = " "): string {
  const [, m, d] = day.split("-").map(Number);
  return getLang() === "en" ? `${d}${sp}${MONTH_EN[m - 1]}` : `${d}.${sp}${m}.`;
}

/** Monday of the week of `day`. */
export const weekStart = (day: string) => plusDays(day, -((dow(day) + 6) % 7));

/** The month's grid: whole weeks from the Monday on or before the 1st to the Sunday on or after the last day. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const start = weekStart(first);
  const end = plusDays(weekStart(last), 6);
  return Array.from({ length: dayDiff(start, end) + 1 }, (_, i) => plusDays(start, i));
}

export const monthOf = (day: string) => day.slice(0, 7);
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * The done ones stay open while there are few of them (zakladatel: "odškrtnuté sbalené jen když je neodškrtnutých
 * víc"): fold when the open ones outnumber them, or when there are more than five.
 */
export const foldDone = (open: number, done: number) => done > 5 || open > done;

/**
 * Mass mails per day for the calendar, one line per batch: "132 připomínek oddílům (CZ)" · name. From the tiles of the
 * group "Maily": their `detail.rozesilky` (per day and batch, as a project's mailing script sends them) when any tile
 * has them; otherwise from `detail.serie` (each series its own line: "Připomínky oddílům (CZ)", the count before it).
 */
export type MailDay = { text: string; value: number; plan: boolean; nazev: string | null };
type Tile = { title: string; serie: unknown; rozesilky?: unknown };
export function mailDays(tiles: Tile[]): Record<string, MailDay[]> {
  const out: Record<string, MailDay[]> = {};
  const put = (day: string, m: MailDay) => { if (m.value > 0) (out[day] ??= []).push(m); };
  const precise = tiles.filter((t) => Array.isArray(t.rozesilky) && t.rozesilky.length);
  if (precise.length) {
    for (const t of precise) for (const b of t.rozesilky as unknown[]) {
      if (!b || typeof b !== "object") continue;
      const o = b as { den?: unknown; pocet?: unknown; text?: unknown; nazev?: unknown; plan?: unknown };
      if (typeof o.den !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.den) || typeof o.pocet !== "number" || typeof o.text !== "string") continue;
      put(o.den, { text: o.text, value: o.pocet, plan: o.plan === true, nazev: typeof o.nazev === "string" ? o.nazev : null });
    }
  } else {
    for (const t of tiles) {
      if (!Array.isArray(t.serie)) continue;
      const many = t.serie.length > 1;
      for (const s of t.serie) {
        if (!s || typeof s !== "object") continue;
        const { label, body } = s as { label?: unknown; body?: unknown };
        if (!Array.isArray(body)) continue;
        for (const b of body) {
          if (!b || typeof b !== "object") continue;
          const o = b as { den?: unknown; value?: unknown; plan?: unknown; popis?: unknown };
          if (typeof o.den !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.den) || typeof o.value !== "number") continue;
          put(o.den, { text: `${o.value.toLocaleString(locale())} × ${t.title}${many && typeof label === "string" ? ` (${label})` : ""}`, value: o.value, plan: o.plan === true,
            nazev: typeof o.popis === "string" ? o.popis : null });
        }
      }
    }
  }
  for (const d of Object.keys(out)) out[d].sort((a, b) => Number(a.plan) - Number(b.plan) || b.value - a.value);
  return out;
}
