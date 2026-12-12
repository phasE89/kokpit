/**
 * The project's work settings ("nastavení práce"): which model the session should hand work to and with which effort.
 * A lasting state of the project kept on the server (projects.work_*, migration 013): what Martin picks applies on every
 * device and to all further messages, answers and tasks until he switches it back. Each message / answer / task also
 * stores the value valid when it was sent (items.model, items.effort — migrations 011, 012).
 * Auto (null) = the orchestrator decides. A session never writes these (API refuses them, the database guard too); the
 * running main session itself is switched only by Martin in its terminal (/model, /effort).
 */

import { t, tk } from "./i18n.ts";

export const MODELS = ["sonnet", "opus", "fable"] as const;
export type ModelId = (typeof MODELS)[number];

/** The `effort` levels of a Claude Code helper, by their Claude Code names (no translation — zakladatel 4. 12. 2026). */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortId = (typeof EFFORTS)[number];

export type MsgSettings = { model: ModelId | null; effort: EffortId | null };
export const DEFAULT_SETTINGS: MsgSettings = { model: null, effort: null };
/** The project's settings with the time of the last change (null = never changed). */
export type WorkSettings = MsgSettings & { at: string | null };

/** Name, short hint and the mark (shape, never colour alone): ● drobnosti, ●● běžná práce, ◆ nejtěžší věci. */
export const MODEL_INFO: Record<ModelId | "auto", { label: string; hint: string; mark: string }> = {
  auto: { label: "Auto", hint: tk("Vybere Claude"), mark: "" },
  sonnet: { label: "Sonnet", hint: tk("Drobnosti"), mark: "●" },
  opus: { label: "Opus", hint: tk("Běžná práce"), mark: "●●" },
  fable: { label: "Fable", hint: tk("Nejtěžší věci"), mark: "◆" },
};

/** Claude Code's own name and the number of filled signal bars (of five) — a different shape family than the dots. */
export const EFFORT_INFO: Record<EffortId | "auto", { label: string; bars: number }> = {
  auto: { label: "auto", bars: 0 },
  low: { label: "low", bars: 1 },
  medium: { label: "medium", bars: 2 },
  high: { label: "high", bars: 3 },
  xhigh: { label: "xhigh", bars: 4 },
  max: { label: "max", bars: 5 },
};

/** One sentence under "i" in the model menu (zakladatel's wording via the orchestrator, 4. 12. 2026). */
export const MODEL_NOTE = tk("Platí pro práci, kterou Claude zadává. Hlavní relaci přepneš v terminálu příkazem /model.");

export const isModel = (v: unknown): v is ModelId => typeof v === "string" && (MODELS as readonly string[]).includes(v);
export const isEffort = (v: unknown): v is EffortId => typeof v === "string" && (EFFORTS as readonly string[]).includes(v);

const auto = (raw: unknown) => raw === undefined || raw === null || raw === "" || raw === "auto";

/**
 * Server side: the model from a request. Missing, null, "" and "auto" = Auto (null); one of MODELS = that model;
 * anything else is refused (`{ error }`), never silently turned into Auto.
 */
export function parseModel(raw: unknown): { model: ModelId | null; error: string | null } {
  if (auto(raw)) return { model: null, error: null };
  if (isModel(raw)) return { model: raw, error: null };
  return { model: null, error: t("Model: jen Auto, Sonnet, Opus nebo Fable.") };
}

/** Server side: the effort, same rules (low, medium, high, xhigh, max). */
export function parseEffort(raw: unknown): { effort: EffortId | null; error: string | null } {
  if (auto(raw)) return { effort: null, error: null };
  if (isEffort(raw)) return { effort: raw, error: null };
  return { effort: null, error: t("Effort: jen auto, low, medium, high, xhigh nebo max.") };
}

/** Settings as a server action receives them (`{ model?, effort? }`); unknown keys are refused too. */
export function parseSettings(raw: unknown): { settings: MsgSettings; error: string | null } {
  if (raw === undefined || raw === null) return { settings: DEFAULT_SETTINGS, error: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { settings: DEFAULT_SETTINGS, error: t("Nastavení není v pořádku.") };
  const extra = Object.keys(raw).filter((k) => k !== "model" && k !== "effort");
  if (extra.length) return { settings: DEFAULT_SETTINGS, error: t("Nastavení není v pořádku.") };
  const m = parseModel((raw as { model?: unknown }).model);
  if (m.error) return { settings: DEFAULT_SETTINGS, error: m.error };
  const e = parseEffort((raw as { effort?: unknown }).effort);
  if (e.error) return { settings: DEFAULT_SETTINGS, error: e.error };
  return { settings: { model: m.model, effort: e.effort }, error: null };
}

/** The newer of two states of a project's settings (a poll must not undo a change made here a moment ago). */
export function newerWork(a: WorkSettings, b: WorkSettings): WorkSettings {
  if (!a.at) return b.at ? b : a;
  if (!b.at) return a;
  return Date.parse(b.at) > Date.parse(a.at) ? b : a;
}

/** Short text ("●● Opus · high"); null when both are Auto. `full`: always both, Auto included ("Auto · auto"). */
export function settingsText(model: ModelId | null | undefined, effort: EffortId | null | undefined, full = false): string | null {
  const m = model ? `${MODEL_INFO[model].mark} ${MODEL_INFO[model].label}` : full ? "Auto" : null;
  const e = effort ? EFFORT_INFO[effort].label : full ? "auto" : null;
  const parts = [m, e].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** The model alone ("●● Opus"); null for Auto. */
export const modelTag = (m: ModelId | null | undefined): string | null => settingsText(m, null);
