"use client";
/**
 * Charts drawn as SVG, following the dataviz method: 2px lines, hairline solid grid, recessive axes, a legend for two
 * or more series plus direct end labels where they do not collide, a crosshair with one tooltip listing every
 * series, keyboard stepping, and the values reachable without hovering (end labels, KPI tiles, the area table).
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { compactNum, niceScale } from "@/lib/metrics";
import type { DayInc } from "@/lib/daily";
import { num, signed } from "@/lib/text";
import { dayDiff, dayShort, dow } from "@/lib/time";
import { dayMonthShort } from "@/lib/calendar";
import { t } from "@/lib/i18n";

/** Sparkline: de-emphasised line, current value as an accent dot. Decorative (the number sits next to it). */
export function Sparkline({ values, width = 96, height = 28 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - pad * 2);
  const y = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const lx = x(values.length - 1), ly = y(values[values.length - 1]);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ overflow: "visible", flex: "none" }}>
      <path d={d} fill="none" stroke="var(--spark)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={3} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={1.5} />
    </svg>
  );
}

export type ChartSeries = { id: string; label: string; short?: string; color: string; days: string[]; values: number[] };

function useWidth<T extends HTMLElement>(initial: number) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => setW(Math.max(240, Math.round(e[0].contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Value of a series on a day (last point on or before it). */
function at(s: ChartSeries, day: string): number | null {
  let v: number | null = null;
  for (let i = 0; i < s.days.length && s.days[i] <= day; i++) v = s.values[i];
  return v;
}

const short = (day: string) => dayMonthShort(day, " ");

export function LineChart({ series, unit, today, height = 260, label }: {
  series: ChartSeries[]; unit?: string; today: string; height?: number; label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(720);
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const days = useMemo(() => [...new Set(series.flatMap((s) => s.days))].sort(), [series]);
  const narrow = width < 480;
  const endLabels = series.length <= 4;
  const endText = (s: ChartSeries) => `${series.length > 1 ? `${narrow ? s.short ?? s.label : s.label} ` : ""}${compactNum(s.values[s.values.length - 1] ?? 0)}`;
  const longest = Math.max(0, ...series.map((s) => endText(s).length));
  const m = { top: 12, right: endLabels ? Math.min(narrow ? 90 : 150, 18 + longest * 7) : 12, bottom: 26, left: narrow ? 38 : 46 };
  if (!days.length) return <div className="empty">{t("Zatím žádná historie.")}</div>;
  const first = days[0], last = days[days.length - 1];
  const span = Math.max(1, dayDiff(first, last));
  const all = series.flatMap((s) => s.values);
  const sc = niceScale(Math.min(...all), Math.max(...all), narrow ? 3 : 4);
  const iw = width - m.left - m.right, ih = height - m.top - m.bottom;
  const x = (day: string) => m.left + (dayDiff(first, day) / span) * iw;
  const y = (v: number) => m.top + ih - ((v - sc.min) / (sc.max - sc.min || 1)) * ih;

  // x ticks: about one per 110 px, on round days
  const nTicks = Math.max(2, Math.min(7, Math.floor(iw / 110)));
  const xticks = Array.from({ length: nTicks }, (_, k) => days[Math.round((k / (nTicks - 1)) * (days.length - 1))]).filter((d, i, a) => a.indexOf(d) === i);

  // end labels: greedy from the top, skip a label that would collide (legend carries identity anyway)
  const ends = series.map((s) => ({ s, v: s.values[s.values.length - 1], yy: y(s.values[s.values.length - 1]) })).sort((a, b) => a.yy - b.yy);
  const placed: number[] = [];
  const shownEnds = endLabels ? ends.filter((e) => { if (placed.some((p) => Math.abs(p - e.yy) < 15)) return false; placed.push(e.yy); return true; }) : [];

  const hDay = hover !== null ? days[hover] : null;
  const pick = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * width;
    const at = Math.round(((px - m.left) / iw) * span);
    let best = 0, bd = Infinity;
    days.forEach((d, i) => { const dd = Math.abs(dayDiff(first, d) - at); if (dd < bd) { bd = dd; best = i; } });
    setHover(best);
  };
  const fmt = (v: number) => `${num(v)}${unit ? ` ${unit}` : ""}`;
  const tipLeft = hDay ? Math.min(Math.max(x(hDay) + 12, 0), width - 170) : 0;
  const flip = hDay ? x(hDay) > width - 190 : false;

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-t`}
           tabIndex={0}
           onPointerMove={(e) => pick(e.clientX, e.currentTarget)} onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
           onPointerLeave={() => setHover(null)}
           onKeyDown={(e) => {
             if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
               e.preventDefault();
               setHover((h) => Math.max(0, Math.min(days.length - 1, (h ?? days.length - 1) + (e.key === "ArrowRight" ? 1 : -1))));
             } else if (e.key === "Escape") setHover(null);
           }}
           onBlur={() => setHover(null)}>
        <title id={`${id}-t`}>{`${label}: ${series.map((s) => `${s.label} ${fmt(s.values[s.values.length - 1])}`).join(", ")} ${t("(k {day})", { day: dayShort(last, today) })}`}</title>
        {sc.ticks.map((tick) => (
          <g key={tick}>
            <line x1={m.left} x2={width - m.right + (endLabels ? 4 : 0)} y1={y(tick)} y2={y(tick)} stroke={tick === sc.min ? "var(--axis)" : "var(--grid)"} strokeWidth={1} shapeRendering="crispEdges" />
            <text x={m.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{compactNum(tick)}</text>
          </g>
        ))}
        {xticks.map((d, i) => (
          <text key={d} x={x(d)} y={height - 6} textAnchor={i === 0 ? "start" : i === xticks.length - 1 ? "end" : "middle"}>{short(d)}</text>
        ))}
        {series.map((s) => {
          const path = s.days.map((d, i) => `${i ? "L" : "M"}${x(d).toFixed(1)} ${y(s.values[i]).toFixed(1)}`).join(" ");
          return (
            <g key={s.id}>
              {series.length === 1 && (
                <path d={`${path} L${x(s.days[s.days.length - 1]).toFixed(1)} ${y(sc.min)} L${x(s.days[0]).toFixed(1)} ${y(sc.min)} Z`} fill={s.color} opacity={0.08} />
              )}
              <path d={path} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              <circle cx={x(s.days[s.days.length - 1])} cy={y(s.values[s.values.length - 1])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            </g>
          );
        })}
        {shownEnds.map((e) => (
          <text key={e.s.id} className="end-label" x={width - m.right + 10} y={e.yy} dy="0.32em">
            {endText(e.s)}
          </text>
        ))}
        {hDay && (
          <g pointerEvents="none">
            <line x1={x(hDay)} x2={x(hDay)} y1={m.top} y2={m.top + ih} stroke="var(--ink-2)" strokeWidth={1} opacity={0.5} />
            {series.map((s) => { const v = at(s, hDay); return v === null ? null : <circle key={s.id} cx={x(hDay)} cy={y(v)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />; })}
          </g>
        )}
        <rect x={m.left} y={m.top} width={iw} height={ih} fill="transparent" />
      </svg>
      {hDay && (
        <div className="tip" style={{ left: flip ? x(hDay) - 172 : tipLeft, top: 4 }} aria-hidden="true">
          <div className="t">{dayShort(hDay, today)}</div>
          {[...series].sort((a, b) => (at(b, hDay) ?? 0) - (at(a, hDay) ?? 0)).map((s) => {
            const v = at(s, hDay);
            return (
              <div key={s.id} className="r">
                <span className="k"><span className="key" style={{ background: s.color }} />{s.label}</span>
                <span className="v">{v === null ? "—" : fmt(v)}</span>
              </div>
            );
          })}
        </div>
      )}
      <p className="sr-only" aria-live="polite">{hDay ? `${dayShort(hDay, today)}: ${series.map((s) => `${s.label} ${at(s, hDay) ?? "—"}`).join(", ")}` : ""}</p>
    </div>
  );
}

/** Legend under a chart with two or more series. */
export function Legend({ series }: { series: { id: string; label: string; color: string }[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="legend" aria-label={t("Legenda")}>
      {series.map((s) => <li key={s.id}><span className="key" style={{ background: s.color }} />{s.label}</li>)}
    </ul>
  );
}

/** Daily values as thin columns with a 7-day average line on top; pointer/keys show the day. */
export function BarsWithAverage({ days, values, avg, today, label, height = 180 }: {
  days: string[]; values: number[]; avg: (number | null)[]; today: string; label: string; height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(720);
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const narrow = width < 480;
  const m = { top: 10, right: 8, bottom: 24, left: narrow ? 34 : 42 };
  const sc = niceScale(Math.min(0, ...values), Math.max(1, ...values), 3);
  const iw = width - m.left - m.right, ih = height - m.top - m.bottom;
  const band = iw / days.length;
  const bw = Math.max(1.5, Math.min(14, band * 0.62));
  const x = (i: number) => m.left + i * band + band / 2;
  const y = (v: number) => m.top + ih - ((v - sc.min) / (sc.max - sc.min || 1)) * ih;
  const nTicks = Math.max(2, Math.min(6, Math.floor(iw / 110)));
  const xt = Array.from({ length: nTicks }, (_, k) => Math.round((k / (nTicks - 1)) * (days.length - 1))).filter((v, i, a) => a.indexOf(v) === i);
  const line = avg.map((v, i) => (v === null ? null : `${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).filter(Boolean);
  const pick = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * width;
    setHover(Math.max(0, Math.min(days.length - 1, Math.floor((px - m.left) / band))));
  };
  const h = hover;
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-t`} tabIndex={0}
           onPointerMove={(e) => pick(e.clientX, e.currentTarget)} onPointerDown={(e) => pick(e.clientX, e.currentTarget)} onPointerLeave={() => setHover(null)}
           onKeyDown={(e) => {
             if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setHover((v) => Math.max(0, Math.min(days.length - 1, (v ?? days.length - 1) + (e.key === "ArrowRight" ? 1 : -1)))); }
             else if (e.key === "Escape") setHover(null);
           }} onBlur={() => setHover(null)}>
        <title id={`${id}-t`}>{t("{label}: poslední den {last}, průměr 7 dní {avg}", { label, last: num(values[values.length - 1] ?? 0), avg: num(avg[avg.length - 1] ?? 0) })}</title>
        {sc.ticks.map((tick) => (
          <g key={tick}>
            <line x1={m.left} x2={width - m.right} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? "var(--axis)" : "var(--grid)"} shapeRendering="crispEdges" />
            <text x={m.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{compactNum(tick)}</text>
          </g>
        ))}
        {values.map((v, i) => {
          const top = y(Math.max(0, v)), bottom = y(Math.min(0, v));
          return <rect key={days[i]} x={x(i) - bw / 2} y={top} width={bw} height={Math.max(v === 0 ? 0 : 1, bottom - top)} rx={Math.min(2, bw / 2)}
                       fill="var(--series-1)" opacity={h === null || h === i ? (days[i] === today ? 1 : 0.78) : 0.4} />;
        })}
        {line.length > 1 && <path d={`M${line.join(" L")}`} fill="none" stroke="var(--ink-2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {xt.map((i, k) => <text key={i} x={x(i)} y={height - 6} textAnchor={k === 0 ? "start" : k === xt.length - 1 ? "end" : "middle"}>{dayMonthShort(days[i], " ")}</text>)}
      </svg>
      {h !== null && (
        <div className="tip" style={{ left: Math.min(Math.max(x(h) + 10, 0), width - 160), top: 2 }} aria-hidden="true">
          <div className="t">{dayShort(days[h], today)}</div>
          <div className="r"><span className="k">{t("za den")}</span><span className="v">{signed(values[h])}</span></div>
          {avg[h] !== null && <div className="r"><span className="k">{t("průměr 7 dní")}</span><span className="v">{num(avg[h] as number)}</span></div>}
        </div>
      )}
    </div>
  );
}

/** One row of a day's breakdown in the tooltip (an area and its increment; null = no history that day). */
export type DayPart = { id: string; mark: ReactNode; label: string; raw: number | null };

/**
 * Daily increments as columns: today in amber (Kokpit's "dnes"), weekends as a faint band, one hairline at the top of
 * the scale with its value, only the first and last day on the axis. Pointer, tap and arrow keys show a day's value
 * (the real difference, also when a data fix made it negative and the column is drawn as 0) and its breakdown.
 */
export function DayBars({ days, today, label, parts, height = 96 }: {
  days: DayInc[]; today: string; label: string; parts?: (index: number) => DayPart[]; height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(340);
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  useEffect(() => {
    if (hover === null) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setHover(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [hover, ref]);
  const n = days.length;
  if (!n) return <div className="chart" ref={ref} />;
  const m = { top: 16, bottom: 20 };
  const ih = height - m.top - m.bottom;
  const band = width / n;
  const bw = Math.max(1, Math.min(18, band * (band > 8 ? 0.66 : 0.8)));
  const sc = niceScale(0, Math.max(1, ...days.map((d) => d.value)), 2);
  const y = (v: number) => m.top + ih - (v / (sc.max || 1)) * ih;
  const cx = (i: number) => i * band + band / 2;
  const pick = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * width;
    setHover(Math.max(0, Math.min(n - 1, Math.floor(px / band))));
  };
  const short = (day: string) => dayMonthShort(day, "\u00a0");
  const last = days[n - 1];
  const h = hover;
  const hd = h !== null ? days[h] : null;
  const rows = h !== null && parts ? parts(h) : [];
  const right = h !== null && cx(h) > width / 2;
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${id}-t`} tabIndex={0}
           onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
           onPointerMove={(e) => { if (e.pointerType === "mouse" || e.buttons) pick(e.clientX, e.currentTarget); }}
           onPointerLeave={(e) => { if (e.pointerType === "mouse") setHover(null); }}
           onKeyDown={(e) => {
             if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setHover((v) => Math.max(0, Math.min(n - 1, (v ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1)))); }
             else if (e.key === "Escape") setHover(null);
           }}
           onBlur={() => setHover(null)}>
        <title id={`${id}-t`}>{t("{label}: dnes {value}", { label, value: last.known ? signed(last.raw) : "—" })}</title>
        {days.map((d, i) => (dow(d.day) % 6 === 0 ? <rect key={`w${d.day}`} x={i * band} y={m.top} width={band + 0.5} height={ih} fill="var(--wkend)" /> : null))}
        <line x1={0} x2={width} y1={y(sc.max)} y2={y(sc.max)} stroke="var(--grid)" shapeRendering="crispEdges" />
        <text x={0} y={y(sc.max) - 4}>{compactNum(sc.max)}</text>
        {days.map((d, i) => {
          if (!d.known || d.value <= 0) return null;
          const top = y(d.value);
          const isToday = d.day === today;
          return <rect key={d.day} x={cx(i) - bw / 2} y={top} width={bw} height={Math.max(1.5, y(0) - top)} rx={Math.min(2, bw / 3)}
                       fill={isToday ? "var(--amber)" : "var(--bar)"} opacity={h === null || h === i ? 1 : 0.4} />;
        })}
        <line x1={0} x2={width} y1={y(0) + 0.5} y2={y(0) + 0.5} stroke="var(--axis)" shapeRendering="crispEdges" />
        {h !== null && <rect x={h * band} y={m.top} width={band} height={ih} fill="none" stroke="var(--line-2)" strokeWidth={1} shapeRendering="crispEdges" pointerEvents="none" />}
        <text x={0} y={height - 5}>{short(days[0].day)}</text>
        <text x={width} y={height - 5} textAnchor="end" className={last.day === today ? "today" : undefined}>{short(last.day)}</text>
      </svg>
      {hd && (
        <div className="tip tip-day" style={right ? { right: width - h! * band + 6 } : { left: (h! + 1) * band + 6 }} aria-hidden="true">
          <div className="t">{dayShort(hd.day, today)}</div>
          <div className="big">{hd.known ? signed(hd.raw) : "—"}</div>
          {rows.map((r) => (
            <div key={r.id} className="r"><span className="k">{r.mark}{r.label}</span><span className="v">{r.raw === null ? "—" : signed(r.raw)}</span></div>
          ))}
        </div>
      )}
      <p className="sr-only" aria-live="polite">{hd ? `${dayShort(hd.day, today)}: ${hd.known ? signed(hd.raw) : "—"}${rows.map((r) => `, ${r.label} ${r.raw === null ? "—" : signed(r.raw)}`).join("")}` : ""}</p>
    </div>
  );
}
