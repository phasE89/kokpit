/**
 * A project's daily history export (one row per day: running totals per country — `cz`, `sk`, `at_`, `other` and
 * `kcz`, `ksk`, `kat` — plus three project-wide totals) → the body of `PUT /api/v1/metrics`. All of them are running
 * totals (`cumulative`). Used by scripts/history-to-metrics.ts (upload through `kokpit.py metrics`) and, when
 * KOKPIT_HISTORY is set, by the local seed. Pure.
 */
export type HistoryRow = {
  day: string; cz: number; sk: number; at_: number; other: number;
  kcz: number; ksk: number; kat: number; coaches: number; matches: number; tournaments: number;
};

type Metric = { key: string; area?: string; label: string; grp: string; value: number; good: "up" | "down" | "none"; sort: number; cumulative: true };
type Point = { key: string; area?: string; day: string; value: number };

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function historyToMetrics(rows: HistoryRow[]): { metrics: Metric[]; points: Point[] } {
  const sorted = [...rows].filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(String(r.day))).sort((a, b) => a.day.localeCompare(b.day));
  const points: Point[] = [];
  const add = (key: string, area: string | undefined, day: string, value: number) => points.push({ key, ...(area ? { area } : {}), day, value });
  for (const r of sorted) {
    add("teams", "CZ", r.day, n(r.cz));
    add("teams", "SK", r.day, n(r.sk));
    add("teams", "AT", r.day, n(r.at_));
    add("teams", undefined, r.day, n(r.cz) + n(r.sk) + n(r.at_) + n(r.other));
    add("clubs", "CZ", r.day, n(r.kcz));
    add("clubs", "SK", r.day, n(r.ksk));
    add("clubs", "AT", r.day, n(r.kat));
    add("clubs", undefined, r.day, n(r.kcz) + n(r.ksk) + n(r.kat));
    add("coaches", undefined, r.day, n(r.coaches));
    add("matches", undefined, r.day, n(r.matches));
    add("tournaments", undefined, r.day, n(r.tournaments));
  }
  const last = sorted[sorted.length - 1];
  if (!last) return { metrics: [], points };
  const m = (key: string, label: string, grp: string, sort: number, value: number, area?: string): Metric =>
    ({ key, ...(area ? { area } : {}), label, grp, value, good: "up", sort, cumulative: true });
  const metrics: Metric[] = [
    m("teams", "Týmy s trenérem", "Růst", 1, n(last.cz) + n(last.sk) + n(last.at_) + n(last.other)),
    m("teams", "Týmy s trenérem", "Růst", 1, n(last.cz), "CZ"),
    m("teams", "Týmy s trenérem", "Růst", 1, n(last.sk), "SK"),
    m("teams", "Týmy s trenérem", "Růst", 1, n(last.at_), "AT"),
    m("coaches", "Trenéři", "Růst", 2, n(last.coaches)),
    m("clubs", "Kluby s trenérem", "Růst", 3, n(last.kcz) + n(last.ksk) + n(last.kat)),
    m("clubs", "Kluby s trenérem", "Růst", 3, n(last.kcz), "CZ"),
    m("clubs", "Kluby s trenérem", "Růst", 3, n(last.ksk), "SK"),
    m("clubs", "Kluby s trenérem", "Růst", 3, n(last.kat), "AT"),
    m("matches", "Domluvené zápasy", "Provoz", 4, n(last.matches)),
    m("tournaments", "Vypsané turnaje", "Provoz", 5, n(last.tournaments)),
  ];
  return { metrics, points };
}
