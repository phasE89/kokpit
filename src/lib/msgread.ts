/**
 * Has the project's Claude session read Martin's message? The 👍 under his bubble in Zprávy and an item's thread
 * (Messages.tsx). His message is 'open' until the session marks it seen (POST /messages/{id}/seen, after /pending
 * carried it); then 'done' with `done_at` = when. Pure functions — test/unit/msgread.test.ts.
 */
import type { AgentVars } from "./agent.ts";
import type { Item } from "./model.ts";
import { dayShort, pragueDay, pragueTime } from "./time.ts";
import { t } from "./i18n.ts";

/** "read" (with the time, if known) · "waiting" for the session · "asleep" = waiting while the session is not running. */
export type ReadMark = { state: "read"; at: string | null } | { state: "quiet" } | { state: "waiting" } | { state: "asleep" };

/**
 * The 👍 stays on a read message whose answer took a while: when Claude answered within this time of reading it, the
 * answer says it all and the thumb goes away (owner 9. 12. 2026).
 */
export const THUMB_AFTER_MS = 45_000;

/** Only Martin's messages have one; `answer`: Claude's first message after it; `asleep` = the project's session is known not to be running (Messages' banner). */
export function readMark(m: Pick<Item, "createdBy" | "status" | "doneAt">, asleep: boolean, answer?: { replyAt: string | null }): ReadMark | null {
  if (m.createdBy !== "martin") return null;
  if (m.status !== "open") {
    // read: the thumb at once — until 12. 12. 2026 it waited 45 s for an answer that might come, and with the list's
    // 20 s question the owner saw nothing for a minute ("napíšu zprávu a ty mi dvě minuty neodpovíš ani mi nedáš
    // palec"). "quiet" (no thumb) only once an answer did come within that time of the reading.
    const read = m.doneAt ? Date.parse(m.doneAt) : NaN;
    if (answer && Number.isFinite(read)) {
      const reply = answer.replyAt ? Date.parse(answer.replyAt) : NaN;
      if (Number.isFinite(reply) && reply - read <= THUMB_AFTER_MS) return { state: "quiet" };
    }
    return { state: "read", at: m.doneAt };
  }
  return asleep ? { state: "asleep" } : { state: "waiting" };
}

/**
 * The chip's accessible name: "Claude přečetl 12:51"; read on another day than written: "Claude přečetl út 8. 12. 9:05";
 * no time known: "Claude přečetl".
 */
export function readLabel(at: string | null, createdAt: string, today: string, a: AgentVars): string {
  if (!at || !Number.isFinite(Date.parse(at))) return t("{Agent} přečetl", a);
  const day = pragueDay(at);
  const when = day === pragueDay(createdAt) ? pragueTime(at) : `${dayShort(day, today)} ${pragueTime(at)}`;
  return t("{Agent} přečetl {when}", { ...a, when });
}

/** Martin's messages the poll found read since (`{id, at}`): marked read in the list; the same array when nothing changed. */
export function withSeen(items: Item[], seen: { id: string; at: string }[]): Item[] {
  if (!seen.length) return items;
  const by = new Map(seen.map((s) => [s.id, s.at]));
  let changed = false;
  const next = items.map((i) => {
    const at = by.get(i.id);
    if (at === undefined || i.status !== "open" || i.createdBy !== "martin") return i;
    changed = true;
    return { ...i, status: "done" as const, doneAt: at };
  });
  return changed ? next : items;
}

/** Right after Martin wrote, the page asks this often for the 👍 … */
export const FAST_MS = 3_000;
/** … and for this long after his message (then every 20 s again). */
export const FAST_FOR_MS = 90_000;

/**
 * Did Martin write a moment ago and the session has not read it yet? Then the list asks every few seconds: the 👍
 * comes as soon as the session has read the message, not up to 20 s later (owner 12. 12. 2026: "napíšu zprávu a ty mi
 * dvě minuty neodpovíš ani mi nedáš palec" — the message had been read within seconds, the page just did not know).
 */
export const waitsFresh = (items: Item[], now: number): boolean =>
  items.some((i) => {
    if (i.createdBy !== "martin" || i.status !== "open") return false;
    const age = now - Date.parse(i.createdAt);
    return age < FAST_FOR_MS && age > -60_000; // a clock a little off still counts; nonsense does not
  });

/** Ids of Martin's messages in a list that still wait for the session (what the poll asks about; the newest 200). */
export const openMine = (items: Item[]): string[] =>
  items.filter((i) => i.createdBy === "martin" && i.status === "open").map((i) => i.id).slice(-200);
