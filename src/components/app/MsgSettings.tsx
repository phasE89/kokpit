"use client";
/**
 * The project's work settings next to every place Martin writes to a session (Zprávy, an item's thread, a decision's
 * answer, an idea's Udělat, Projít, a task for Claude): two small chips side by
 * side — **model** ("Kdo to udělá": Auto, Sonnet, Opus, Fable) and **effort** (Claude Code's own words: auto, low,
 * medium, high, xhigh, max). Both show what applies; at Auto the chip says its own name ("Model", "Effort"). A lasting state of the project kept on the
 * server (src/lib/msgsettings.ts, migration 013): a switch applies on every device and to all further work until
 * switched back; the board asks for it every 15 s while visible. Each chip opens its own menu (WAI-ARIA menu button,
 * radio items, closes on a pick): a sheet from the bottom on a phone, a popover above the chip on a computer — both in
 * the top layer (Popover API), so they work inside the detail dialog too. docs/vzhled.md "Nastavení práce".
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { EFFORTS, EFFORT_INFO, MODELS, MODEL_INFO, MODEL_NOTE, type EffortId, type ModelId, type MsgSettings } from "@/lib/msgsettings";
import { IconChevron } from "../Icons";
import { useBoard } from "./state";
import { t } from "@/lib/i18n";

/** The project's work settings as they apply now and the switch (server state, all devices). */
export function useMsgSettings(pid: string) {
  const { work, setWork } = useBoard();
  const w = work(pid);
  const settings: MsgSettings = { model: w.model, effort: w.effort };
  const set = useCallback((s: MsgSettings) => { void setWork(pid, s); }, [pid, setWork]);
  return { settings, set };
}

type MChoice = ModelId | "auto";
type EChoice = EffortId | "auto";
const M_CHOICES: MChoice[] = ["auto", ...MODELS];
const E_CHOICES: EChoice[] = ["auto", ...EFFORTS];

const hasPopover = () => typeof HTMLElement !== "undefined" && "togglePopover" in HTMLElement.prototype;
/** Phone: the menu is a sheet from the bottom — the same query as `.ms-menu` in globals.css. */
const SHEET = "(max-width: 640px)";

/**
 * The mark of a model as a shape — one dot, two dots, a diamond; Auto a ring. Drawn (not font glyphs), so all four
 * sit on one optical axis. Hidden from screen readers — the name says it.
 */
export function Mark({ m, size = 12 }: { m: MChoice; size?: number }) {
  const w = Math.round((size * 20) / 12);
  return (
    <svg className={`ms-mark m-${m}`} width={w} height={size} viewBox="0 0 20 12" aria-hidden="true" focusable="false">
      {m === "auto" && <circle cx="10" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6" />}
      {m === "sonnet" && <circle cx="10" cy="6" r="3" fill="currentColor" />}
      {m === "opus" && <><circle cx="6" cy="6" r="3" fill="currentColor" /><circle cx="14" cy="6" r="3" fill="currentColor" /></>}
      {m === "fable" && <path d="M10 0.6 15.4 6 10 11.4 4.6 6Z" fill="currentColor" />}
    </svg>
  );
}

/** The effort as signal bars (1–5 filled of 5) — a different shape family than the model's dots; auto all dim. */
export function Bars({ e, size = 12 }: { e: EChoice; size?: number }) {
  if (e === "auto") return <Mark m="auto" size={size} />; // one sign for "automatic" in both chips (five dim bars read as "no signal")
  const n = EFFORT_INFO[e].bars;
  const w = Math.round((size * 19) / 14);
  return (
    <svg className={`ms-bars e-${e}`} width={w} height={size} viewBox="0 0 19 14" aria-hidden="true" focusable="false">
      {[4, 6.5, 9, 11.5, 14].map((h, i) => (
        <rect key={i} className={i < n ? undefined : "off"} x={i * 4} y={14 - h} width="2.4" height={h} rx="0.7" fill="currentColor" />
      ))}
    </svg>
  );
}

/** The trigger's popover: top layer, placed above the trigger on a computer, a sheet on a phone; React follows it. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const [native, setNative] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const wasTyping = useRef<HTMLElement | null>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- feature check after hydration (the server has no DOM)
  useEffect(() => setNative(hasPopover()), []);

  const place = useCallback(() => {
    const el = menu.current, b = btn.current;
    if (!el || !b) return;
    if (window.matchMedia(SHEET).matches) { el.style.left = ""; el.style.top = ""; return; }
    const r = b.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const top = r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(r.bottom + 8, window.innerHeight - h - 8);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }, []);

  const focusChecked = useCallback(() => {
    const list = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? []);
    (list.find((x) => x.getAttribute("aria-checked") === "true") ?? list[0])?.focus();
  }, []);

  useEffect(() => {
    const el = menu.current;
    if (!el || !native) return;
    const onToggle = (ev: Event) => {
      const opened = (ev as ToggleEvent).newState === "open";
      setOpen(opened);
      if (opened) { place(); focusChecked(); }
      else if (el.contains(document.activeElement)) btn.current?.focus();
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, [native, place, focusChecked]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => place();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, place]);

  // without the Popover API (old browser): plain toggle, a tap outside closes
  useEffect(() => {
    if (!open || native) return;
    requestAnimationFrame(() => { place(); focusChecked(); });
    const onDown = (ev: PointerEvent) => {
      if (!menu.current?.contains(ev.target as Node) && !btn.current?.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, native, place, focusChecked]);

  const show = () => { if (native) menu.current?.showPopover(); else setOpen(true); };
  const close = (refocus: "field" | "button" | null) => {
    if (native) { try { menu.current?.hidePopover(); } catch { /* not shown */ } }
    setOpen(false);
    if (refocus === "field" && wasTyping.current) wasTyping.current.focus();
    else if (refocus) btn.current?.focus();
  };

  /** Menu keys (WAI-ARIA menu): arrows, Home/End move; Enter/Space pick (a click); Esc closes; Tab leaves. */
  const onMenuKey = (ev: React.KeyboardEvent) => {
    ev.stopPropagation(); // the menu's keys are its own (Projít answers on 1/2/3, the detail closes on Esc)
    const list = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>(".ms-info, [role=menuitemradio]") ?? []);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (j: number) => { ev.preventDefault(); list[(j + list.length) % list.length]?.focus(); };
    if (ev.key === "ArrowDown") go(i + 1);
    else if (ev.key === "ArrowUp") go(i - 1);
    else if (ev.key === "Home") go(0);
    else if (ev.key === "End") go(list.length - 1);
    else if (ev.key === "Escape") { ev.preventDefault(); close("button"); }
    else if (ev.key === "Tab") close(null);
  };

  const triggerProps = (id: string, field?: React.RefObject<HTMLElement | null>) => ({
    ref: btn,
    "aria-haspopup": "menu" as const,
    "aria-expanded": open,
    "aria-controls": id,
    ...(native ? { popoverTarget: id } : { onClick: () => setOpen((o) => !o) }),
    onPointerDown: () => { wasTyping.current = field?.current && document.activeElement === field.current ? field.current : null; },
    onKeyDown: (ev: React.KeyboardEvent) => {
      if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && !open) { ev.preventDefault(); wasTyping.current = null; show(); }
    },
  });
  const menuProps = (id: string, label: string) => ({
    ref: menu, id, role: "menu" as const, "aria-label": label, onKeyDown: onMenuKey,
    ...(native ? { popover: "auto" as const } : { hidden: !open, "data-fallback": "" }),
  });
  return { triggerProps, menuProps, close, place };
}

type ChipProps = { value: MsgSettings; onChange: (s: MsgSettings) => void; field?: React.RefObject<HTMLElement | null>; compact?: boolean; className?: string; disabled?: boolean };

/** The model chip: "Auto ▾", "●● Opus ▾" (compact: only the mark); its menu "Kdo to udělá" with one "i" sentence. */
export function ModelButton({ value, onChange, field, compact, className, disabled }: ChipProps) {
  const p = usePopover();
  const id = useId();
  const [note, setNote] = useState(false);
  const m = value.model;
  const { place } = p;
  // the sentence under "i" makes the menu taller: place it again, so it never covers its chip
  useEffect(() => { place(); }, [note, place]);
  const label = `Model: ${m ? MODEL_INFO[m].label : "Auto"}`;
  return (
    <>
      <button type="button" className={`ms-btn ms-model${m ? " on" : ""}${compact ? " compact" : ""}${className ? ` ${className}` : ""}`}
              disabled={disabled} aria-label={label} title={label} data-model={m ?? "auto"} {...p.triggerProps(id, field)}>
        {/* Auto: the control's own name, quiet (zakladatel: "místo auto auto pojďme psát model a effort") */}
        {m ? <><Mark m={m} />{!compact && <span className="ms-name">{MODEL_INFO[m].label}</span>}</>
          : compact ? <Mark m="auto" /> : <span className="ms-name ms-ph">Model</span>}
        <IconChevron size={13} />
      </button>
      <div className="ms-menu" {...p.menuProps(id, t("Kdo to udělá"))}>
        <span className="ms-grip" aria-hidden="true" />
        <div className="ms-head">
          <p className="ms-group">{t("Kdo to udělá")}</p>
          <button type="button" className="ms-info" aria-expanded={note} aria-controls={`${id}-i`} aria-label={t("Co to znamená")}
                  onClick={() => setNote((v) => !v)}>i</button>
        </div>
        <p className="ms-note" id={`${id}-i`} hidden={!note}>{t(MODEL_NOTE)}</p>
        {M_CHOICES.map((c) => {
          const info = MODEL_INFO[c];
          const on = (m ?? "auto") === c;
          return (
            <button key={c} type="button" role="menuitemradio" aria-checked={on} tabIndex={-1} className={`ms-item${on ? " on" : ""}`}
                    data-choice={c} onClick={() => { onChange({ ...value, model: c === "auto" ? null : c }); p.close("field"); }}>
              <span className="ms-ic" aria-hidden="true"><Mark m={c} size={14} /></span>
              <span className="ms-txt"><b>{info.label}</b><span>{t(info.hint)}</span></span>
              <span className="ms-check" aria-hidden="true">{on ? "✓" : ""}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** The effort chip: "▮▮▯ high ▾" (compact: only the bars); its menu "Effort" with Claude Code's six words. */
export function EffortButton({ value, onChange, field, compact, className, disabled }: ChipProps) {
  const p = usePopover();
  const id = useId();
  const e = value.effort;
  const label = `Effort: ${e ?? "auto"}`;
  return (
    <>
      <button type="button" className={`ms-btn ms-effort${e ? " on" : ""}${compact ? " compact" : ""}${className ? ` ${className}` : ""}`}
              disabled={disabled} aria-label={label} title={label} data-effort={e ?? "auto"} {...p.triggerProps(id, field)}>
        {e ? <><Bars e={e} />{!compact && <span className="ms-name">{e}</span>}</>
          : compact ? <Bars e="auto" /> : <span className="ms-name ms-ph" lang="en">Effort</span>}
        <IconChevron size={13} />
      </button>
      <div className="ms-menu ms-menu-effort" {...p.menuProps(id, "Effort")}>
        <span className="ms-grip" aria-hidden="true" />
        <div className="ms-head"><p className="ms-group" lang="en">Effort</p></div>
        {E_CHOICES.map((c) => {
          const on = (e ?? "auto") === c;
          return (
            <button key={c} type="button" role="menuitemradio" aria-checked={on} tabIndex={-1} className={`ms-item ms-item-e${on ? " on" : ""}`}
                    data-choice={c} lang="en" onClick={() => { onChange({ ...value, effort: c === "auto" ? null : c }); p.close("field"); }}>
              <span className="ms-ic" aria-hidden="true"><Bars e={c} size={14} /></span>
              <span className="ms-txt"><b>{EFFORT_INFO[c].label}</b></span>
              <span className="ms-check" aria-hidden="true">{on ? "✓" : ""}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Both chips side by side, controlled (a task's own settings in its editor, or the project's). */
export function SettingsPair({ value, onChange, field, compact, className, disabled }: ChipProps) {
  return (
    <span className={`ms-pair${className ? ` ${className}` : ""}`} role="group" aria-label={t("Model a effort")}>
      <ModelButton value={value} onChange={onChange} field={field} compact={compact} disabled={disabled} />
      <EffortButton value={value} onChange={onChange} field={field} compact={compact} disabled={disabled} />
    </span>
  );
}

/** The project's chips (server state): the common case next to a field. */
export function ProjectMsgSettings({ pid, field, compact, className, disabled }: { pid: string; field?: React.RefObject<HTMLElement | null>; compact?: boolean; className?: string; disabled?: boolean }) {
  const { settings, set } = useMsgSettings(pid);
  const { errors } = useBoard();
  const err = errors[`work-${pid}`];
  return (
    <>
      <SettingsPair value={settings} onChange={set} field={field} compact={compact} className={className} disabled={disabled} />
      {err && <span className="err ms-err" role="alert">{err}</span>}
    </>
  );
}

/** The small label of a sent message, an answer or a task: what was set when it went ("●● Opus · high"); nothing for Auto · auto. */
export function SettingsTag({ model, effort, className }: { model: ModelId | null | undefined; effort: EffortId | null | undefined; className?: string }) {
  if (!model && !effort) return null;
  const text = `Model ${model ? MODEL_INFO[model].label : "Auto"}, effort ${effort ?? "auto"}`;
  return (
    <span className={`ms-tag${className ? ` ${className}` : ""}`} title={text}>
      <span className="sr-only">{text}</span>
      {model && <span className="ms-tagp" aria-hidden="true"><Mark m={model} size={9} />{MODEL_INFO[model].label}</span>}
      {model && effort && <span aria-hidden="true">·</span>}
      {effort && <span className="ms-tagp" aria-hidden="true" lang="en"><Bars e={effort} size={9} />{effort}</span>}
    </span>
  );
}
