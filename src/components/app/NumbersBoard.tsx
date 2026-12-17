"use client";
/**
 * Čísla · Přehled (zakladatel 5. 12. 2026: "Čísla do Kokpitu top" — the approved mockup): a project's own dashboard in
 * Kokpit's own panels. Increments (total / today / 7 d / 30 d, split by country), a daily count the session names
 * (16. 12. 2026: its sum of 7 days, a line of the days with the same day a week earlier, up to three more sums beside),
 * visits (people a day with the same days a week earlier dashed), coverage (22 km hexagons of a map, districts covered
 * by country, the top 5), negotiations (states + weeks), growth over 30 days and the top pages. Drawn from the board
 * the session sends (PUT /api/v1/board, src/lib/board.ts) — aggregates only; every panel is optional, and a project
 * that sends no board never sees "Přehled".
 */
import { dailyView, type Board } from "@/lib/board";
import { Panel } from "./Desk";
import { IconRight } from "../Icons";
import { dayMonthShort } from "@/lib/calendar";
import { locale, t, tn } from "@/lib/i18n";

const NB = " ";
const fmt = (n: number) => n.toLocaleString(locale()).replace(/\s/g, NB);
const pm = (n: number) => (n > 0 ? `+${fmt(n)}` : n === 0 ? "0" : fmt(n));
const dm = (d: string) => dayMonthShort(d, NB);
const STEPS = [{ from: 1, label: "1", c: "h1" }, { from: 2, label: "2–3", c: "h2" }, { from: 4, label: "4–7", c: "h3" }, { from: 8, label: "8+", c: "h4" }];
const step = (k: number) => [...STEPS].reverse().find((s) => k >= s.from)!.c;

export function NumbersBoard({ b, onTab }: { b: Board; onTab?: (t: "day" | "total") => void }) {
  return (
    <div className={`nb${b.denne?.dny.length ? " nb-seven" : ""}`}>
      {b.prirustky && <Increments b={b} />}
      {b.denne && b.denne.dny.length > 0 && <Daily b={b} />}
      {b.navstevnost && b.navstevnost.dny.length > 1 && <Visits b={b} onMore={onTab ? () => onTab("day") : undefined} />}
      {b.pokryti && <Coverage b={b} />}
      {b.domluvy && <Negotiations b={b} />}
      {b.rust && b.rust.dny.length > 1 && <Growth b={b} onMore={onTab ? () => onTab("total") : undefined} />}
      {b.stranky && b.stranky.radky.length > 0 && <Pages b={b} />}
    </div>
  );
}

function Increments({ b }: { b: Board }) {
  const rows = b.prirustky!.radky;
  return (
    <Panel id="nb-grow" title={t("Přírůstky")} className="nb-grow" aside={t("dnes · 7 dní · 30 dní")}>
      <table className="nb-t">
        <thead><tr><th scope="col"><span className="sr-only">{t("Co")}</span></th><th scope="col">{t("celkem")}</th><th scope="col">{t("dnes")}</th><th scope="col">7 d</th><th scope="col">30 d</th></tr></thead>
        <tbody>
          {/* the split by country is sent but not drawn (zakladatel 5. 12. 2026: "to drobné písmo je spam") */}
          {rows.map((r) => [
            <tr key={r.nazev}>
              <th scope="row">{r.nazev}</th>
              <td className="tot">{fmt(r.celkem)}</td>
              <td className={r.dnes > 0 ? "up" : "zero"}>{r.dnes > 0 ? <>▲{NB}{fmt(r.dnes)}</> : "—"}</td>
              <td>{pm(r.d7)}</td>
              <td>{pm(r.d30)}</td>
            </tr>,
          ])}
        </tbody>
      </table>
    </Panel>
  );
}

/** A step of the value axis that gives at most five lines: 1, 2, 5, 10, 20, 50 … */
const axisStep = (max: number) => {
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p);
};

/** The change of a 7-day sum against the 7 days before, as a count (small numbers make a percentage shout). */
function Change({ now, before }: { now: number; before: number | null }) {
  if (before === null) return null;
  const by = now - before;
  return (
    <>
      <em className={by > 0 ? "up" : by < 0 ? "dn" : "eq"} aria-hidden="true">{by > 0 ? "▲" : by < 0 ? "▼" : "="}{by !== 0 && <>{NB}{fmt(Math.abs(by))}</>}</em>
      <span className="sr-only">{by > 0 ? t("o {n} víc než 7 dní předtím", { n: by }) : by < 0 ? t("o {n} míň než 7 dní předtím", { n: -by }) : t("stejně jako 7 dní předtím")}</span>
    </>
  );
}

function Daily({ b }: { b: Board }) {
  const d = b.denne!;
  const { days, rady } = dailyView(d);
  const main = rady[0], last = days.length - 1, today = days[last];
  const max = Math.max(...days.map((x) => Math.max(x.n, x.prev ?? 0)), 1), by = axisStep(max), top = Math.ceil(max / by) * by;
  const W = 520, H = 170, X0 = 6, X1 = W - 38, Y0 = H - 18, Y1 = 10;
  const slot = Math.min(40, (X1 - X0) / days.length), left = X1 - slot * days.length; // few days stand at the right, by today
  const cx = (i: number) => left + slot * (i + 0.5), y = (v: number) => Y0 - (v / top) * (Y0 - Y1);
  const at = (i: number, v: number) => `${cx(i).toFixed(1)} ${y(v).toFixed(1)}`;
  // drawn the way the visits are (the owner chose it of two, 16. 12. 2026: the days as a line, not as columns): the day
  // as a line over its area, the same day a week earlier dashed — from the first day the board reaches back to
  const line = days.map((x, i) => `${i ? "L" : "M"}${at(i, x.n)}`).join("");
  const earlier = days.map((x, i) => (x.prev === null ? "" : `${i && days[i - 1].prev !== null ? "L" : "M"}${at(i, x.prev)}`)).join("");
  const lines = Array.from({ length: Math.round(top / by) }, (_, i) => (i + 1) * by);
  return (
    <Panel id="nb-day" title={d.nazev} className="nb-day" aside={t("za 7 dní · šipka proti 7 dnům předtím")}>
      <div className={`nb-strip nb-sums c${rady.length}`}>
        {rady.map((r, k) => <div key={k} className={k ? undefined : "main"}><b>{fmt(r.d7)}</b><span>{r.nazev} <Change now={r.d7} before={r.pred} /></span></div>)}
      </div>
      <p className="nb-cap">{t("{name} za den · {n} dní", { name: main.nazev, n: days.length })}</p>
      <svg className="nb-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("{name} za den, posledních {n} dní; dnes {today}, za 7 dní {sum}", { name: main.nazev, n: days.length, today: today.n, sum: main.d7 })}>
        {lines.map((g) => <g key={g}><line x1={X0} x2={X1} y1={y(g)} y2={y(g)} className="grid" /><text x={W - 4} y={y(g) + 4} className="ax" textAnchor="end">{fmt(g)}</text></g>)}
        <line x1={X0} x2={X1} y1={Y0} y2={Y0} className="base" />
        <path d={`${line}L${cx(last).toFixed(1)} ${Y0}L${cx(0).toFixed(1)} ${Y0}Z`} className="area" />
        {earlier && <path d={earlier} className="prev" />}
        <path d={line} className="line" />
        <circle cx={cx(last)} cy={y(today.n)} r="4" className="dot" />
        {days.map((x, i) => (new Date(`${x.den}T12:00:00Z`).getUTCDay() === 1 ? <text key={x.den} x={cx(i)} y={H - 3} className="ax" textAnchor="middle">{dm(x.den)}</text> : null))}
        {days.map((x, i) => (
          <rect key={x.den} x={cx(i) - slot / 2} y={Y1} width={slot} height={Y0 - Y1} className="hit">
            <title>{x.prev === null ? t("{date}: {n}", { date: dm(x.den), n: x.n }) : t("{date}: {n} · o týden dřív {prev}", { date: dm(x.den), n: x.n, prev: x.prev })}</title>
          </rect>
        ))}
      </svg>
      {earlier && <p className="nb-leg"><span><i className="l1" />{t("denně")}</span><span><i className="l2" />{t("o týden dřív")}</span></p>}
    </Panel>
  );
}

function Visits({ b, onMore }: { b: Board; onMore?: () => void }) {
  const all = b.navstevnost!.dny;
  const days = all.slice(-30);
  const prevOf = (i: number) => all[all.length - days.length + i - 7];
  const mx = Math.max(...all.slice(-37).map((d) => d.lide), 1) * 1.08;
  const W = 520, H = 170, x = (i: number) => 6 + (i * (W - 44)) / Math.max(1, days.length - 1), y = (v: number) => H - 18 - (v / mx) * (H - 34);
  const line = days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d.lide).toFixed(1)}`).join(" ");
  const prev = days.map((_, i) => prevOf(i)).map((d, i) => (d ? `${i && prevOf(i - 1) ? "L" : "M"}${x(i).toFixed(1)} ${y(d.lide).toFixed(1)}` : "")).join(" ");
  const today = days[days.length - 1];
  const p7 = all.slice(-7).reduce((s, d) => s + d.lide, 0), p7b = all.slice(-14, -7).reduce((s, d) => s + d.lide, 0);
  const d7 = all.slice(-7).reduce((s, d) => s + d.pocitac, 0);
  const pct = p7b ? Math.round((100 * (p7 - p7b)) / p7b) : null;
  const grid = [500, 1000, 1500, 2000, 3000].filter((g) => g < mx).slice(-3);
  return (
    <Panel id="nb-vis" title={t("Návštěvnost")} className="nb-vis" aside={<button type="button" className="nb-more" onClick={onMore} disabled={!onMore}>{t("lidé za den · 30 dní")} <IconRight size={13} /></button>}>
      <div className="nb-strip">
        <div><b>{fmt(today.lide)}</b><span>{t("dnes")}</span></div>
        <div><b>{fmt(p7)}</b><span>{t("7 dní")} {pct !== null && <em className={pct < 0 ? "dn" : "up"}>{pct < 0 ? "▼" : "▲"}{NB}{Math.abs(pct)}{NB}%</em>}</span></div>
        <div><b>{p7 ? Math.round((100 * (p7 - d7)) / p7) : 0}{NB}%</b><span>{t("z telefonu")}</span></div>
        {b.navstevnost!.aplikace7 !== undefined && <div><b>{fmt(b.navstevnost!.aplikace7)}</b><span>{t("v aplikaci iPhone · 7 d")}</span></div>}
      </div>
      <svg className="nb-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Lidé za den, posledních {n} dní; dnes {today}", { n: days.length, today: today.lide })}>
        {grid.map((g) => <g key={g}><line x1="6" x2={W - 38} y1={y(g)} y2={y(g)} className="grid" /><text x={W - 4} y={y(g) + 4} className="ax" textAnchor="end">{fmt(g)}</text></g>)}
        <path d={`${line} L${x(days.length - 1)} ${H - 18} L${x(0)} ${H - 18} Z`} className="area" />
        <path d={prev} className="prev" />
        <path d={line} className="line" />
        <circle cx={x(days.length - 1)} cy={y(today.lide)} r="4" className="dot" />
        {days.map((d, i) => (new Date(`${d.den}T12:00:00Z`).getUTCDay() === 1 ? <text key={d.den} x={x(i)} y={H - 3} className="ax" textAnchor="middle">{dm(d.den)}</text> : null))}
      </svg>
      <p className="nb-leg"><span><i className="l1" />{t("denně")}</span><span><i className="l2" />{t("o týden dřív")}</span></p>
    </Panel>
  );
}

function Coverage({ b }: { b: Board }) {
  const c = b.pokryti!;
  const R = c.r, W = R * Math.sqrt(3);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const hex = `l${r1(W / 2)},${r1(R / 2)}v${r1(R)}l${r1(-W / 2)},${r1(R / 2)}l${r1(-W / 2)},${r1(-R / 2)}v${r1(-R)}z`;
  const cells = [...c.bunky].sort((a, z) => a.k - z.k);
  return (
    <Panel id="nb-cov" title={t("Pokrytí")} className="nb-cov" aside={t("týmy s trenérem · buňka 22 km")}>
      <div className="nb-covgrid">
        <div className="nb-mapw">
          <svg className="nb-map" viewBox={c.viewbox.join(" ")} role="img" aria-label={t("Pokrytí: {list}", { list: c.zeme.map((z) => t("{kod} {n} z {total} okresů", { kod: z.kod, n: z.okresy, total: z.celkem })).join(", ") })}>
            <defs><path id="nbland" d={c.obrys} /><clipPath id="nbclip"><use href="#nbland" /></clipPath></defs>
            <use href="#nbland" className="land" />
            <g clipPath="url(#nbclip)" className="hex">
              {cells.map((h, i) => <path key={i} d={`M${r1(h.x)} ${r1(h.y - R)}${hex}`} className={step(h.k)}><title>{`${h.okres ?? ""}${h.okres ? ": " : ""}${tn(h.k, "{n} týmů")}`}</title></path>)}
            </g>
            <use href="#nbland" className="edge" />
          </svg>
          <p className="nb-lg" aria-hidden="true">{STEPS.map((s) => <span key={s.c}><i className={s.c} />{s.label}</span>)}</p>
        </div>
        <div className="nb-side">
          <h3>{t("Okresy s týmem")}</h3>
          <ul className="nb-rows">
            {c.zeme.map((z) => (
              <li key={z.kod}><span className="fl">{z.kod}</span><span className="bar"><i style={{ width: `${Math.min(100, (100 * z.okresy) / z.celkem)}%` }} /></span><b>{z.okresy}</b><span className="m">{t("z {n}", { n: z.celkem })}</span></li>
            ))}
          </ul>
          {c.top.length > 0 && (
            <>
              <h3>{t("Nejvíc týmů")}</h3>
              <ol className="nb-top5">{c.top.slice(0, 5).map((r, i) => <li key={r.okres + r.kod}><span className="m">{i + 1}.</span><span>{r.okres}</span><span className="m">{r.kod}</span><b>{r.tymy}</b></li>)}</ol>
            </>
          )}
          {!!c.bez_okresu && <p className="nb-note"><span className="dot" aria-hidden="true" />{tn(c.bez_okresu, "{n} týmů bez okresu", { n: fmt(c.bez_okresu) })}</p>}
        </div>
      </div>
    </Panel>
  );
}

function Negotiations({ b }: { b: Board }) {
  const d = b.domluvy!;
  const w8 = d.tydny.slice(-8);
  const last4 = d.tydny.slice(-4);
  const rate = last4.reduce((s, w) => s + w.zadosti, 0) ? Math.round((100 * last4.reduce((s, w) => s + w.domluveno, 0)) / last4.reduce((s, w) => s + w.zadosti, 0)) : null;
  const mx = Math.max(...w8.map((w) => w.zadosti), 1);
  const W = 420, H = 120, bw = W / Math.max(1, w8.length), h = (v: number) => (v / mx) * (H - 30);
  return (
    <Panel id="nb-dom" title={t("Domluvy")} className="nb-dom" aside={rate !== null ? t("{rate} domluveno za 4 týdny", { rate: `${rate}${NB}%` }) : undefined}>
      <div className="nb-strip nb-states">
        <div className="w"><b><i className="sh w" aria-hidden="true" />{fmt(d.ceka)}</b><span>{t("čeká na odpověď")}</span></div>
        <div className="ok"><b><i className="sh ok" aria-hidden="true" />{fmt(d.domluveno)}</b><span>{t("domluveno")}</span></div>
        <div><b><i className="sh no" aria-hidden="true" />{fmt(d.odmitnuto)}</b><span>{t("odmítnuto")}</span></div>
        <div><b><i className="sh wd" aria-hidden="true">○</i>{fmt(d.stazeno)}</b><span>{t("staženo")}</span></div>
      </div>
      <p className="nb-cap">{t("celkem · po týdnech: domluveno / žádosti")} · <i className="key" aria-hidden="true" />{t("odmítnuto + staženo")}</p>
      <svg className="nb-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Po týdnech: {list}", { list: w8.map((w) => t("{date} {a} z {b}", { date: dm(w.od), a: w.domluveno, b: w.zadosti })).join(", ") })}>
        <rect x={Math.max(0, w8.length - 4) * bw} y="0" width={Math.min(4, w8.length) * bw} height={H - 28} className="recent" />
        {w8.map((w, i) => {
          const x = i * bw + 5, rest = Math.max(0, w.zadosti - w.domluveno - w.ceka);
          let y0 = H - 28;
          const seg = (v: number, cls: string) => { const r = <rect key={cls} x={x} y={y0 - h(v)} width={bw - 10} height={h(v)} className={cls} />; y0 -= h(v); return r; };
          return (
            <g key={w.od}>
              {seg(w.domluveno, "b1")}{seg(w.ceka, "bw")}{seg(rest, "b2")}
              <text x={i * bw + bw / 2} y={H - 15} className="ax axb" textAnchor="middle">{w.domluveno}/{w.zadosti}</text>
              <text x={i * bw + bw / 2} y={H - 3} className="ax" textAnchor="middle">{dm(w.od)}</text>
            </g>
          );
        })}
      </svg>
    </Panel>
  );
}

function Growth({ b, onMore }: { b: Board; onMore?: () => void }) {
  const days = b.rust!.dny.slice(-31);
  const tm = days.map((d) => d.tymy), c = days.map((d) => d.treneri);
  const hi = Math.max(...tm, ...c, 1) * 1.1;
  const W = 440, H = 150, x = (i: number) => 4 + (i * (W - 60)) / Math.max(1, days.length - 1), y = (v: number) => H - 16 - (v / hi) * (H - 24);
  const path = (v: number[]) => v.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join(" ");
  const grid = [500, 1000, 1500, 2000, 3000, 5000].filter((g) => g < hi).slice(-3);
  const last = days.length - 1;
  return (
    <Panel id="nb-cum" title={t("Růst · {n} dní", { n: days.length - 1 })} className="nb-cum"
           aside={<button type="button" className="nb-more" onClick={onMore} disabled={!onMore}><i className="l1" />{t("týmy {n}", { n: pm(tm[last] - tm[0]) })} <i className="l3" />{t("trenéři {n}", { n: pm(c[last] - c[0]) })} <IconRight size={13} /></button>}>
      <svg className="nb-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Týmy s trenérem {teams}, trenéři {coaches}", { teams: tm[last], coaches: c[last] })}>
        {grid.map((g) => <g key={g}><line x1="4" x2={W - 56} y1={y(g)} y2={y(g)} className="grid" /><text x="4" y={y(g) - 3} className="ax">{fmt(g)}</text></g>)}
        <path d={path(tm)} className="line" />
        <path d={path(c)} className="line2" />
        <circle cx={x(last)} cy={y(tm[last])} r="3.5" className="dot" /><text x={x(last) + 7} y={y(tm[last]) + 4} className="end">{fmt(tm[last])}</text>
        <circle cx={x(last)} cy={y(c[last])} r="3.5" className="dot2" /><text x={x(last) + 7} y={y(c[last]) + 8} className="end2">{fmt(c[last])}</text>
        {[0, Math.floor(last / 2), last].map((i) => <text key={i} x={x(i)} y={H - 3} className="ax" textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}>{dm(days[i].den)}</text>)}
      </svg>
    </Panel>
  );
}

function Pages({ b }: { b: Board }) {
  const s = b.stranky!;
  const mx = Math.max(...s.radky.map((r) => r.lide), 1);
  return (
    <Panel id="nb-top" title={t("Stránky")} className="nb-top" aside={t("lidé · 7 dní · web")}>
      <ul className="nb-pages">
        {s.radky.map((r) => (
          <li key={r.nazev}><span>{r.nazev}</span><span className="bar"><i style={{ width: `${(100 * r.lide) / mx}%` }} /></span><b>{fmt(r.lide)}</b><span className="m">{s.celkem ? Math.round((100 * r.lide) / s.celkem) : 0}{NB}%</span></li>
        ))}
      </ul>
    </Panel>
  );
}
