"use client";
/**
 * Claude plan usage in the left panel (above Nastavení), in the folded strip (two small vertical bars — the same markup,
 * CSS under `[data-rail="sbaleny"]`, the words in the native tooltip: the strip clips anything wider) and on a phone in
 * the drawer (the same panel). Two thin meters "5 h · 42 %" and "týden · 61 %"; from 80 % amber, from 95 % red; under
 * them which account (its e-mail, else "účet 2") and, older than 20 minutes, "před 35 min"; nothing when no figure came
 * yet. A click / tap / Enter opens the detail, claude.ai's usage page in small: one row per limit (5 h, the week for all
 * models, the week per model), when each starts again, when it was measured and the account. On a computer a popover in
 * the top layer (never clipped by the panel; Esc, a click outside or leaving it by Tab close it), on a phone it unfolds
 * in place (`docs/vzhled.md` „Spotřeba Claude“).
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { useBoard } from "./state";
import { otherView, usageTable, usageView, type OtherLine, type TableCell, type UsageLine, type UsageRow } from "@/lib/usage";
import { t } from "@/lib/i18n";
import { IconChevron } from "../Icons";

const hasPopover = () => typeof HTMLElement !== "undefined" && "togglePopover" in HTMLElement.prototype;
/** A computer: the detail is a popover; narrower (the phone's drawer) it unfolds in place — the rail's own breakpoint. */
const WIDE = "(min-width: 1024px)";

export function UsageMeter({ where, folded = false }: { where: "rail" | "sheet" | "status"; folded?: boolean }) {
  const { usage, now } = useBoard();
  const [open, setOpen] = useState(false);
  const [pop, setPop] = useState(false);
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const upd = () => { setPop(mq.matches && hasPopover()); setOpen(false); };
    upd();
    mq.addEventListener("change", upd);
    return () => mq.removeEventListener("change", upd);
  }, []);

  /** Popover: above the meter in the open panel (left edges aligned), beside the strip when folded; kept on screen. */
  const place = useCallback(() => {
    const el = box.current, b = btn.current;
    if (!el || !b) return;
    const r = b.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = r.left, top = r.top - h - 6;
    if (folded) {
      left = (b.closest(".rail")?.getBoundingClientRect().right ?? r.right) + 8;
      top = r.bottom - h;
    } else if (top < 8) top = r.bottom + 6;
    el.style.left = `${Math.round(Math.max(8, Math.min(left, window.innerWidth - w - 8)))}px`;
    el.style.top = `${Math.round(Math.max(8, Math.min(top, window.innerHeight - h - 8)))}px`;
  }, [folded]);

  useEffect(() => {
    const el = box.current;
    if (!el || !pop) return;
    const onToggle = (ev: Event) => {
      const opened = (ev as ToggleEvent).newState === "open";
      setOpen(opened);
      if (opened) place();
      else if (el.contains(document.activeElement)) btn.current?.focus();
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, [pop, place]);

  useEffect(() => {
    if (!open) return;
    if (pop) {
      window.addEventListener("resize", place);
      return () => window.removeEventListener("resize", place);
    }
    // unfolded in place (phone): a tap anywhere else folds it
    const onDown = (ev: PointerEvent) => { if (!wrap.current?.contains(ev.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, pop, place]);

  // the folded strip and the open panel place it differently: place again when the panel folds while it is open
  useEffect(() => { if (open && pop) place(); }, [folded, open, pop, place]);

  const close = (refocus: boolean) => {
    if (pop) { try { box.current?.hidePopover(); } catch { /* not shown */ } }
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  /** Focus left the button and the detail (Tab away): the detail closes. */
  const onBlur = (ev: React.FocusEvent) => {
    const to = ev.relatedTarget as Node | null;
    if (!open || (to && (btn.current?.contains(to) || box.current?.contains(to)))) return;
    close(false);
  };
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key !== "Escape" || !open) return;
    ev.preventDefault();
    ev.stopPropagation(); // Esc folds the detail, not the drawer around it
    close(true);
  };

  if (!usage) return null;
  const v = usageView(usage, now);
  // Codex / Gemini CLI under Claude, each with its name over its bars (owner 21. 12. 2026); without them the meter
  // stays as it was, with no name
  const others = (usage.others ?? []).map((o) => otherView(o, now)).filter((o) => o.lines.length);
  // any combination of tools: Claude alone keeps its two lines; anything else is the table
  if (!v.lines.length && !others.length) return null;
  const named = others.length > 0;
  const note = [v.account, v.ago].filter(Boolean).join(" · ");
  const said = (ls: (UsageLine | OtherLine)[]) => ls.map((l) => `${l.label} ${l.pct === null ? t("obnoveno") : `${l.pct} %`}`).join(", ");
  const label = [...(v.lines.length ? [`${t("Spotřeba Claude: {lines}", { lines: said(v.lines) })}${note ? ` · ${note}` : ""}`] : []),
    ...others.map((o) => `${o.name}: ${said(o.lines)}${o.ago ? ` · ${o.ago}` : ""}`)].join("; ");
  const title = [...(v.lines.length ? [v.title] : []), ...others.map((o) => o.title)].join("\n\n");
  const line = (l: UsageLine | OtherLine) => (
    <span key={l.key} className={`usage-line t-${l.tone}`} data-k={l.key}>
      {/* at 100 % the line says so plainly, with when it comes back (zakladatel 4. 12. 2026) */}
      <span className="usage-head">
        <span className="usage-txt">{l.label} · {l.pct === null ? "–" : l.pct >= 100 ? t("vyčerpáno") : `${l.pct} %`}</span>
        {/* until when the window counts, right above the bar (zakladatel 4. 12. 2026) */}
        {l.until && <span className="usage-until">{l.until}</span>}
      </span>
      {/* --n: the same figure without a unit, for looks that draw it as a gauge needle (rotate(calc(var(--n) * …))) */}
      <span className="usage-bar" aria-hidden style={{ "--fill": `${l.fill}%`, "--n": l.fill } as React.CSSProperties}><span /></span>
    </span>
  );
  const rowList = (rows: UsageRow[]) => (
    <ul className="ud-rows">
      {rows.map((r) => (
        <li key={r.key} className={`ud-row t-${r.tone}`} data-k={r.key}>
          <span className="ud-top"><span className="ud-label">{r.label}</span><span className="ud-val">{r.value}</span></span>
          <span className="usage-bar" aria-hidden style={{ "--fill": `${r.fill}%` } as React.CSSProperties}><span /></span>
          <span className="ud-reset">{r.reset ?? t("bez času obnovení")}</span>
        </li>
      ))}
    </ul>
  );
  const table = named ? usageTable(usage, now) : [];
  const tcell = (c: TableCell | null, stale: boolean, key: string) => c ? (
    <span key={key} className={`ut-cell t-${c.tone}${stale ? " stale" : ""}`}>
      <span className="ut-pct">{c.value}</span>
      {c.back && <span className="ut-back">{c.back}</span>}
    </span>
  ) : <span key={key} className="ut-cell none">–</span>;
  return (
    <div ref={wrap} className={`usage usage-${where}${v.stale && !named ? " stale" : ""}${open ? " open" : ""}${pop ? "" : " inline"}${named ? " named" : ""}`} onKeyDown={onKey}>
      <button ref={btn} type="button" className="usage-btn" aria-label={label} aria-expanded={open} aria-controls={id}
              title={(folded || named) && !open ? title : undefined} onBlur={onBlur}
              {...(pop ? { popoverTarget: id } : { onClick: () => setOpen((o) => !o) })}>
        {/* With other tools the meter is a small table (owner 21. 12. 2026: "not compact enough"; design GPT-6.3-Astra):
            columns "5 h" and "Týden" headed once, a row per tool, Antigravity's model groups indented under its name,
            Claude's account under its row; at 100 % the reset time stands where the bar was. Without other tools it
            stays as it was: two lines, the account (its e-mail, cut with … in the 264 px panel, else "účet 2" after a
            switch) and a small arrow — the meter opens (owner 8. 12. 2026). */}
        {named ? (
          <>
            <span className="ut">
              <span className="ut-h ut-first">{t("Využito")}<span className="usage-open" aria-hidden><IconChevron size={13} /></span></span>
              <span className="ut-h">5 h</span>
              <span className="ut-h">{t("týden")}</span>
              {table.map((r) => (
                <Fragment key={r.key}>
                  <span className={`ut-name${r.stale ? " stale" : ""}`} data-k={r.key}>{r.name}</span>
                  {tcell(r.five, r.stale, `${r.key}-5h`)}
                  {tcell(r.week, r.stale, `${r.key}-week`)}
                </Fragment>
              ))}
            </span>
            {/* the folded strip: one small bar per row, its highest window */}
            <span className="ut-strip" aria-hidden>
              {table.map((r) => (
                <span key={r.key} className={`ut-sbar t-${r.max >= 95 ? "bad" : r.max >= 80 ? "warn" : "ok"}${r.stale ? " stale" : ""}`} style={{ "--fill": `${Math.min(100, r.max)}%` } as React.CSSProperties}><span /></span>
              ))}
            </span>
          </>
        ) : (
          <>
            {v.lines.map(line)}
            <span className="usage-more">
              <span className="usage-note">
                {v.account && <span className="usage-acct">{v.account}</span>}
                {v.ago && <span className="usage-ago">{v.account ? ` · ${v.ago}` : v.ago}</span>}
              </span>
              <span className="usage-open" aria-hidden><IconChevron size={14} /></span>
            </span>
          </>
        )}
      </button>
      <div ref={box} id={id} className="usage-detail" role="group" aria-label={named ? t("Spotřeba AI — podrobnosti") : t("Spotřeba Claude — podrobnosti")} tabIndex={-1} onBlur={onBlur}
           {...(pop ? { popover: "auto" as const } : { hidden: !open })}>
        {v.rows.length > 0 && <section className={`ud-tool${v.stale && named ? " stale" : ""}`} data-tool="claude">
          <p className="ud-head">{named ? "Claude" : t("Spotřeba Claude")}</p>
          {rowList(v.rows)}
          <p className="ud-foot">
            <span className="ud-when">{v.measured}</span>
            {v.account && <span className="ud-acct" title={`${t("Účet Claude:")} ${v.account}`}><span className="sr-only">{t("Účet Claude:")} </span>{v.account}</span>}
          </p>
        </section>}
        {others.map((o) => (
          <section key={o.tool} className={`ud-tool${o.stale ? " stale" : ""}`} data-tool={o.tool}>
            <p className="ud-head">{o.name}{o.plan && <span className="ud-plan">{o.plan}</span>}</p>
            {rowList(o.rows)}
            {o.resetsFree > 0 && <p className="ud-free">↻ {t("{n}× obnovení limitu zdarma k dispozici", { n: o.resetsFree })}</p>}
            <p className="ud-foot"><span className="ud-when">{o.measured}</span></p>
          </section>
        ))}
      </div>
    </div>
  );
}
