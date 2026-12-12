"use client";
/**
 * Plán: all areas side by side as cards — flag, state, progress (done points vs open todos), next milestone on a
 * small time axis, the area's key number with its trend. Everything else is in the card's detail.
 */
import { useBoard } from "./state";
import { Empty } from "./common";
import { Sparkline } from "./Charts";
import { PlanProgress } from "./Detail";
import { AreaMark } from "../Flag";
import { IconRight } from "../Icons";
import { planLive, planOf, type ProjectData } from "@/lib/model";
import { currentValue, findSeries, metricDefs, primaryKey, sparkValues, totalSeries } from "@/lib/metrics";
import { dayDiff, dayShort, dueInfo } from "@/lib/time";
import { czTypo, num } from "@/lib/text";
import { t } from "@/lib/i18n";

/** Milestone on a 0–60 day axis from today (dot position = how soon). */
function MilestoneAxis({ day }: { day: string }) {
  const { today } = useBoard();
  const d = dayDiff(today, day);
  const pos = Math.max(0, Math.min(100, (d / 60) * 100));
  const late = d < 0;
  return (
    <span className="maxis" role="img" aria-label={`${dayShort(day, today)}, ${dueInfo(day, today).text}`}>
      <span className="maxis-line" />
      <span className={`maxis-dot${late ? " late" : d <= 7 ? " soon" : ""}`} style={{ left: `${pos}%` }} />
    </span>
  );
}

export function Plan({ p }: { p: ProjectData }) {
  const { today, openDetail } = useBoard();
  const areas = p.project.areas;
  const plans = p.items.filter((i) => i.kind === "plan" && i.status !== "dropped");
  const cards: { code: string | null; label: string; flag: string | null }[] = [
    ...areas.map((a) => ({ code: a.code, label: a.label, flag: a.flag })),
    ...(!areas.length || plans.some((i) => !i.area) ? [{ code: null, label: t("Celý projekt"), flag: null }] : []),
  ];
  const defs = metricDefs(p.metrics);
  const key = primaryKey(p.project.primaryMetric, defs);
  const def = defs.find((d) => d.key === key);
  if (!cards.length) return <Empty title={t("Plán zatím není.")} />;
  return (
    <div className="plan-grid">
      {cards.map((c) => {
        const plan = planOf(plans.find((i) => (i.area ?? null) === c.code));
        const open = p.items.filter((i) => i.kind === "todo" && (i.area ?? null) === c.code && i.status !== "done" && i.status !== "dropped").length;
        const cur = key ? currentValue(p.metrics, key, c.code ?? "") : null;
        const s = key ? (c.code ? findSeries(p.series, key, c.code) : totalSeries(p.series, key)) : undefined;
        return (
          <button key={c.code ?? "_"} type="button" className="plan-card" onClick={() => openDetail(`plan-${c.code ?? "_"}`)}>
            <span className="pc-head">
              {c.code && <AreaMark area={c.code} flag={c.flag} label={c.label} />}
              <span className="pc-name">{plan.title || c.label}</span>
              <IconRight size={15} className="tile-more" />
            </span>
            {plan.stav && <span className={`pc-state${planLive(plan.stav) ? " live" : ""}`} title={plan.stav}>{plan.stav.split(/\s(?:od|\(|—|-)\s?/)[0]}</span>}
            <PlanProgress done={plan.hotovo.length} open={open} compact />
            {plan.milnik && (
              <span className="pc-next">
                <span className="pc-next-text">{czTypo(plan.milnik)}</span>
                {plan.milnikDatum && <span className="pc-next-date tnum">{dayShort(plan.milnikDatum, today)}</span>}
                {plan.milnikDatum && <MilestoneAxis day={plan.milnikDatum} />}
              </span>
            )}
            {def && cur !== null && (
              <span className="pc-metric" title={def.label}>
                <span><span className="sub">{def.label}</span><b>{num(cur)}</b></span>
                <Sparkline values={sparkValues(s, today, 30)} width={80} height={24} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
