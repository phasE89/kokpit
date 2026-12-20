/**
 * Which writes of a session become a push notification, its wording and the 2-minute brake — pure functions
 * (docs/upozorneni.md). What waits on Martin: a decision that is new or open again, a message from Claude that
 * offers answers, an item that turned urgent (priority 2). And a plain message from the session ("msg"), which Martin
 * can switch off (settings.push_messages, migration 029). Never the content of the item — only the project and the kind.
 */
import type { ItemKind, ItemStatus, Owner } from "../model.ts";
import { t, tn } from "../i18n.ts";
import { agentOf, agentVars } from "../agent.ts";

export type PushKind = "decision" | "ask" | "msg" | "urgent" | "limit" | "permit";
/** `title` only for "limit" (Kokpit words it: "Limit Claude vyčerpán · obnoví se v 18:00"). */
export type PushEvent = { kind: PushKind; itemId: string; urgent?: boolean; title?: string; terminal?: boolean };

/** An item as it was before a session's write (null = it did not exist) and after it. */
export type ItemChange = {
  id: string;
  kind: ItemKind;
  owner: Owner | null;
  before: { status: ItemStatus; priority: number } | null;
  after: { status: ItemStatus; priority: number };
};

/** Waits on Martin in this state (the same things as „Čeká na tebe“, without the date rule). */
function waitsOnMartin(kind: ItemKind, owner: Owner | null, status: ItemStatus): boolean {
  if (kind === "decision") return status === "open";
  if (kind === "todo") return owner === "martin" && status === "open";
  if (kind === "event" || kind === "ticket") return status === "open";
  return false;
}

export function eventOfChange(c: ItemChange): PushEvent | null {
  const urgentNow = c.after.priority >= 2 && waitsOnMartin(c.kind, c.owner, c.after.status);
  const urgentBefore = !!c.before && c.before.priority >= 2 && waitsOnMartin(c.kind, c.owner, c.before.status);
  const urgentNew = urgentNow && !urgentBefore;
  if (c.kind === "decision" && c.after.status === "open" && (!c.before || c.before.status !== "open"))
    return { kind: "decision", itemId: c.id, ...(urgentNow ? { urgent: true } : {}) };
  if (urgentNew) return { kind: "urgent", itemId: c.id };
  return null;
}

/** A message from the session: one that offers answers asks Martin something; any other is "msg" (sent when he wants them). */
export function eventOfMessage(id: string, body: { odpovedi?: unknown }): PushEvent {
  return { kind: Array.isArray(body.odpovedi) && body.odpovedi.length > 0 ? "ask" : "msg", itemId: id };
}

/** „2 nové věci“, „5 nových věcí“. */
export function things(n: number): string {
  return tn(n, "{n} nová věc|{n} nové věci|{n} nových věcí");
}

/** Title and the address a tap opens. `total` > events when the brake held earlier ones back. The agent: src/lib/agent.ts. */
export function notification(project: { name: string; slug: string; agent?: string | null; heartbeatAt?: string | null }, events: PushEvent[], total = events.length): { title: string; url: string } {
  const base = `/p/${encodeURIComponent(project.slug)}`;
  const a = agentVars(agentOf({ agent: project.agent, heartbeatAt: project.heartbeatAt ?? null }));
  if (total === 1 && events.length === 1) {
    const e = events[0];
    if (e.kind === "ask") return { title: t("{project}: {agent} se ptá", { ...a, project: project.name }), url: `${base}/zpravy` };
    if (e.kind === "msg") return { title: t("{project}: zpráva od {agent2}", { ...a, project: project.name }), url: `${base}/zpravy` };
    if (e.kind === "limit") return { title: e.title ?? t("Limit Claude vyčerpán"), url: `${base}/zpravy` };
    // a permission prompt of Claude Code: never the command or any part of it — the card on the page shows it
    // (`terminal`: a prompt that can only be allowed at the computer — the page shows it with "Zamítnout" alone)
    if (e.kind === "permit") return { title: e.terminal ? t("{project}: {agent} čeká v terminálu", { ...a, project: project.name }) : t("{project}: {agent} čeká na povolení", { ...a, project: project.name }), url: base };
    const title = e.kind !== "decision" ? t("{project}: spěchá", { project: project.name })
      : e.urgent ? t("{project}: nové rozhodnutí, spěchá", { project: project.name })
      : t("{project}: nové rozhodnutí", { project: project.name });
    return { title, url: `${base}?d=${encodeURIComponent(e.itemId)}` };
  }
  return { title: `${project.name}: ${things(total)}`, url: base };
}

export const BRAKE_MS = 2 * 60_000;

export type BrakeState = { lastAt: number; held: number } | null;

/**
 * At most one notification per device and project in BRAKE_MS. Within the window the new things are only counted;
 * the next notification after it says how many there were. Returns whether to send now, how many things it covers
 * and the new state.
 */
export function brake(state: BrakeState, now: number, n: number): { send: boolean; total: number; next: { lastAt: number; held: number } } {
  if (state && now - state.lastAt < BRAKE_MS) return { send: false, total: 0, next: { lastAt: state.lastAt, held: state.held + n } };
  return { send: true, total: (state?.held ?? 0) + n, next: { lastAt: now, held: 0 } };
}
