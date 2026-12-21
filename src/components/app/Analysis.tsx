"use client";
/**
 * "Rozbor dne" on top of the Čísla tab (21. 12. 2026, src/lib/board.ts `Analysis`): the newest day's analysis as a
 * panel — headline, points, the recommendation set apart, a few figures — and the older ones (up to 14 days) folded
 * under it, one line each that opens.
 */
import type { Analysis } from "@/lib/board";
import { Panel } from "./Desk";
import { dayLong } from "@/lib/time";
import { t } from "@/lib/i18n";

function Body({ a }: { a: Analysis }) {
  return (
    <>
      {a.body.length > 0 && <ul className="an-points">{a.body.map((b, i) => <li key={i}>{b}</li>)}</ul>}
      {a.doporuceni && <p className="an-rec"><b>{t("Doporučení")}:</b> {a.doporuceni}</p>}
      {a.cisla && a.cisla.length > 0 && (
        <dl className="an-figs">
          {a.cisla.map((c, i) => (
            <div key={i} className="an-fig"><dt>{c.label}</dt><dd className="tnum">{c.value}</dd>{c.note && <dd className="an-note">{c.note}</dd>}</div>
          ))}
        </dl>
      )}
    </>
  );
}

export function AnalysisPanel({ list, today }: { list: Analysis[]; today: string }) {
  const [a, ...older] = list;
  if (!a) return null;
  return (
    <Panel id="nb-rozbor" title={t("Rozbor dne")} className="an" aside={dayLong(a.den, today)}>
      <p className="an-head">{a.nadpis}</p>
      <Body a={a} />
      {older.length > 0 && (
        <details className="an-older">
          <summary>{t("Starší rozbory ({n})", { n: older.length })}</summary>
          {older.map((o) => (
            <details key={o.den} className="an-day">
              <summary><span className="an-when">{dayLong(o.den, today)}</span> {o.nadpis}</summary>
              <Body a={o} />
            </details>
          ))}
        </details>
      )}
    </Panel>
  );
}
