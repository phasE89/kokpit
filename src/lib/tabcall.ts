/**
 * The browser tab calls for the owner (17. 12. 2026, his wish: "když mi přijde zpráva na Kokpitu na desktopu, aby mi
 * tam nahoře v tabu blikalo, že mám novou zprávu"). When a message from an agent or a permission prompt comes while
 * he is not looking at Kokpit — another tab, another window — the tab's title alternates between the usual
 * "(2) Kokpit" and a short call ("● Nová zpráva", "● Čeká na povolení"), and the tab's icon wears a red dot, until
 * he comes back or reads it elsewhere. Nothing calls while he looks at the page (the badges are in front of him), and
 * never in the Tabulka look, whose tab pretends to be a document. Pure: the page part is `UnreadBadge` in App.tsx.
 */
import { t } from "./i18n.ts";

export type TabCounts = { msgs: number; permits: number };
/** What the tab calls for: a new message, a new permission prompt, or both (the prompt is then what it says). */
export type TabCall = { msg: boolean; permit: boolean };

/** ms of one phase of the blinking title (a hidden tab's timers run once a second at best, later once a minute). */
export const TAB_BLINK_MS = 1000;

/**
 * What the tab calls for after the counts moved from `before` to `now` while he was away (`current` = what it called
 * for so far). Only what came NEW starts a call — unread messages that were there before do not; each kind goes on
 * until its count is back at zero (read or answered elsewhere), and null = nothing to call for.
 */
export function tabCall(before: TabCounts, now: TabCounts, current: TabCall | null): TabCall | null {
  const msg = now.msgs > 0 && (now.msgs > before.msgs || !!current?.msg);
  const permit = now.permits > 0 && (now.permits > before.permits || !!current?.permit);
  return msg || permit ? { msg, permit } : null;
}

/** A waiting prompt outranks a message: a session stands still on it. */
export const tabCallText = (call: TabCall): string => (call.permit ? t("● Čeká na povolení") : t("● Nová zpráva"));

/** The tab's calm title: the count of unread messages and waiting prompts; Tabulka: a document with unsaved changes. */
export const tabTitle = (n: number, sheet: boolean, doc: string): string => (sheet ? (n > 0 ? `*${doc}` : doc) : n > 0 ? `(${n}) Kokpit` : "Kokpit");
