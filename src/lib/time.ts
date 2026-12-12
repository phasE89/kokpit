/**
 * Time in Kokpit: every "day" is a Prague calendar day (`YYYY-MM-DD`), every instant an ISO string in UTC with
 * microseconds (see `pgTimestamp()` in db.ts). Pure functions — unit-tested in test/unit/time.test.ts.
 */

import { getLang, locale, t, tn } from "./i18n.ts";

/** The owner's time zone: Europe/Prague unless KOKPIT_TZ says otherwise (the page gets it from the server). */
let tz = "Europe/Prague";
export const getTz = () => tz;
export function setTz(zone: string | null | undefined) {
  if (!zone || zone === tz) return;
  try { new Intl.DateTimeFormat("en-CA", { timeZone: zone }); } catch { return; } // not a zone: keep the one we have
  tz = zone;
  fmts.clear();
}
/** Non-breaking space: a date or "za 3 dny" must never break across lines. */
export const NB = " ";
/** Every space of a short phrase non-breaking ("za 3 dny"). */
const nb = (x: string) => x.replace(/ /g, NB);

const fmts = new Map<string, Intl.DateTimeFormat>();
const fmt = (key: string, make: () => Intl.DateTimeFormat) => { let f = fmts.get(key); if (!f) fmts.set(key, (f = make())); return f; };
const dayFmt = () => fmt("day", () => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }));
const timeFmt = () => fmt(`time-${getLang()}`, () => new Intl.DateTimeFormat(locale(), { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: false }));
const DOW = ["ne", "po", "út", "st", "čt", "pá", "so"];
const DOW_LONG = ["neděle", "pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota"];
const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "4. 12." / "4 Dec", the year only outside the current one. */
function dayMonth(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const year = y !== Number(today.slice(0, 4)) ? `${NB}${y}` : "";
  return getLang() === "en" ? `${d}${NB}${MONTH_EN[m - 1]}${year}` : `${d}.${NB}${m}.${year}`;
}

export const isDay = (s: unknown): s is string => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** Prague day of an instant as `YYYY-MM-DD`. */
export function pragueDay(iso: string | Date): string {
  return dayFmt().format(typeof iso === "string" ? new Date(iso) : iso);
}

/** Prague clock time "9:03". */
export function pragueTime(iso: string): string {
  return timeFmt().format(new Date(iso));
}

/** Whole days between two days (b − a). */
export function dayDiff(a: string, b: string): number {
  const pa = a.split("-").map(Number);
  const pb = b.split("-").map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86_400_000);
}

/** `YYYY-MM-DD` + n days (calendar arithmetic, no time zone). */
export function plusDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Day of week index 0 = Sunday. */
export function dow(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** "pá 4. 12.", year only outside the current one; spaces non-breaking. */
export function dayShort(day: string, today: string): string {
  return `${t(DOW[dow(day)])}${NB}${dayMonth(day, today)}`;
}

/** "pátek 4. 12." */
export function dayLong(day: string, today: string): string {
  return `${t(DOW_LONG[dow(day)])} ${dayMonth(day, today)}`;
}

export const dowShort = (day: string) => t(DOW[dow(day)]);

/**
 * A deadline relative to today: "dnes", "zítra", "za 3 dny", "za 12 dní", "včera", "před 3 dny".
 * `days` = days left (negative = overdue).
 */
export function dueInfo(due: string, today: string): { days: number; text: string; overdue: boolean } {
  const days = dayDiff(today, due);
  let text: string;
  if (days === 0) text = t("dnes");
  else if (days === 1) text = t("zítra");
  else if (days >= 2) text = nb(tn(days, "za {n} den|za {n} dny|za {n} dní"));
  else if (days === -1) text = t("včera");
  else text = nb(tn(-days, "před {n} dnem|před {n} dny|před {n} dny"));
  return { days, text, overdue: days < 0 };
}

/** Heading of a day in lists: "Dnes", "Zítra", "Včera", else "pá 27. 11." */
export function dayHeading(day: string, today: string): string {
  const d = dayDiff(today, day);
  if (d === 0) return t("Dnes");
  if (d === 1) return t("Zítra");
  if (d === -1) return t("Včera");
  return dayShort(day, today);
}

/**
 * How long ago, for "stav k …" and the session state: "právě teď", "před 4 min", "před 3 h", "včera 18:02",
 * "po 23. 11. 9:15".
 */
export function ago(iso: string, now: string): string {
  const ms = Date.parse(now) - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return t("právě teď");
  if (min < 60) return nb(t("před {n} min", { n: min }));
  const today = pragueDay(now);
  const day = pragueDay(iso);
  if (day === today) return nb(t("před {n} h", { n: Math.floor(min / 60) }));
  if (dayDiff(day, today) === 1) return `${t("včera")} ${pragueTime(iso)}`;
  return `${dayShort(day, today)} ${pragueTime(iso)}`;
}

/**
 * When an item came out (Teď): "právě teď", "před 5 min" within the hour, then "dnes 22:47", "včera 9:30", older only
 * the day "út 1. 12." (Prague time).
 */
export function postedAt(iso: string, now: string): string {
  const ms = Date.parse(now) - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return t("právě teď");
  if (min < 60) return nb(t("před {n} min", { n: min }));
  const today = pragueDay(now);
  const day = pragueDay(iso);
  if (day === today) return `${t("dnes")} ${pragueTime(iso)}`;
  if (dayDiff(day, today) === 1) return `${t("včera")} ${pragueTime(iso)}`;
  return dayShort(day, today);
}

/** Instant formatted for "stav k": "dnes 9:15", "včera 18:02", "pá 23. 11. 9:15". */
export function stamp(iso: string, now: string): string {
  const today = pragueDay(now);
  const day = pragueDay(iso);
  if (day === today) return `${t("dnes")} ${pragueTime(iso)}`;
  if (dayDiff(day, today) === 1) return `${t("včera")} ${pragueTime(iso)}`;
  return `${dayShort(day, today)} ${pragueTime(iso)}`;
}

const hm = (cas: string | null) => (cas ? cas.replace(/^0(\d)/, "$1") : null);

/**
 * A date once, short: within a week relative ("dnes", "zítra", "za 3 dny", "včera"), otherwise the day ("st 2. 12.");
 * `absolute` forces the day (overdue items already say "po termínu"). Time appended when known.
 */
export function whenText(day: string, cas: string | null, today: string, absolute = false): string {
  const d = dayDiff(today, day);
  const base = !absolute && Math.abs(d) <= 6 ? dueInfo(day, today).text : dayShort(day, today);
  const time = hm(cas);
  return time ? `${base} ${time}` : base;
}

/** Big date for the detail panel: "st 2. 12. v 8:32" and separately the distance "za 5 dní". */
export function dateBig(day: string, cas: string | null, today: string): { date: string; rel: string } {
  const time = hm(cas);
  return { date: time ? t("{date} v {time}", { date: dayShort(day, today), time: NB + time }).replace(" " + NB, NB) : dayShort(day, today), rel: dueInfo(day, today).text };
}
