/**
 * Replying to one message (Zprávy, an item's thread, `say --reply-to`): a message body may carry `odpoved_na` = the id
 * of another message of the same project. Readers get a small resolved preview `{id, created_by, text}` so they never
 * need the original loaded: who wrote it and a plain one-line snippet (no Markdown, images as a word). A message that
 * is gone (only the newest 1 000 per side are kept) is `{id, created_by: null, text: null}`.
 */
import { cleanLine } from "./text.ts";
import { t, tn } from "./i18n.ts";

/** A message id: a UUID (Postgres writes it in lower case; upper case is accepted and lowered). */
export const MSG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Longest snippet in characters (the ellipsis included). */
export const SNIPPET_MAX = 140;

export type ReplyPreview = { id: string; created_by: "martin" | "claude" | null; text: string | null };

/** Strips the little Markdown messages use (`**bold**`, "- " bullets, "1. " numbering) from one line. */
function plainLine(line: string): string {
  return cleanLine(line.replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\*\*/g, ""));
}

/**
 * The snippet of a message: its first lines as one plain line, at most SNIPPET_MAX characters (cut at a word when
 * one ends near the limit, then "…"). Without text: "Obrázek" / "2 obrázky"; nothing at all: "Zpráva".
 */
export function replySnippet(text: unknown, images = 0): string {
  const lines = typeof text === "string" ? text.split("\n").map(plainLine).filter(Boolean) : [];
  let s = lines.join(" ");
  if (!s) return images > 1 ? tn(images, "{n} obrázek|{n} obrázky|{n} obrázků") : images === 1 ? t("Obrázek") : t("Zpráva");
  if (s.length > SNIPPET_MAX) {
    const cut = s.slice(0, SNIPPET_MAX - 1);
    const space = cut.lastIndexOf(" ");
    s = `${(space > SNIPPET_MAX * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/, "")}…`;
  }
  return s;
}

/** A preview as it came from the server (or localStorage): checked field by field, anything else = null. */
export function asPreview(v: unknown): ReplyPreview | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !MSG_ID_RE.test(o.id)) return null;
  const by = o.created_by === "martin" || o.created_by === "claude" ? o.created_by : null;
  const text = typeof o.text === "string" ? cleanLine(o.text).slice(0, SNIPPET_MAX + 1) : null;
  return { id: o.id.toLowerCase(), created_by: by, text: by ? text ?? "" : null };
}
