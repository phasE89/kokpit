/**
 * Claude plan usage (the 5-hour and the weekly limit) shown in the left panel. Kokpit runs on Vercel and cannot see
 * the Claude account: `client/kokpit.py` measures it on Martin's computer and sends it (`POST /api/v1/usage`, any
 * project's token — the figure is shared by the whole Kokpit). Pure; unit tests in test/unit/usage.test.ts.
 */
import type { FieldError } from "./validate.ts";
import { NB, dayDiff, dayShort, dowShort, pragueDay, pragueTime } from "./time.ts";
import { getLang, t, tk, tn } from "./i18n.ts";

/** One limit as stored: percent used (the server's figure, may exceed 100) and when the window starts again. */
export type StoredBucket = { used_pct: number; resets_at: string | null };
/** One limit of the list Anthropic's usage answer carries (claude.ai's usage page shows the same): its `group`
 *  ("weekly", a 5-hour one, …), `label` = the model or surface it is scoped to (null = all models; untrusted plain text,
 *  rendered as text only), percent 0–100, reset, `active` as Anthropic marks it. */
export type StoredLimit = { group: string; label: string | null; used_pct: number; resets_at: string | null; active: boolean };
/** The row in `settings.claude_usage`. `account` is a short neutral fingerprint (never an e-mail); `accounts` the
 *  fingerprints seen so far, in order (so the page can say "účet 2" after Martin switched accounts). */
export type StoredUsage = {
  five_hour: StoredBucket | null;
  week: StoredBucket | null;
  account: string | null;
  /** E-mail of the signed-in Claude account — shown only to Martin at the usage meter, on his explicit wish (4. 12. 2026);
   *  stored only here, never copied into messages, items or logs. */
  email?: string | null;
  /** per-model / per-surface limits (absent from older clients and older stored figures) */
  limits?: StoredLimit[];
  /** when `limits` were measured — they outlive figures of older clients that send none (`LIMITS_KEEP_MIN`) */
  limits_at?: string;
  /** other AI tools' plan usage measured on the same computer (Codex, Gemini CLI), one per tool, each with its own time */
  others?: StoredOther[];
  source: UsageSource | null;
  measured_at: string;
  received_at: string;
  accounts: string[];
};
/** Other AI tools whose plan usage the watcher measures next to Claude's (owner 21. 12. 2026). */
export const OTHER_TOOLS = ["codex", "antigravity", "gemini"] as const;
export type OtherTool = (typeof OTHER_TOOLS)[number];
/** One window of another tool's plan: its length in minutes (300 = 5 h, 10080 = a week; null unknown), percent used,
 *  when it starts again, and the group of models it counts for when the tool has several ("Gemini", "Claude/GPT" in
 *  Antigravity; plain text, absent = the whole plan). */
export type StoredWindow = { minutes: number | null; used_pct: number; resets_at: string | null; group?: string };
/** Another tool's figure: `plan` its plan's name as the tool reports it ("prolite"), `resets_free` how many free full
 *  resets of the limit the account holds (Codex grants some), `measured_at` its own time. */
export type StoredOther = { tool: OtherTool; plan: string | null; windows: StoredWindow[]; resets_free?: number; measured_at: string };
export const OTHERS_WINDOWS_MAX = 4;
/** A tool's last figure stays shown this long after the watcher stopped sending it (then it goes). */
export const OTHERS_KEEP_H = 24;
const PLAN_RE = /^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,23}$/;
const GROUP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.+/-]{0,23}$/;

export const USAGE_SOURCES = ["usage", "statusline"] as const;
export type UsageSource = (typeof USAGE_SOURCES)[number];

/** What the page gets (no fingerprints): the account as its number among those seen. */
export type UsageBucket = { usedPct: number; resetsAt: string | null };
export type UsageLimit = UsageBucket & { group: string; label: string | null; active: boolean };
export type OtherWindow = { minutes: number | null; usedPct: number; resetsAt: string | null; group: string | null };
export type OtherUsage = { tool: OtherTool; plan: string | null; windows: OtherWindow[]; resetsFree: number; measuredAt: string };
export type ClaudeUsage = {
  fiveHour: UsageBucket | null;
  week: UsageBucket | null;
  /** 1-based number of the account among those seen; null = unknown. */
  account: number | null;
  accounts: number;
  measuredAt: string;
  /** the signed-in Claude account's e-mail (null = the client did not send it) */
  email: string | null;
  /** per-model / per-surface limits as sent (empty from older clients) */
  limits: UsageLimit[];
  /** other tools (Codex, Gemini CLI) in OTHER_TOOLS order */
  others: OtherUsage[];
};
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,189}\.[A-Za-z]{2,24}$/;

/** Older than this, the figure is greyed with "před N min". */
export const USAGE_STALE_MIN = 20;
/** At most this many account fingerprints are remembered. */
const ACCOUNTS_MAX = 4;
const ACCOUNT_RE = /^[0-9a-f]{8,16}$/;
/** At most this many per-model limits; a label at most this long (characters). */
export const LIMITS_MAX = 12;
export const LIMIT_LABEL_MAX = 40;
const GROUP_RE = /^[a-z0-9_]{1,24}$/;
/** Control, format, private-use characters and line breaks: never in a label. */
const UNPRINTABLE_RE = /[\p{C}\p{Zl}\p{Zp}]/u;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const instant = (v: unknown): number | null => (typeof v === "string" && ISO_RE.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);

function bucket(v: unknown, path: string, nowMs: number, errs: FieldError[]): StoredBucket | null | undefined {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) { errs.push({ path, message: t("musí být objekt {used_pct, resets_at}") }); return undefined; }
  for (const k of Object.keys(v)) if (k !== "used_pct" && k !== "resets_at") errs.push({ path: `${path}.${k}`, message: t("neznámé pole (used_pct, resets_at)") });
  const pct = v.used_pct;
  if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 1000) {
    errs.push({ path: `${path}.used_pct`, message: t("číslo 0–1000 (procenta)") });
    return undefined;
  }
  let resets: string | null = null;
  if (v.resets_at !== undefined && v.resets_at !== null) {
    const ts = instant(v.resets_at);
    // a window starts again within a week; a day back covers a figure measured just before its reset
    if (ts === null || ts < nowMs - 86_400_000 || ts > nowMs + 8 * 86_400_000) {
      errs.push({ path: `${path}.resets_at`, message: t("čas ISO 8601 (s časovým pásmem), nejvýš týden dopředu") });
      return undefined;
    }
    resets = new Date(ts).toISOString();
  }
  return { used_pct: Math.round(pct * 10) / 10, resets_at: resets };
}

function limitList(v: unknown, nowMs: number, errs: FieldError[]): StoredLimit[] | undefined {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) { errs.push({ path: "limits", message: t("seznam limitů [{group, label, used_pct, resets_at, active}]") }); return undefined; }
  if (v.length > LIMITS_MAX) { errs.push({ path: "limits", message: t("nejvýš {n} limitů", { n: LIMITS_MAX }) }); return undefined; }
  const out: StoredLimit[] = [];
  const n0 = errs.length;
  v.forEach((x, i) => {
    const path = `limits.${i}`;
    if (!isObj(x)) { errs.push({ path, message: t("musí být objekt {group, label, used_pct, resets_at, active}") }); return; }
    for (const k of Object.keys(x)) {
      if (!["group", "label", "used_pct", "resets_at", "active"].includes(k)) errs.push({ path: `${path}.${k}`, message: t("neznámé pole (group, label, used_pct, resets_at, active)") });
    }
    if (typeof x.group !== "string" || !GROUP_RE.test(x.group)) errs.push({ path: `${path}.group`, message: t("skupina limitu: 1–24 znaků a-z, 0-9, _") });
    let label: string | null = null;
    if (x.label !== undefined && x.label !== null) {
      const l = x.label;
      if (typeof l !== "string" || !l.trim() || l !== l.trim() || Array.from(l).length > LIMIT_LABEL_MAX || UNPRINTABLE_RE.test(l)) {
        errs.push({ path: `${path}.label`, message: t("název modelu: prostý text, 1–{n} znaků, null = všechny modely", { n: LIMIT_LABEL_MAX }) });
      } else label = l;
    }
    const pct = x.used_pct;
    if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 100) errs.push({ path: `${path}.used_pct`, message: t("číslo 0–100 (procenta)") });
    let resets: string | null = null;
    if (x.resets_at !== undefined && x.resets_at !== null) {
      const ts = instant(x.resets_at);
      if (ts === null || ts < nowMs - 86_400_000 || ts > nowMs + 35 * 86_400_000) errs.push({ path: `${path}.resets_at`, message: t("čas ISO 8601 (s časovým pásmem), nejvýš 35 dní dopředu") });
      else resets = new Date(ts).toISOString();
    }
    if (x.active !== undefined && typeof x.active !== "boolean") errs.push({ path: `${path}.active`, message: t("true nebo false") });
    if (errs.length === n0) out.push({ group: x.group as string, label, used_pct: Math.round((pct as number) * 10) / 10, resets_at: resets, active: x.active === true });
  });
  return errs.length === n0 ? out : undefined;
}

/** `others`: [{tool, plan?, windows: [{minutes, used_pct, resets_at}], resets_free?, measured_at}], each tool once. */
function otherList(v: unknown, nowMs: number, errs: FieldError[]): StoredOther[] | undefined {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > OTHER_TOOLS.length) { errs.push({ path: "others", message: t("seznam nejvýš {n} nástrojů [{tool, plan, windows, resets_free, measured_at}]", { n: OTHER_TOOLS.length }) }); return undefined; }
  const out: StoredOther[] = [];
  const n0 = errs.length;
  v.forEach((x, i) => {
    const path = `others.${i}`;
    if (!isObj(x)) { errs.push({ path, message: t("musí být objekt {tool, plan, windows, resets_free, measured_at}") }); return; }
    for (const k of Object.keys(x)) {
      if (!["tool", "plan", "windows", "resets_free", "measured_at"].includes(k)) errs.push({ path: `${path}.${k}`, message: t("neznámé pole (tool, plan, windows, resets_free, measured_at)") });
    }
    const n1 = errs.length;
    if (!OTHER_TOOLS.includes(x.tool as OtherTool) || out.some((o) => o.tool === x.tool)) errs.push({ path: `${path}.tool`, message: t("jedno z: {list}, každý jednou", { list: OTHER_TOOLS.join(", ") }) });
    let plan: string | null = null;
    if (x.plan !== undefined && x.plan !== null) {
      if (typeof x.plan !== "string" || !PLAN_RE.test(x.plan)) errs.push({ path: `${path}.plan`, message: t("název tarifu: 1–24 znaků písmen, číslic, mezer a _ . + -") });
      else plan = x.plan;
    }
    const ws: StoredWindow[] = [];
    if (!Array.isArray(x.windows) || x.windows.length < 1 || x.windows.length > OTHERS_WINDOWS_MAX) {
      errs.push({ path: `${path}.windows`, message: t("seznam 1–{n} oken [{minutes, used_pct, resets_at}]", { n: OTHERS_WINDOWS_MAX }) });
    } else x.windows.forEach((w, j) => {
      const wp = `${path}.windows.${j}`;
      if (!isObj(w)) { errs.push({ path: wp, message: t("musí být objekt {minutes, used_pct, resets_at}") }); return; }
      for (const k of Object.keys(w)) if (!["minutes", "used_pct", "resets_at", "group"].includes(k)) errs.push({ path: `${wp}.${k}`, message: t("neznámé pole (minutes, used_pct, resets_at, group)") });
      let group: string | undefined;
      if (w.group !== undefined && w.group !== null) {
        if (typeof w.group !== "string" || !GROUP_NAME_RE.test(w.group)) errs.push({ path: `${wp}.group`, message: t("skupina modelů: 1–24 znaků písmen, číslic, mezer a _ . + - /") });
        else group = w.group;
      }
      const min = w.minutes === undefined ? null : w.minutes;
      if (min !== null && (typeof min !== "number" || !Number.isInteger(min) || min < 1 || min > 60 * 24 * 31)) errs.push({ path: `${wp}.minutes`, message: t("délka okna v minutách: celé číslo 1–44640, null = neznámá") });
      const pct = w.used_pct;
      if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 1000) errs.push({ path: `${wp}.used_pct`, message: t("číslo 0–1000 (procenta)") });
      let resets: string | null = null;
      if (w.resets_at !== undefined && w.resets_at !== null) {
        const ts = instant(w.resets_at);
        if (ts === null || ts < nowMs - 86_400_000 || ts > nowMs + 35 * 86_400_000) errs.push({ path: `${wp}.resets_at`, message: t("čas ISO 8601 (s časovým pásmem), nejvýš 35 dní dopředu") });
        else resets = new Date(ts).toISOString();
      }
      if (typeof pct === "number" && Number.isFinite(pct)) ws.push({ minutes: typeof min === "number" ? min : null, used_pct: Math.round(pct * 10) / 10, resets_at: resets, ...(group ? { group } : {}) });
    });
    let free: number | undefined;
    if (x.resets_free !== undefined && x.resets_free !== null) {
      if (typeof x.resets_free !== "number" || !Number.isInteger(x.resets_free) || x.resets_free < 0 || x.resets_free > 99) errs.push({ path: `${path}.resets_free`, message: t("celé číslo 0–99") });
      else free = x.resets_free;
    }
    const at = instant(x.measured_at);
    if (at === null) errs.push({ path: `${path}.measured_at`, message: t("čas měření ISO 8601 s časovým pásmem") });
    else if (at > nowMs + 5 * 60_000 || at < nowMs - 2 * 86_400_000) errs.push({ path: `${path}.measured_at`, message: t("čas měření nejvýš 5 minut dopředu a 2 dny zpátky") });
    if (errs.length === n1 && at !== null) {
      out.push({ tool: x.tool as OtherTool, plan, windows: ws, ...(free !== undefined ? { resets_free: free } : {}), measured_at: new Date(Math.min(at, nowMs)).toISOString() });
    }
  });
  return errs.length === n0 ? out : undefined;
}

/**
 * Checks what the client sends: `{five_hour?, week?, limits?, others?, account?, email?, measured_at, source?}`, each limit
 * `{used_pct, resets_at}`; at least one limit. Unknown fields are refused (nothing else may ride along).
 * `measured_at` a little in the future (clock skew) is moved to now; older than two days is refused.
 */
export function validateUsage(raw: unknown, nowMs: number): { usage: Omit<StoredUsage, "received_at" | "accounts"> | null; errors: FieldError[] } {
  const errs: FieldError[] = [];
  if (!isObj(raw)) return { usage: null, errors: [{ path: "", message: t("tělo musí být objekt {five_hour, week, account, measured_at, source}") }] };
  for (const k of Object.keys(raw)) {
    if (!["five_hour", "week", "limits", "others", "account", "email", "measured_at", "source"].includes(k)) errs.push({ path: k, message: t("neznámé pole (five_hour, week, limits, others, account, email, measured_at, source)") });
  }
  const five = bucket(raw.five_hour, "five_hour", nowMs, errs);
  const week = bucket(raw.week, "week", nowMs, errs);
  const limits = limitList(raw.limits, nowMs, errs);
  const others = otherList(raw.others, nowMs, errs);
  // any combination of tools: Claude's figure, the others', or both (a computer without Claude sends only `others`)
  if (five === null && week === null && !others?.length) errs.push({ path: "", message: t("chybí five_hour i week") });
  let account: string | null = null;
  if (raw.account !== undefined && raw.account !== null) {
    if (typeof raw.account !== "string" || !ACCOUNT_RE.test(raw.account)) errs.push({ path: "account", message: t("krátký otisk účtu: 8–16 znaků 0-9a-f (nikdy e-mail)") });
    else account = raw.account;
  }
  let source: UsageSource | null = null;
  if (raw.source !== undefined && raw.source !== null) {
    if (!USAGE_SOURCES.includes(raw.source as UsageSource)) errs.push({ path: "source", message: t("jedno z: {list}", { list: USAGE_SOURCES.join(", ") }) });
    else source = raw.source as UsageSource;
  }
  const at = instant(raw.measured_at);
  if (at === null) errs.push({ path: "measured_at", message: t("čas měření ISO 8601 s časovým pásmem") });
  else if (at > nowMs + 5 * 60_000 || at < nowMs - 2 * 86_400_000) errs.push({ path: "measured_at", message: t("čas měření nejvýš 5 minut dopředu a 2 dny zpátky") });
  if (errs.length || five === undefined || week === undefined || limits === undefined || others === undefined || at === null) return { usage: null, errors: errs };
  let email: string | null = null;
  if (raw.email !== undefined && raw.email !== null) {
    if (typeof raw.email !== "string" || raw.email.length > 254 || !EMAIL_RE.test(raw.email)) errs.push({ path: "email", message: t("e-mail přihlášeného účtu Claude") });
    else email = raw.email;
  }
  if (errs.length) return { usage: null, errors: errs };
  return { usage: { five_hour: five, week, ...(limits.length ? { limits } : {}), ...(others.length ? { others } : {}), account, email, source, measured_at: new Date(Math.min(at, nowMs)).toISOString() }, errors: [] };
}

/** Remembered account fingerprints after a new figure (oldest first, the newest account kept). */
export function knownAccounts(prev: unknown, account: string | null): string[] {
  const list = Array.isArray(prev) ? prev.filter((a): a is string => typeof a === "string" && ACCOUNT_RE.test(a)) : [];
  if (!account || list.includes(account)) return list.slice(-ACCOUNTS_MAX);
  return [...list, account].slice(-ACCOUNTS_MAX);
}

/** The stored row → what the page gets (null when there is nothing usable). */
export function toClaudeUsage(raw: unknown): ClaudeUsage | null {
  if (!isObj(raw) || typeof raw.measured_at !== "string") return null;
  const b = (v: unknown): UsageBucket | null =>
    isObj(v) && typeof v.used_pct === "number" ? { usedPct: v.used_pct, resetsAt: typeof v.resets_at === "string" ? v.resets_at : null } : null;
  const fiveHour = b(raw.five_hour);
  const week = b(raw.week);
  const others = toOthers(raw.others);
  if (!fiveHour && !week && !others.length) return null;
  const accounts = knownAccounts(raw.accounts, null);
  const i = typeof raw.account === "string" ? accounts.indexOf(raw.account) : -1;
  const email = typeof raw.email === "string" && EMAIL_RE.test(raw.email) ? raw.email : null;
  const limits: UsageLimit[] = (Array.isArray(raw.limits) ? raw.limits : []).slice(0, LIMITS_MAX).flatMap((x): UsageLimit[] => {
    if (!isObj(x) || typeof x.group !== "string" || !GROUP_RE.test(x.group) || typeof x.used_pct !== "number" || !Number.isFinite(x.used_pct)) return [];
    const label = typeof x.label === "string" && x.label && !UNPRINTABLE_RE.test(x.label) ? Array.from(x.label).slice(0, LIMIT_LABEL_MAX).join("") : null;
    if (x.label !== null && x.label !== undefined && label === null) return [];
    return [{ group: x.group, label, usedPct: x.used_pct, resetsAt: typeof x.resets_at === "string" ? x.resets_at : null, active: x.active === true }];
  });
  return { fiveHour, week, account: i >= 0 ? i + 1 : null, accounts: accounts.length, measuredAt: raw.measured_at, email, limits, others };
}

/** The stored other tools → the page's, in OTHER_TOOLS order; anything of an unknown shape left out. */
export function toOthers(raw: unknown): OtherUsage[] {
  const list = Array.isArray(raw) ? raw : [];
  return OTHER_TOOLS.flatMap((tool): OtherUsage[] => {
    const x = list.find((o) => isObj(o) && o.tool === tool);
    if (!isObj(x) || typeof x.measured_at !== "string" || !Number.isFinite(Date.parse(x.measured_at)) || !Array.isArray(x.windows)) return [];
    const windows = x.windows.slice(0, OTHERS_WINDOWS_MAX).flatMap((w): OtherWindow[] =>
      isObj(w) && typeof w.used_pct === "number" && Number.isFinite(w.used_pct)
        ? [{ minutes: typeof w.minutes === "number" ? w.minutes : null, usedPct: w.used_pct, resetsAt: typeof w.resets_at === "string" ? w.resets_at : null,
            group: typeof w.group === "string" && GROUP_NAME_RE.test(w.group) ? w.group : null }]
        : []);
    if (!windows.length) return [];
    const plan = typeof x.plan === "string" && PLAN_RE.test(x.plan) ? x.plan : null;
    const resetsFree = typeof x.resets_free === "number" && Number.isInteger(x.resets_free) ? Math.max(0, Math.min(99, x.resets_free)) : 0;
    return [{ tool, plan, windows, resetsFree, measuredAt: x.measured_at }];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// How the page shows it
// ---------------------------------------------------------------------------------------------------------------

export type UsageTone = "ok" | "warn" | "bad";
/** From 80 % amber, from 95 % red. */
export const usageTone = (pct: number): UsageTone => (pct >= 95 ? "bad" : pct >= 80 ? "warn" : "ok");

const AT_DOW = [tk("v neděli"), tk("v pondělí"), tk("v úterý"), tk("ve středu"), tk("ve čtvrtek"), tk("v pátek"), tk("v sobotu")];
/** Every space of a short phrase non-breaking. */
const nb = (x: string) => x.replace(/ /g, NB);

/** When a limit starts again, Prague time: "v 1:30", "zítra v 1:30", "ve čtvrtek v 10:00", "čt 17. 12. v 10:00". */
export function resetText(iso: string, now: string): string {
  const today = pragueDay(now);
  const day = pragueDay(iso);
  const at = nb(t("v {time}", { time: pragueTime(iso) }));
  const d = dayDiff(today, day);
  if (d <= 0) return at;
  if (d === 1) return t("zítra {at}", { at });
  if (d <= 6) return `${t(AT_DOW[new Date(`${day}T12:00:00Z`).getUTCDay()])} ${at}`;
  return `${dayShort(day, today)} ${at}`;
}

/** Until when the window counts, short, above the bar on the right: "do 22:00", "do zítra 1:30", "do čt 10:00", "do 17. 12."
 *  (zakladatel 4. 12. 2026). */
export function untilText(iso: string, now: string): string {
  const today = pragueDay(now);
  const day = pragueDay(iso);
  const d = dayDiff(today, day);
  if (d <= 0) return nb(t("do {when}", { when: pragueTime(iso) }));
  if (d === 1) return t("do zítra {time}", { time: pragueTime(iso) });
  if (d <= 6) return t("do {when}", { when: `${dowShort(day)}${NB}${pragueTime(iso)}` });
  const x = new Date(`${day}T12:00:00Z`);
  const date = getLang() === "en"
    ? x.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/ /g, NB)
    : `${x.getUTCDate()}.${NB}${x.getUTCMonth() + 1}.`;
  return t("do {when}", { when: date });
}

export type UsageLine = {
  /** "do 22:00" while the window runs (null when it has no reset time or already started again) */
  until: string | null;
  key: "five_hour" | "week";
  /** "5 h", "týden" */
  label: string;
  /** Rounded percent; null = the window started again after the measurement (the new figure has not come yet). */
  pct: number | null;
  /** Width of the bar 0–100. */
  fill: number;
  tone: UsageTone;
  /** "obnoví se v 23:40", "obnovilo se v 23:40" */
  reset: string | null;
  /** Whole sentence for a tooltip. */
  title: string;
};

/** One row of the detail (claude.ai's usage page in small): "5 h", "Týden · všechny modely", "Týden · Fable". */
export type UsageRow = {
  key: string;
  label: string;
  /** Rounded percent; null = started again after the measurement. */
  pct: number | null;
  fill: number;
  tone: UsageTone;
  /** "42 %", "vyčerpáno", "–" */
  value: string;
  /** "obnoví se ve čtvrtek v 10:00", "obnovilo se v 23:40"; null without a reset time */
  reset: string | null;
};

export type UsageView = {
  lines: UsageLine[];
  /** Every limit for the detail: 5 h, the week for all models, then the per-model ones. */
  rows: UsageRow[];

  /** Older than USAGE_STALE_MIN minutes: greyed, with `ago`. */
  stale: boolean;
  /** "před 35 min" (only when stale), else null. */
  ago: string | null;
  /** Which account: its e-mail when the client sent it, else "účet 2" once more than one account was seen. */
  account: string | null;
  /** "Změřeno před 3 min" (the detail's footer) */
  measured: string;
  /** Tooltip of the whole block. */
  title: string;
};

function agoText(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 60) return nb(t("před {n} min", { n: min }));
  const h = Math.floor(min / 60);
  if (h < 48) return nb(t("před {n} h", { n: h }));
  return nb(tn(Math.floor(h / 24), "před {n} dnem|před {n} dny|před {n} dny"));
}

/** Which of the two windows a limit's group is ("weekly" → week, a 5-hour / session one → five_hour), else null. */
export function limitWindow(group: string): "five_hour" | "week" | null {
  if (/week|seven/.test(group)) return "week";
  if (/five|5h|session|hour/.test(group)) return "five_hour";
  return null;
}

export function usageView(u: ClaudeUsage, now: string): UsageView {
  const nowMs = Date.parse(now);
  const age = nowMs - Date.parse(u.measuredAt);
  const stale = !(age < USAGE_STALE_MIN * 60_000);
  const state = (b: UsageBucket) => {
    const rolled = !!b.resetsAt && Date.parse(b.resetsAt) <= nowMs;
    const pct = rolled ? null : Math.round(b.usedPct);
    const when = b.resetsAt ? resetText(b.resetsAt, now) : null;
    const reset = when === null ? null : rolled ? t("obnovilo se {when}", { when }) : t("obnoví se {when}", { when });
    const value = pct === null ? "–" : pct >= 100 ? t("vyčerpáno") : `${pct}${NB}%`;
    return { rolled, pct, reset, value, fill: pct === null ? 0 : Math.max(0, Math.min(100, pct)), tone: pct === null ? "ok" as const : usageTone(pct) };
  };
  const lines: UsageLine[] = [];
  const add = (key: UsageLine["key"], label: string, long: string, b: UsageBucket | null) => {
    if (!b) return;
    const { rolled, pct, reset, fill, tone } = state(b);
    const title = `${long}: ${pct === null ? t("obnovil se, nový údaj ještě nepřišel") : `${pct}${NB}%`}${reset && pct !== null ? ` · ${reset}` : ""}`;
    lines.push({ key, label, until: b.resetsAt && !rolled ? untilText(b.resetsAt, now) : null, pct, fill, tone, reset, title });
  };
  add("five_hour", "5 h", t("5hodinový limit"), u.fiveHour);
  add("week", t("týden"), t("Týdenní limit"), u.week);

  // the detail: each window's all-models row first (the top-level figure; a limit repeating it is left out), then
  // its per-model rows, then limits of any other group in the order they came
  const rows: UsageRow[] = [];
  const row = (key: string, label: string, b: UsageBucket) => {
    const { pct, fill, tone, value, reset } = state(b);
    rows.push({ key, label, pct, fill, tone, value, reset });
  };
  const all = t("všechny modely");
  const groupName = (g: string) => {
    const w = limitWindow(g);
    return w === "five_hour" ? "5 h" : w === "week" ? t("Týden") : g.replace(/_/g, " ");
  };
  const limits = u.limits ?? [];
  const top = { five_hour: u.fiveHour, week: u.week };
  for (const w of ["five_hour", "week"] as const) {
    const b = top[w];
    if (b) row(w, w === "five_hour" ? "5 h" : `${t("Týden")} · ${all}`, b);
    limits.forEach((l, i) => {
      if (limitWindow(l.group) !== w || (!l.label && b)) return;
      row(`l${i}`, `${groupName(l.group)} · ${l.label ?? all}`, l);
    });
  }
  limits.forEach((l, i) => { if (!limitWindow(l.group)) row(`l${i}`, `${groupName(l.group)} · ${l.label ?? all}`, l); });

  const account = u.email ?? (u.accounts > 1 && u.account ? t("účet {n}", { n: u.account }) : null);
  const when = agoText(age);
  const just = Math.floor(age / 60_000) <= 0 ? t("právě teď") : when;
  const measured = t("Claude · změřeno {when}", { when: just });
  const extra = rows.filter((r) => r.key.startsWith("l")).map((r) => `${r.label}: ${r.value}`);
  const title = [...lines.map((l) => l.title), ...extra, `${measured}${account ? ` · ${account}` : ""}`].join("\n");
  return { lines, rows, stale, ago: stale ? when : null, account, measured: t("Změřeno {when}", { when: just }), title };
}

// ---------------------------------------------------------------------------------------------------------------
// Other tools (Codex, Gemini CLI) under Claude in the same meter
// ---------------------------------------------------------------------------------------------------------------

/** How the page names each tool: Antigravity is "Gemini" — that is what the owner uses it for (owner 21. 12. 2026). */
export const OTHER_NAMES: Record<OtherTool, string> = { codex: "Codex", antigravity: "Gemini", gemini: "Gemini" };
/** The product a tool's figure comes from, where another group of models is counted ("Claude/GPT v Antigravity"). */
const TOOL_PRODUCT: Record<OtherTool, string> = { codex: "Codex", antigravity: "Antigravity", gemini: "Gemini CLI" };

/** A window's short name from its length: "5 h", "týden", "den", "3 h"; unknown → "limit". */
export function windowLabel(minutes: number | null): string {
  if (minutes === 10080) return t("týden");
  if (minutes === 1440) return t("den");
  if (minutes !== null && minutes % 1440 === 0) return tn(minutes / 1440, "{n} den|{n} dny|{n} dní");
  if (minutes !== null && minutes >= 60) return `${Math.round(minutes / 60)}${NB}h`;
  if (minutes !== null) return `${minutes}${NB}min`;
  return t("limit");
}
/** The same, long, for the detail and tooltips: "5hodinový limit", "Týdenní limit", "Denní limit". */
function windowLong(minutes: number | null): string {
  if (minutes === 300) return t("5hodinový limit");
  if (minutes === 10080) return t("Týdenní limit");
  if (minutes === 1440) return t("Denní limit");
  return `${t("Limit")} · ${windowLabel(minutes)}`;
}
/** A plan's name as the tool reports it, readable: "prolite" → "Pro Lite", "plus" → "Plus". */
export function planName(plan: string | null): string | null {
  if (!plan) return null;
  const known: Record<string, string> = { prolite: "Pro Lite", pro: "Pro", plus: "Plus", free: "Free", team: "Team", business: "Business", enterprise: "Enterprise", edu: "Edu" };
  return known[plan.toLowerCase()] ?? plan.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export type OtherLine = Omit<UsageLine, "key"> & { key: string; group: string | null; minutes: number | null };
export type OtherView = {
  tool: OtherTool;
  /** "Codex" */
  name: string;
  /** "Pro Lite" or null */
  plan: string | null;
  /** shortest window first, as in Claude's (5 h, then the week) */
  lines: OtherLine[];
  rows: UsageRow[];
  stale: boolean;
  ago: string | null;
  /** "Změřeno před 3 min" */
  measured: string;
  /** free full resets of the limit the account holds (Codex), 0 = none */
  resetsFree: number;
  title: string;
};

export function otherView(o: OtherUsage, now: string): OtherView {
  const nowMs = Date.parse(now);
  const age = nowMs - Date.parse(o.measuredAt);
  const stale = !(age < USAGE_STALE_MIN * 60_000);
  const name = OTHER_NAMES[o.tool];
  const lines: OtherLine[] = [];
  const rows: UsageRow[] = [];
  // only the tool's own group of models (Gemini in Antigravity) when it has one: Claude and GPT counted inside
  // Antigravity would show "Claude" twice on the page (owner 21. 12. 2026)
  const mine = (g: string | null) => !g || g.toLowerCase().includes(name.toLowerCase());
  const windows = o.windows.some((w) => mine(w.group)) ? o.windows.filter((w) => mine(w.group)) : o.windows;
  const groups = [...new Set(windows.map((w) => w.group))];
  const sorted = [...windows].sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || (a.minutes ?? 1e9) - (b.minutes ?? 1e9));
  sorted.forEach((w, i) => {
    const rolled = !!w.resetsAt && Date.parse(w.resetsAt) <= nowMs;
    const pct = rolled ? null : Math.round(w.usedPct);
    const when = w.resetsAt ? resetText(w.resetsAt, now) : null;
    const reset = when === null ? null : rolled ? t("obnovilo se {when}", { when }) : t("obnoví se {when}", { when });
    const fill = pct === null ? 0 : Math.max(0, Math.min(100, pct));
    const tone = pct === null ? "ok" as const : usageTone(pct);
    const value = pct === null ? "–" : pct >= 100 ? t("vyčerpáno") : `${pct}${NB}%`;
    const key = `${o.tool}-${w.group ?? ""}-${w.minutes ?? `w${i}`}`;
    const label = windowLabel(w.minutes);
    // the tool's own group needs no name; another one (Claude/GPT in Antigravity) says where it is counted
    const own = !w.group || w.group.toLowerCase().includes(name.toLowerCase());
    const long = own ? windowLong(w.minutes) : `${t("{group} v {tool}", { group: w.group!, tool: TOOL_PRODUCT[o.tool] })} · ${windowLong(w.minutes)}`;
    const title = `${name} · ${long}: ${pct === null ? t("obnovil se, nový údaj ještě nepřišel") : `${pct}${NB}%`}${reset && pct !== null ? ` · ${reset}` : ""}`;
    lines.push({ key, label, until: w.resetsAt && !rolled ? untilText(w.resetsAt, now) : null, pct, fill, tone, reset, title, group: w.group, minutes: w.minutes });
    rows.push({ key, label: long, pct, fill, tone, value, reset });
  });
  const when = agoText(age);
  const just = Math.floor(age / 60_000) <= 0 ? t("právě teď") : when;
  const plan = planName(o.plan);
  const free = o.resetsFree > 0 ? [tn(o.resetsFree, "{n} obnovení limitu zdarma|{n} obnovení limitu zdarma|{n} obnovení limitu zdarma")] : [];
  const title = [...lines.map((l) => l.title), ...free, t("{name} · změřeno {when}", { name, when: just })].join("\n");
  return { tool: o.tool, name, plan, lines, rows, stale, ago: stale ? when : null, measured: t("Změřeno {when}", { when: just }), resetsFree: o.resetsFree, title };
}

// ---------------------------------------------------------------------------------------------------------------
// The meter with several tools: a plain table (owner 21. 12. 2026 — "too busy": three rows, two columns, numbers only)
//          5 h   týden
//   Claude 42 %  83 %
//   Codex   –    12 %
//   Gemini 28 %  61 %
// A tool with model groups (Antigravity) shows only its own group (Gemini) here; the rest is in the detail.
// ---------------------------------------------------------------------------------------------------------------

/** One cell: the percent; at 100 % also when it comes back ("20:09", "čt 18:39"). */
export type TableCell = { pct: number | null; tone: UsageTone; value: string; back: string | null };
export type TableRow = { key: string; name: string; stale: boolean; five: TableCell | null; week: TableCell | null; max: number };

/** Which column a window goes to: up to half a day → "5 h", longer → "týden". */
const column = (minutes: number | null): "five" | "week" => (minutes !== null && minutes <= 720 ? "five" : "week");

function cell(l: UsageLine | OtherLine, resetsAt: string | null, now: string): TableCell {
  const value = l.pct === null ? "–" : `${l.pct}${NB}%`;
  let back: string | null = null;
  if (l.pct !== null && l.pct >= 100 && resetsAt) {
    const today = pragueDay(now);
    const day = pragueDay(resetsAt);
    back = dayDiff(today, day) <= 0 ? pragueTime(resetsAt) : `${dowShort(day)}${NB}${pragueTime(resetsAt)}`;
  }
  return { pct: l.pct, tone: l.tone, value, back };
}

/** A tool's own model group: the one named like the tool ("Gemini" for Antigravity), else the first; null = no groups. */
function ownGroup(name: string, groups: (string | null)[]): string | null {
  if (groups.includes(null)) return null;
  return groups.find((g) => g !== null && g.toLowerCase().includes(name.toLowerCase())) ?? groups[0] ?? null;
}

export function usageTable(u: ClaudeUsage, now: string): TableRow[] {
  const v = usageView(u, now);
  const out: TableRow[] = [];
  const max = (cs: (TableCell | null)[]) => Math.max(0, ...cs.map((c) => c?.pct ?? 0));
  const five = v.lines.find((l) => l.key === "five_hour");
  const week = v.lines.find((l) => l.key === "week");
  const c5 = five ? cell(five, u.fiveHour?.resetsAt ?? null, now) : null;
  const cw = week ? cell(week, u.week?.resetsAt ?? null, now) : null;
  if (c5 || cw) out.push({ key: "claude", name: "Claude", stale: v.stale, five: c5, week: cw, max: max([c5, cw]) });
  for (const o of u.others ?? []) {
    const ov = otherView(o, now);
    if (!ov.lines.length) continue;
    const g = ownGroup(ov.name, [...new Set(ov.lines.map((l) => l.group))]);
    const ls = ov.lines.filter((l) => l.group === g);
    const pick = (col: "five" | "week") => {
      const l = ls.find((x) => column(x.minutes) === col);
      const w = l ? o.windows.find((x) => x.group === g && x.minutes === l.minutes) : undefined;
      return l ? cell(l, w?.resetsAt ?? null, now) : null;
    };
    const f = pick("five"), w = pick("week");
    out.push({ key: o.tool, name: ov.name, stale: ov.stale, five: f, week: w, max: max([f, w]) });
  }
  return out;
}
