/**
 * Progress of the work on something Martin wrote (migration 016, docs/api.md "Průběh"). Pure — shared by the server
 * (validation) and the page (wording, staleness). Unit-tested in test/unit/progress.test.ts.
 */
import { t, tk } from "./i18n.ts";

export const STAVY = ["ceka", "dela", "hotovo", "ceka-na-tebe", "odlozeno"] as const;
export type Stav = (typeof STAVY)[number];
export type Krok = { nazev: string; hotovo: boolean };
export type Progress = {
  id: string; projectId: string; itemId: string; slot: string; stav: Stav; veta: string; pct: number | null;
  kroky: Krok[]; createdAt: string; updatedAt: string;
  /** the item it belongs to (for "Právě se dělá"): its text cut short */
  itemTitle: string; itemKind: string;
  /** the work's name: sent (`--nazev`) or made up from the message (workName) */
  nazev: string;
  /** the session gave the name itself */
  named: boolean;
  /** `hotovo` because the owner settled it (Vyřízeno, his message or answer), not because Claude finished (024) */
  settled?: boolean;
};

const cut = (x: string, n = 60) => {
  const s = x.replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const w = s.slice(0, n + 1).replace(/\s+\S*$/, "");
  return `${(w.length > 20 ? w : s.slice(0, n)).replace(/[\s,.;:–-]+$/, "")}…`;
};

/**
 * The name of a piece of work (zakladatel 7. 12. 2026: "chybí mi tam název tasku"): the one the session sent; else the
 * start of the message it belongs to — unless that is a short answer ("Ano, připrav návrh", a reply button, under ~15
 * characters), then the title of the item it is about, or the start of the Claude
 * message it answered.
 */
export function workName(x: { nazev: string | null; kind: string; text: string; rel: string | null; prev: string | null; replies?: string[] }): string {
  if (x.nazev && x.nazev.trim()) return x.nazev.trim();
  if (x.kind !== "msg") return cut(x.text);
  const text = x.text.trim();
  const button = (x.replies ?? []).some((r) => r.trim().toLowerCase() === text.toLowerCase());
  if (text.length >= 15 && !button) return cut(text);
  if (x.rel && x.rel.trim()) return cut(x.rel);
  if (x.prev && x.prev.trim()) return cut(x.prev);
  return cut(text) || t("Práce");
}

export const STAV_LABEL: Record<Stav, string> = {
  ceka: tk("Ve frontě"), dela: tk("Dělá se"), hotovo: tk("Hotovo"), "ceka-na-tebe": tk("Čeká na tebe"), odlozeno: tk("Odloženo"),
};

/** Still going (not finished or put aside). */
export const isActive = (p: Pick<Progress, "stav">) => p.stav === "ceka" || p.stav === "dela" || p.stav === "ceka-na-tebe";
/** Waits on Martin — shown apart from what runs, never counted as running (zakladatel 7. 12. 2026). */
export const waitsOnYou = (p: Pick<Progress, "stav">) => p.stav === "ceka-na-tebe";

/**
 * Minutes without a report while it is being done, from 30 min on. The panel then says how long ago the last report
 * came ("před 33 min") in the small grey line where the time stands — never in place of the percentage and never as a
 * warning (zakladatel 10. 12. 2026: amber "bez zprávy 33 min" instead of the percentage read as "it got stuck").
 */
export function silentMin(p: Pick<Progress, "stav" | "updatedAt">, now: string): number | null {
  if (p.stav !== "dela") return null;
  const m = Math.floor((Date.parse(now) - Date.parse(p.updatedAt)) / 60_000);
  return m >= 30 ? m : null;
}

/** Done ones fold into "✓ hotovo" after a while (an hour), so old messages are not cluttered. */
export const foldedDone = (p: Pick<Progress, "stav" | "updatedAt">, now: string) =>
  p.stav === "hotovo" && Date.parse(now) - Date.parse(p.updatedAt) > 3600_000;

/** The percentage to show: an explicit one, else from the steps (done / all), else none. */
export function pctOf(p: Pick<Progress, "pct" | "kroky" | "stav">): number | null {
  if (p.stav === "hotovo") return 100;
  if (p.pct !== null) return p.pct;
  return p.kroky.length ? Math.round((p.kroky.filter((k) => k.hotovo).length / p.kroky.length) * 100) : null;
}

/** "Právě se dělá": the active ones, the most recently changed first; waiting on Martin first of all. */
export function activeList<T extends Progress>(all: T[]): T[] {
  return all.filter(isActive).sort((a, b) =>
    Number(b.stav === "ceka-na-tebe") - Number(a.stav === "ceka-na-tebe") || b.updatedAt.localeCompare(a.updatedAt));
}

const HOUR = 3_600_000;

/**
 * What the ring button by the field and its panel show for one project's work.
 *  - `waiting` / `running` / `queued`: what is going on (activeList).
 *  - `done`: finished within a day, newest first — "Nedávno hotovo" in the panel.
 *  - `aside`: put aside within a day — its own group "Odloženo". It used to stand under "Nedávno hotovo", though it
 *    was not done, and to keep the button on screen for two hours with a grey dash as its sign (owner 15. 12. 2026,
 *    over work put aside till January: "chceme mít na ty dlouhodobý úkoly věčně v Kokpitu to mínus?").
 *  - `top`: the ring the button shows — what runs, else what waits on him, else what is queued, else what finished
 *    within two hours; `null` = no button. Work put aside never brings the button by itself.
 */
export function nowGroups<T extends Progress>(mine: T[], now: string) {
  const list = activeList(mine);
  const age = (p: T) => Date.parse(now) - Date.parse(p.updatedAt);
  const latest = (stav: Stav) => mine.filter((p) => p.stav === stav && age(p) < 24 * HOUR).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const waiting = list.filter(waitsOnYou), running = list.filter((p) => p.stav === "dela"), queued = list.filter((p) => p.stav === "ceka");
  const done = latest("hotovo"), aside = latest("odlozeno");
  const fresh = done.filter((p) => age(p) < 2 * HOUR);
  const top: T | null = running[0] ?? waiting[0] ?? queued[0] ?? fresh[0] ?? null;
  return { waiting, running, queued, done, aside, fresh, top };
}
