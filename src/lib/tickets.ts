/**
 * Jira tickets in Kokpit (kind 'ticket', the Jira tab): groups by state in a fixed order, priority from Jira's text
 * (Highest/High stand out), sorting inside a group. Pure functions.
 */
import type { Item } from "./model.ts";
import { TICKET_STAV, type TicketStav } from "./validate.ts";
import { t, tk } from "./i18n.ts";

export const STAV_LABEL: Record<TicketStav, string> = {
  rozdelane: tk("Rozdělané"),
  review: tk("V review"),
  moje: tk("Moje k udělání"),
  volne: tk("Volné (Selected for Development)"),
};

const RANK: Record<string, number> = { highest: 0, blocker: 0, critical: 0, high: 1, medium: 2, low: 3, lowest: 4, trivial: 4 };

/** 0 = Highest … 4 = Lowest, 5 = unknown / none. */
export function priorityRank(p: unknown): number {
  return typeof p === "string" ? RANK[p.trim().toLowerCase()] ?? 5 : 5;
}

/** Highest/High stand out (red/amber), Medium is quiet, the rest grey. */
export function priorityTone(p: unknown): "bad" | "warn" | "info" | "grey" {
  const r = priorityRank(p);
  return r === 0 ? "bad" : r === 1 ? "warn" : r === 2 ? "info" : "grey";
}

export type TicketGroup = { stav: TicketStav; label: string; items: Item[] };

/** Open tickets by state (rozdělané → review → moje → volné); inside: Jira priority, Kokpit priority, order, key. */
export function ticketGroups(items: Item[]): TicketGroup[] {
  const open = items.filter((i) => i.kind === "ticket" && i.status !== "done" && i.status !== "dropped");
  return TICKET_STAV.map((stav) => ({
    stav,
    label: t(STAV_LABEL[stav]),
    items: open.filter((i) => i.body.stav === stav).sort((a, b) =>
      priorityRank(a.body.priorita) - priorityRank(b.body.priorita) || b.priority - a.priority || a.sort - b.sort
      || String(a.body.jira ?? a.key).localeCompare(String(b.body.jira ?? b.key), "en", { numeric: true })),
  })).filter((g) => g.items.length);
}

/** Teď's Jira panel: the same groups, „volne“ named for what it is there, at most `limit` rows (groups in order). */
export const NOW_LABEL: Record<TicketStav, string> = { ...STAV_LABEL, volne: tk("Nezařazené ze Selected") };

export function nowTicketGroups(items: Item[], limit = 8): { groups: (TicketGroup & { count: number })[]; total: number; shown: number } {
  const all = ticketGroups(items);
  const total = all.reduce((n, g) => n + g.items.length, 0);
  const groups: (TicketGroup & { count: number })[] = [];
  let left = limit;
  for (const g of all) {
    if (left <= 0) break;
    const take = g.items.slice(0, left);
    groups.push({ ...g, label: t(NOW_LABEL[g.stav]), items: take, count: g.items.length });
    left -= take.length;
  }
  return { groups, total, shown: limit - left };
}
