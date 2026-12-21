"use client";
/**
 * Čísla. First view "Za den" (when the project sends running totals, `cumulative`): daily increments per metric
 * (Daily.tsx), 14 days / 6 weeks / everything. Second view "Celkem": range, KPI tiles (value, change over 7 days,
 * trend; a tile picks the charts' metric), the line over time (whole or by area), daily increments with a 7-day
 * average, the split by area as one segmented bar, and the table by area with a trend per row.
 */
import { useEffect, useState } from "react";
import { NumbersBoard } from "./NumbersBoard";
import { AnalysisPanel } from "./Analysis";
import { numbersBoardAction } from "@/app/actions";
import type { Analysis, Board } from "@/lib/board";

type Got = { board: Board | null; analyses: Analysis[] };
const boardCache = new Map<string, Got>();
import { useBoard } from "./state";
import { Empty } from "./common";
import { BarsWithAverage, LineChart, Legend, Sparkline, type ChartSeries } from "./Charts";
import { DailyView } from "./Daily";
import { DAILY_RANGES, dailyFrom, firstDayOf, type DailyRangeId } from "@/lib/daily";
import { AreaMark } from "../Flag";
import {
  RANGES, areasOf, changeOver, changeTone, currentValue, findSeries, lastUpdated, metricDefs, primaryKey, rangeFrom,
  sliceFrom, sparkValues, totalSeries, withCurrent, type RangeId,
} from "@/lib/metrics";
import type { ProjectData, Series } from "@/lib/model";
import { ago, dayDiff, plusDays, pragueTime, stamp } from "@/lib/time";
import { num, signed } from "@/lib/text";
import { t } from "@/lib/i18n";

const SERIES_COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"];

/** Daily increments of a cumulative series (consecutive days only) from `from`. */
export function increments(s: Series | undefined, from: string | null): { days: string[]; values: number[] } {
  if (!s) return { days: [], values: [] };
  const days: string[] = [], values: number[] = [];
  for (let i = 1; i < s.days.length; i++) {
    if (dayDiff(s.days[i - 1], s.days[i]) !== 1) continue;
    if (from && s.days[i] < from) continue;
    days.push(s.days[i]);
    values.push(s.values[i] - s.values[i - 1]);
  }
  return { days, values };
}

export function movingAverage(values: number[], n = 7): (number | null)[] {
  return values.map((_, i) => (i + 1 < n ? null : values.slice(i + 1 - n, i + 1).reduce((a, b) => a + b, 0) / n));
}

/** Čísla: "Rozbor dne" on top (when the session sends one), the views under it. */
export function Numbers({ p }: { p: ProjectData }) {
  const { today } = useBoard();
  const pid = p.project.id;
  // the board (migration 017) and the analyses (037) come with the tab; a failed question shows the older views
  const [got, setGot] = useState<Got | undefined>(() => boardCache.get(pid));
  useEffect(() => {
    let off = false;
    void numbersBoardAction(pid).then((r) => {
      if (off) return;
      const g = r.ok ? { board: r.board, analyses: r.analyses } : { board: null, analyses: [] };
      if (r.ok) boardCache.set(pid, g);
      setGot(g);
    }, () => { if (!off) setGot({ board: null, analyses: [] }); });
    return () => { off = true; };
  }, [pid]);
  // the board decides the first view: until it is known, a placeholder (no jump from "Za den" to "Přehled" after a moment)
  if (got === undefined) return <div className="skeleton" style={{ height: 240 }} aria-label={t("Načítám čísla")} />;
  const views = metricDefs(p.metrics).length > 0 || !!got.board;
  if (!views && !got.analyses.length) return <Empty title={t("Zatím žádná čísla.")} />;
  return (
    <>
      {got.analyses.length > 0 && <AnalysisPanel list={got.analyses} today={today} />}
      {views && <NumbersViews p={p} board={got.board} />}
    </>
  );
}

function NumbersViews({ p: light, board }: { p: ProjectData; board: Board | null }) {
  const { today, now, history, loadHistory } = useBoard();
  const pid = light.project.id;
  useEffect(() => { loadHistory(pid); }, [pid, loadHistory]);
  const full = history[pid];
  const p = Array.isArray(full) ? { ...light, series: full } : light;
  const historyPending = full === undefined;
  const defs = metricDefs(p.metrics);
  const [range, setRange] = useState<RangeId>("90");
  const [sel, setSel] = useState<string | null>(primaryKey(p.project.primaryMetric, defs));
  const [split, setSplit] = useState(true);
  const [view, setView] = useState<"board" | "day" | "total">("board");
  const [drange, setDrange] = useState<DailyRangeId>("14");
  // "Přehled" (the board the session sends, migration 017) comes first when the project has one
  const running = defs.filter((d) => d.cumulative);
  const v = view === "board" && board ? "board" : running.length ? (view === "board" ? "day" : view) : "total";
  const updatedAt = lastUpdated(p.metrics);
  const viewSeg = (running.length > 0 || board) && (
    <div className="seg" role="group" aria-label={t("Pohled")}>
      {board && <button type="button" aria-pressed={v === "board"} onClick={() => setView("board")}>{t("Přehled")}</button>}
      {running.length > 0 && <button type="button" aria-pressed={v === "day"} onClick={() => setView("day")}>{t("Za den")}</button>}
      {defs.length > 0 && <button type="button" aria-pressed={v === "total"} onClick={() => setView("total")}>{t("Celkem")}</button>}
    </div>
  );
  if (v === "board" && board) {
    return (
      <div>
        <div className="filters"><div className="filters-l">{viewSeg}</div><span className="sub tnum" title={t("Stav k {when}", { when: stamp(board.stav_k, now) })}>{pragueTime(board.stav_k)}</span></div>
        <NumbersBoard b={board} onTab={defs.length ? (tab) => setView(running.length || tab === "total" ? tab : "total") : undefined} />
      </div>
    );
  }
  const stampEl = updatedAt && <span className="sub tnum" title={t("Stav k {when} ({ago})", { when: stamp(updatedAt, now), ago: ago(updatedAt, now) })}>{pragueTime(updatedAt)}</span>;
  if (v === "day") {
    const first = firstDayOf(running.map((d) => totalSeries(p.series, d.key)));
    const dfrom = dailyFrom(drange, today, first);
    return (
      <div>
        <div className="filters">
          <div className="filters-l">
            {viewSeg}
            <div className="seg" role="group" aria-label={t("Období")}>
              {DAILY_RANGES.map((r) => <button key={r.id} type="button" aria-pressed={drange === r.id} onClick={() => setDrange(r.id)}>{t(r.label)}</button>)}
            </div>
          </div>
          {stampEl}
        </div>
        <div style={{ marginTop: 12, opacity: historyPending && drange !== "14" ? 0.55 : 1, transition: "opacity 200ms" }} aria-busy={historyPending}>
          <DailyView p={p} defs={running} from={dfrom} today={today} />
        </div>
        {full === "error" && drange !== "14" && <p className="err" role="alert">{t("Celá historie se nenačetla — sloupce ukazují 31 dní.")}</p>}
      </div>
    );
  }
  const key = defs.some((d) => d.key === sel) ? (sel as string) : defs[0].key;
  const def = defs.find((d) => d.key === key)!;
  const from = rangeFrom(range, today);
  const areaOrder = p.project.areas.map((a) => a.code);
  const areas = areasOf(p.metrics, key, areaOrder);
  const canSplit = areas.length > 1;
  const color = (code: string) => SERIES_COLORS[Math.max(0, areaOrder.indexOf(code)) % SERIES_COLORS.length];
  const areaLabel = (code: string) => p.project.areas.find((x) => x.code === code)?.label ?? code;

  const chart: ChartSeries[] = [];
  if (canSplit && split) {
    for (const a of areas) {
      const s = withCurrent(findSeries(p.series, key, a), currentValue(p.metrics, key, a), today);
      if (s) chart.push({ id: a, label: areaLabel(a), short: a, color: color(a), ...sliceFrom(s, from) });
    }
  } else {
    const s = withCurrent(totalSeries(p.series, key), currentValue(p.metrics, key), today);
    if (s) chart.push({ id: "total", label: def.label, color: "var(--series-1)", ...sliceFrom(s, from) });
  }
  const inc = increments(withCurrent(totalSeries(p.series, key), currentValue(p.metrics, key), today), from ? plusDays(from, 0) : null);
  const tableDefs = defs.filter((d) => areasOf(p.metrics, d.key, areaOrder).length > 0).slice(0, 4);
  const tableAreas = areaOrder.filter((a) => tableDefs.some((d) => currentValue(p.metrics, d.key, a) !== null));
  const shareTotal = areas.reduce((sum, a) => sum + (currentValue(p.metrics, key, a) ?? 0), 0);

  return (
    <div>
      <div className="filters">
        <div className="filters-l">
          {viewSeg}
          <div className="seg" role="group" aria-label={t("Období")}>
            {RANGES.map((r) => <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => setRange(r.id)}>{t(r.label)}</button>)}
          </div>
        </div>
        {stampEl}
      </div>

      <div className="kpis" style={{ marginTop: 12 }}>
        {defs.map((d) => {
          const cur = currentValue(p.metrics, d.key);
          const s = totalSeries(p.series, d.key);
          const d7 = changeOver(s, cur, today, 7);
          const d30 = changeOver(s, cur, today, 30);
          return (
            <button key={d.key} type="button" className="kpi" aria-pressed={d.key === key} onClick={() => setSel(d.key)}
                    title={d30 !== null ? t("Za 30 dní {change}", { change: signed(d30) }) : undefined}
                    aria-label={`${d.label}: ${cur === null ? t("bez hodnoty") : num(cur)}${d7 !== null ? `, ${t("za 7 dní {change}", { change: signed(d7) })}` : ""}${d30 !== null ? `, ${t("za 30 dní {change}", { change: signed(d30) })}` : ""}`}>
              <div className="kpi-label">{d.label}</div>
              <div className="kpi-value">{cur === null ? "—" : num(cur)}{d.unit && <span className="unit">{d.unit}</span>}</div>
              <div className="kpi-foot">
                <span className={`delta ${changeTone(d7, d.good)}`}>{d7 === null ? "" : signed(d7)}<span className="per">{d7 === null ? "" : " 7 d"}</span></span>
                <Sparkline values={sparkValues(s, today, 30)} width={80} height={26} />
              </div>
            </button>
          );
        })}
      </div>

      <section className="chart-card" style={{ marginTop: 12 }} aria-labelledby="chart-title">
        <div className="chart-head">
          <h2 id="chart-title" className="h2">{def.label}</h2>
          {canSplit && (
            <div className="seg" role="group" aria-label={t("Rozpad")}>
              <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}>{t("Celkem")}</button>
              <button type="button" aria-pressed={split} onClick={() => setSplit(true)}>{t("Oblasti")}</button>
            </div>
          )}
        </div>
        <div style={{ opacity: historyPending && range !== "30" ? 0.55 : 1, transition: "opacity 200ms" }} aria-busy={historyPending}>
          {chart.length ? <LineChart series={chart} unit={def.unit} today={today} label={def.label} /> : <Empty title={t("Bez historie.")} />}
        </div>
        <div style={{ marginTop: 6 }}><Legend series={chart} /></div>
        {full === "error" && <p className="err" role="alert">{t("Celá historie se nenačetla — graf ukazuje 31 dní.")}</p>}
      </section>

      {inc.days.length > 2 && (
        <section className="chart-card" style={{ marginTop: 12 }} aria-labelledby="inc-title">
          <div className="chart-head"><h2 id="inc-title" className="h2">{t("Přírůstek za den")}</h2></div>
          <BarsWithAverage days={inc.days} values={inc.values} avg={movingAverage(inc.values)} today={today} label={t("{label}: přírůstek za den", { label: def.label })} />
          <ul className="legend" style={{ marginTop: 6 }}>
            <li><span className="key" style={{ background: "var(--series-1)", height: 8, width: 8, borderRadius: 2 }} />{t("za den")}</li>
            <li><span className="key" style={{ background: "var(--ink-2)" }} />{t("průměr 7 dní")}</li>
          </ul>
        </section>
      )}

      {canSplit && shareTotal > 0 && (
        <section className="section" aria-label={t("{label} po oblastech", { label: def.label })} style={{ marginTop: 20 }}>
          <div className="share" role="img" aria-label={areas.map((a) => `${areaLabel(a)} ${num(currentValue(p.metrics, key, a) ?? 0)}`).join(", ")}>
            {areas.map((a) => {
              const v = currentValue(p.metrics, key, a) ?? 0;
              const pct = (v / shareTotal) * 100;
              return v > 0 ? (
                <span key={a} className="share-seg" style={{ flex: v, background: color(a) }} title={`${areaLabel(a)}: ${num(v)} (${Math.round(pct)} %)`}>
                  {pct >= 9 ? <span>{a} {Math.round(pct)}&nbsp;%</span> : null}
                </span>
              ) : null;
            })}
          </div>
        </section>
      )}

      {tableDefs.length > 0 && tableAreas.length > 0 && (
        <section className="section" style={{ marginTop: 14 }}>
          <div className="panel table-scroll">
            <table className="table">
              <caption className="sr-only">{t("Hodnoty po oblastech")}</caption>
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">{t("Oblast")}</span></th>
                  {tableDefs.map((d) => <th key={d.key} scope="col">{d.label}</th>)}
                  <th scope="col">7 d</th>
                  <th scope="col"><span className="sr-only">{t("Trend 30 dní")}</span></th>
                </tr>
              </thead>
              <tbody>
                {tableAreas.map((a) => {
                  const ar = p.project.areas.find((x) => x.code === a);
                  const s = findSeries(p.series, tableDefs[0].key, a);
                  const c7 = changeOver(s, currentValue(p.metrics, tableDefs[0].key, a), today, 7);
                  return (
                    <tr key={a}>
                      <th scope="row" className="row-head"><span><AreaMark area={a} flag={ar?.flag ?? null} />{ar?.label ?? a}</span></th>
                      {tableDefs.map((d) => { const v = currentValue(p.metrics, d.key, a); return <td key={d.key} className={!v ? "zero" : undefined}>{v === null ? "—" : num(v)}</td>; })}
                      <td className={!c7 ? "zero" : `delta ${changeTone(c7, tableDefs[0].good)}`}>{c7 === null ? "—" : signed(c7)}</td>
                      <td className="spark-cell"><Sparkline values={sparkValues(s, today, 30)} width={64} height={20} /></td>
                    </tr>
                  );
                })}
                <tr className="total">
                  <th scope="row" className="row-head">{t("Celkem")}</th>
                  {tableDefs.map((d) => { const v = currentValue(p.metrics, d.key); return <td key={d.key}>{v === null ? "—" : num(v)}</td>; })}
                  {(() => { const c = changeOver(totalSeries(p.series, tableDefs[0].key), currentValue(p.metrics, tableDefs[0].key), today, 7); return <td>{c === null ? "—" : signed(c)}</td>; })()}
                  <td className="spark-cell"><Sparkline values={sparkValues(totalSeries(p.series, tableDefs[0].key), today, 30)} width={64} height={20} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
