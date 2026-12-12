/** `PUT /api/v1/metrics`: current values and daily history in one request (upsert). */
import type { Sql } from "../db.ts";
import { bad, KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import { asProject, LIMITS } from "./items.ts";
import type { Project } from "../model.ts";
import { validateMetrics } from "../validate.ts";
import { pragueDay } from "../time.ts";

export async function putMetrics(sql: Sql, project: Project, raw: unknown) {
  const v = validateMetrics(raw, project.areas, pragueDay(new Date()));
  if (v.errors.length) throw bad("invalid_metrics", t("Čísla nejsou v pořádku — nic se nezapsalo."), v.errors);
  return asProject(sql, project, async (tx) => {
    if (v.metrics.length) {
      // `cumulative` left out of the request (null) keeps the stored flag; a new metric starts as false
      await tx`insert into metrics (project_id, key, area, label, grp, value, unit, good, sort, cumulative, updated_at)
        select ${project.id}, x.key, x.area, x.label, x.grp, x.value, x.unit, x.good, x.sort,
          coalesce(x.cumulative, (select e.cumulative from metrics e where e.project_id = ${project.id} and e.key = x.key and e.area = x.area), false), now()
        from jsonb_to_recordset(${tx.json(v.metrics as never)}) as x(key text, area text, label text, grp text, value float8, unit text, good text, sort int, cumulative boolean)
        on conflict (project_id, key, area) do update set label = excluded.label, grp = excluded.grp, value = excluded.value,
          unit = excluded.unit, good = excluded.good, sort = excluded.sort, cumulative = excluded.cumulative, updated_at = now()`;
    }
    let removed = 0;
    if (v.deleteMissing) {
      const keep = v.metrics.map((m) => `${m.key}\u0001${m.area}`);
      const r = await tx`delete from metrics where project_id = ${project.id} and not (key || chr(1) || area = any(${keep}::text[]))`;
      removed = r.count;
    }
    for (let i = 0; i < v.points.length; i += 2000) {
      const chunk = v.points.slice(i, i + 2000);
      await tx`insert into metric_points (project_id, key, area, day, value)
        select ${project.id}, x.key, x.area, x.day, x.value
        from jsonb_to_recordset(${tx.json(chunk as never)}) as x(key text, area text, day date, value float8)
        on conflict (project_id, key, area, day) do update set value = excluded.value`;
    }
    // limits: series (key × area) among current values and history; history at most ~3 years per series
    const [c] = await tx`select (select count(*) from metrics where project_id = ${project.id})::int as m,
      (select count(distinct (key, area)) from metric_points where project_id = ${project.id})::int as s`;
    if (Number(c.m) > LIMITS.metricSeries || Number(c.s) > LIMITS.metricSeries)
      throw new KokpitError(413, "limit_metrics", t("Nejvýš {max} čísel (klíč × oblast) na projekt — teď by jich bylo {n}. Pošli delete_missing nebo méně oblastí.", { max: LIMITS.metricSeries, n: Math.max(Number(c.m), Number(c.s)) }));
    await tx`delete from metric_points where project_id = ${project.id} and day < current_date - ${LIMITS.historyDays}::int`;
    return { metrics: v.metrics.length, points: v.points.length, removed };
  });
}
