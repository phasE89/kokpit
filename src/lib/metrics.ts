/**
 * Numbers and history for the "Čísla" tab, KPI tiles and sparklines. Pure; tests in test/unit/metrics.test.ts.
 * A metric is identified by `key`; `area` "" is the whole project. When the whole-project value or history is
 * missing, it is the sum of the areas (history carried forward per area).
 */
import type { Metric, Series } from "./model.ts";
import { locale, t, tk } from "./i18n.ts";
import { dayDiff, plusDays } from "./time.ts";

export type MetricDef = { key: string; label: string; unit: string; good: Metric["good"]; grp: string; sort: number; cumulative: boolean };

/**
 * One definition per key (label/unit from the whole-project row when present), ordered by sort then label;
 * `cumulative` when any row of the key says so.
 */
export function metricDefs(metrics: Metric[]): MetricDef[] {
  const map = new Map<string, MetricDef & { whole: boolean }>();
  for (const m of metrics) {
    const cur = map.get(m.key);
    const cumulative = (cur?.cumulative ?? false) || m.cumulative === true;
    if (!cur || (!cur.whole && m.area === "")) map.set(m.key, { key: m.key, label: m.label, unit: m.unit, good: m.good, grp: m.grp, sort: m.sort, cumulative, whole: m.area === "" });
    else cur.cumulative = cumulative;
  }
  return [...map.values()].sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label, "cs")).map(({ key, label, unit, good, grp, sort, cumulative }) => ({ key, label, unit, good, grp, sort, cumulative }));
}

/** Current value of a key for an area ("" = whole: stored total, else sum of areas). */
export function currentValue(metrics: Metric[], key: string, area = ""): number | null {
  const m = metrics.find((x) => x.key === key && x.area === area);
  if (m) return m.value;
  if (area !== "") return null;
  const parts = metrics.filter((x) => x.key === key && x.area !== "");
  return parts.length ? parts.reduce((s, x) => s + x.value, 0) : null;
}

/** Areas that have a value for this key (in the project's area order). */
export function areasOf(metrics: Metric[], key: string, order: string[]): string[] {
  const has = new Set(metrics.filter((m) => m.key === key && m.area !== "").map((m) => m.area));
  return order.filter((a) => has.has(a));
}

export function findSeries(series: Series[], key: string, area = ""): Series | undefined {
  return series.find((s) => s.key === key && s.area === area);
}

/** Whole-project history: the stored one, else the sum of the areas' histories (each carried forward). */
export function totalSeries(series: Series[], key: string): Series | undefined {
  const whole = findSeries(series, key, "");
  if (whole) return whole;
  const parts = series.filter((s) => s.key === key && s.area !== "");
  if (!parts.length) return undefined;
  const days = [...new Set(parts.flatMap((p) => p.days))].sort();
  const idx = parts.map(() => 0);
  const last = parts.map(() => NaN);
  const values: number[] = [];
  for (const d of days) {
    let sum = 0;
    parts.forEach((p, k) => {
      while (idx[k] < p.days.length && p.days[idx[k]] <= d) { last[k] = p.values[idx[k]]; idx[k]++; }
      if (Number.isFinite(last[k])) sum += last[k];
    });
    values.push(sum);
  }
  return { key, area: "", days, values };
}

/** Value on a day: the last point on or before it; null when the history starts later. */
export function valueOn(s: Series | undefined, day: string): number | null {
  if (!s || !s.days.length || s.days[0] > day) return null;
  let lo = 0, hi = s.days.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s.days[mid] <= day) lo = mid; else hi = mid - 1;
  }
  return s.values[lo];
}

/** Change over the last `days` days: current − value then; null without history that far back. */
export function changeOver(s: Series | undefined, current: number | null, today: string, days: number): number | null {
  if (current === null) return null;
  const then = valueOn(s, plusDays(today, -days));
  return then === null ? null : current - then;
}

/** Points from `from` on (inclusive); the last point before `from` is kept as the start so a line starts at the edge. */
export function sliceFrom(s: Series, from: string | null): Series {
  if (!from) return s;
  const i = s.days.findIndex((d) => d >= from);
  if (i < 0) return { ...s, days: s.days.slice(-1), values: s.values.slice(-1) };
  const start = i > 0 && s.days[i] > from ? i - 1 : i;
  return { ...s, days: s.days.slice(start), values: s.values.slice(start) };
}

/** Appends today's current value when the history ends earlier (the line reaches "now"). */
export function withCurrent(s: Series | undefined, current: number | null, today: string): Series | undefined {
  if (current === null) return s;
  if (!s) return { key: "", area: "", days: [today], values: [current] };
  const lastDay = s.days[s.days.length - 1];
  if (lastDay === today) return { ...s, values: [...s.values.slice(0, -1), current] };
  if (lastDay > today) return s;
  return { ...s, days: [...s.days, today], values: [...s.values, current] };
}

/** Last n days of a series for a sparkline (daily, carried forward), oldest first. */
export function sparkValues(s: Series | undefined, today: string, n = 30): number[] {
  if (!s || !s.days.length) return [];
  const out: number[] = [];
  for (let k = n - 1; k >= 0; k--) {
    const v = valueOn(s, plusDays(today, -k));
    if (v !== null) out.push(v);
  }
  return out;
}

/** Axis: round ticks covering [min, max], about `count` of them; min stays 0 when data are non-negative. */
export function niceScale(minV: number, maxV: number, count = 4): { min: number; max: number; ticks: number[] } {
  let min = Math.min(0, minV);
  let max = maxV;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] };
  if (max === min) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  min = Math.floor(min / step) * step;
  max = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { min, max, ticks };
}

/** Compact axis number: 950, 1 200, 12 tis., 1,2 mil. */
export function compactNum(v: number): string {
  const a = Math.abs(v);
  const f = (x: number, d = 1) => x.toLocaleString(locale(), { maximumFractionDigits: d }).replace(/\s/g, " ");
  if (a >= 1_000_000) return t("{n} mil.", { n: f(v / 1_000_000) });
  if (a >= 10_000) return t("{n} tis.", { n: f(v / 1000, 0) });
  return f(v, a < 10 ? 1 : 0);
}

/** Primary metric of a project: the configured one when it exists, else the first definition. */
export function primaryKey(primary: string | null, defs: MetricDef[]): string | null {
  if (primary && defs.some((d) => d.key === primary)) return primary;
  return defs[0]?.key ?? null;
}

/** Newest update of any metric (for "stav k …"). */
export function lastUpdated(metrics: Metric[]): string | null {
  return metrics.reduce<string | null>((m, x) => (!m || x.updatedAt > m ? x.updatedAt : m), null);
}

/** Tone of a change for the colour: good / bad / neutral by the metric's direction. */
export function changeTone(delta: number | null, good: Metric["good"]): "good" | "bad" | "neutral" {
  if (delta === null || delta === 0 || good === "none") return "neutral";
  return (delta > 0) === (good === "up") ? "good" : "bad";
}

/** Range presets of the chart (labels marked for the dictionary: show them with `t(r.label)`). */
export const RANGES = [
  { id: "30", label: tk("30 dní"), days: 30 },
  { id: "90", label: tk("90 dní"), days: 90 },
  { id: "all", label: tk("Vše"), days: null },
] as const;
export type RangeId = (typeof RANGES)[number]["id"];
export const rangeFrom = (id: RangeId, today: string): string | null => {
  const r = RANGES.find((x) => x.id === id);
  return r && r.days ? plusDays(today, -r.days) : null;
};

/** Span of a series in days. */
export const spanDays = (s: Series) => (s.days.length > 1 ? dayDiff(s.days[0], s.days[s.days.length - 1]) : 0);
