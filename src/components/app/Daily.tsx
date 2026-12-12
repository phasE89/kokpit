"use client";
/**
 * Čísla → Za den: one tile per running total (metrics with `cumulative`), in the order and groups the project sends
 * (`sort`, `grp`). A tile: today's increment big, yesterday's small, the last 7 whole days against the 7 before as an
 * arrow, the total in the corner, the days as columns; areas as chips (today's increment each) that switch the tile
 * to one area; a day's columns open its value and the split by area on the spot.
 */
import { useState } from "react";
import { DayBars, type DayPart } from "./Charts";
import { AreaMark } from "../Flag";
import { dailyIncrements, weekCompare, type DayInc } from "@/lib/daily";
import { areasOf, changeTone, currentValue, findSeries, totalSeries, withCurrent, type MetricDef } from "@/lib/metrics";
import type { ProjectData, Series } from "@/lib/model";
import { num, signed } from "@/lib/text";
import { t } from "@/lib/i18n";

function seriesOf(p: ProjectData, key: string, area: string, today: string): Series | undefined {
  const s = area ? findSeries(p.series, key, area) : totalSeries(p.series, key);
  return withCurrent(s, currentValue(p.metrics, key, area), today);
}

export function DailyView({ p, defs, from, today }: { p: ProjectData; defs: MetricDef[]; from: string; today: string }) {
  const groups: { grp: string; defs: MetricDef[] }[] = [];
  for (const d of defs) {
    const g = groups.find((x) => x.grp === d.grp);
    if (g) g.defs.push(d);
    else groups.push({ grp: d.grp, defs: [d] });
  }
  const named = groups.length > 1;
  return (
    <div>
      {groups.map((g) => (
        <section key={g.grp || "_"} aria-label={g.grp || undefined}>
          {named && g.grp && <h2 className="dgroup">{g.grp}</h2>}
          <div className="dtiles">
            {g.defs.map((d) => <DailyTile key={d.key} p={p} def={d} from={from} today={today} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

const last = (incs: DayInc[], back = 0) => incs[incs.length - 1 - back];
const rawOf = (d: DayInc | undefined) => (d && d.known ? d.raw : null);

function DailyTile({ p, def, from, today }: { p: ProjectData; def: MetricDef; from: string; today: string }) {
  const areaOrder = p.project.areas.map((a) => a.code);
  const areas = areasOf(p.metrics, def.key, areaOrder);
  const [sel, setSel] = useState("");
  const area = areas.includes(sel) ? sel : "";
  const byArea = new Map<string, DayInc[]>();
  for (const a of ["", ...areas]) byArea.set(a, dailyIncrements(seriesOf(p, def.key, a, today), from, today));
  const incs = byArea.get(area) ?? [];
  const week = weekCompare(seriesOf(p, def.key, area, today), today);
  const total = currentValue(p.metrics, def.key, area);
  const t0 = rawOf(last(incs)), t1 = rawOf(last(incs, 1));
  const ar = (code: string) => p.project.areas.find((x) => x.code === code);
  const split = areas.length > 1;
  const parts = split && !area
    ? (i: number): DayPart[] => areas.map((a) => {
        const d = byArea.get(a)?.[i];
        return { id: a, mark: <AreaMark area={a} flag={ar(a)?.flag ?? null} />, label: ar(a)?.label ?? a, raw: rawOf(d) };
      })
    : undefined;
  const wDelta = week ? week.last - week.prev : null;
  const tone = changeTone(wDelta, def.good);
  const arrow = wDelta === null ? "" : wDelta > 0 ? "↑" : wDelta < 0 ? "↓" : "→";
  const where = area ? ` · ${ar(area)?.label ?? area}` : "";
  return (
    <article className="dtile" aria-label={`${def.label}${where}`}>
      <header className="dtile-head">
        <h3 className="dtile-label">{def.label}</h3>
        {total !== null && <span className="dtile-total tnum" title={t("Celkem")}>{num(total)}{def.unit && ` ${def.unit}`}</span>}
      </header>
      <div className="dtile-nums">
        <span className={`dtile-big tnum${!t0 ? " zero" : ""}`} aria-label={`${t("dnes")} ${t0 === null ? "—" : signed(t0)}`}>
          {t0 === null ? "—" : signed(t0)}<small>{t("dnes")}</small>
        </span>
        <span className="dtile-side">
          <span className="dtile-y">{t("včera")} <b className="tnum">{t1 === null ? "—" : signed(t1)}</b></span>
          {week && wDelta !== null && (week.last !== 0 || week.prev !== 0) && (
            <span className={`trend ${tone}`} title={t("7 dní {last} · 7 předtím {prev}", { last: signed(week.last), prev: signed(week.prev) })}
                  aria-label={t("posledních 7 dní {last}, 7 předtím {prev}", { last: signed(week.last), prev: signed(week.prev) })}>
              {arrow}&nbsp;{week.pct !== null ? t("{n} %", { n: num(Math.abs(week.pct)) }) : num(Math.abs(wDelta))}
            </span>
          )}
        </span>
      </div>
      {split && (
        <div className="achips" role="group" aria-label={t("Oblast")}>
          <button type="button" className="achip" aria-pressed={!area} onClick={() => setSel("")}>{t("Vše")}</button>
          {areas.map((a) => {
            const v = rawOf(last(byArea.get(a) ?? []));
            return (
              <button key={a} type="button" className="achip" aria-pressed={area === a} onClick={() => setSel(area === a ? "" : a)}
                      aria-label={`${ar(a)?.label ?? a}: ${t("dnes")} ${v === null ? "—" : signed(v)}`}>
                <AreaMark area={a} flag={ar(a)?.flag ?? null} />
                <span className={`tnum${!v ? " zero" : ""}`}>{v === null ? "—" : signed(v)}</span>
              </button>
            );
          })}
        </div>
      )}
      <DayBars days={incs} today={today} label={`${def.label}${where}: ${t("přírůstek za den")}`} parts={parts} />
    </article>
  );
}
