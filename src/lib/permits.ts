/**
 * Claude Code permission prompts answered from Kokpit (migration 022) — the pure part: what a session's hook may send
 * (`validatePermit`) and what the page gets. The hook (`kokpit.py permit`) builds the summary on the owner's computer
 * and refuses anything it cannot show exactly; the server checks shape and size again and never interprets the text.
 */
import { bad } from "./errors.ts";
import { t } from "./i18n.ts";

export type PermitKind = "command" | "edit" | "other";
export type PermitAnswer = "allow" | "deny";
export const PERMIT_KINDS: PermitKind[] = ["command", "edit", "other"];

/**
 * No answer deadline: a request waits until the owner answers it or its hook stops asking. This is only a backstop
 * (`expires_at`, server time) as long as a row is kept at all — the hook itself never waits longer than a day.
 */
export const PERMIT_TTL_SEC = 7 * 24 * 3600;
/** Liveness: a pending request whose hook has not asked for this long is gone (not shown, not answerable). */
export const PERMIT_SEEN_SEC = 45;
/** Most requests waiting at once in one project. */
export const PERMIT_PENDING_MAX = 10;
export const PERMIT_SUMMARY_MAX = 8000;
export const PERMIT_TOOL_MAX = 80;

/** A request waiting on the owner, as the page shows it. `summary` is plain text, rendered escaped in a <pre>. */
export type PermitView = { id: string; projectId: string; tool: string; kind: PermitKind; summary: string; createdAt: string };

const NONCE = /^[A-Za-z0-9_-]{22,64}$/;
const TOOL = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
// Control characters except TAB and LF, bidi controls, zero-width and other invisible format characters, separators.
const INVISIBLE = new RegExp("[\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2028\\u2029\\u2060-\\u206F\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB]");

/** The hook's request `{nonce, tool, kind, summary}`; any other field, type or size = 400 invalid_permit. */
export function validatePermit(raw: unknown): { nonce: string; tool: string; kind: PermitKind; summary: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("invalid_permit", t("Pošli {nonce, tool, kind, summary}."));
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !["nonce", "tool", "kind", "summary"].includes(k));
  if (extra.length) throw bad("invalid_permit", t("Neznámé pole: {fields}.", { fields: extra.join(", ") }));
  if (typeof o.nonce !== "string" || !NONCE.test(o.nonce)) throw bad("invalid_permit", t("nonce: 22–64 znaků A–Z, a–z, 0–9, _ a -."));
  if (typeof o.tool !== "string" || o.tool.length > PERMIT_TOOL_MAX || !TOOL.test(o.tool)) throw bad("invalid_permit", t("tool: název nástroje, 1–80 znaků."));
  if (!PERMIT_KINDS.includes(o.kind as PermitKind)) throw bad("invalid_permit", t("kind: command, edit nebo other."));
  if (typeof o.summary !== "string" || !o.summary.trim() || o.summary.length > PERMIT_SUMMARY_MAX) throw bad("invalid_permit", t("summary: 1–8000 znaků."));
  if (INVISIBLE.test(o.summary)) throw bad("invalid_permit", t("summary nesmí obsahovat řídicí, směrové ani neviditelné znaky."));
  return { nonce: o.nonce, tool: o.tool, kind: o.kind as PermitKind, summary: o.summary };
}

export const isPermitAnswer = (v: unknown): v is PermitAnswer => v === "allow" || v === "deny";

/** How long the request has been waiting at `nowMs` (server time): "čeká < 1 min", "čeká 12 min", "čeká 1 h 5 min". */
export function waitedText(createdAt: string, nowMs: number): string {
  const ms = nowMs - Date.parse(createdAt);
  const s = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  if (s < 60) return t("čeká < 1 min");
  const min = Math.floor(s / 60);
  if (min < 60) return t("čeká {n} min", { n: min });
  return t("čeká {h} h {m} min", { h: Math.floor(min / 60), m: min % 60 });
}
