/** Unsent text survives reloads: a draft per project and field in localStorage (every access guarded, the page works without it). */
const PREFIX = "kokpit-koncept";

/** `kokpit-koncept:<project>:<field>[:<item>]` — parts are made safe so a part never contains the separator. */
export function draftKey(project: string, field: string, item?: string | null): string {
  const part = (s: string) => s.replace(/:/g, "_");
  return [PREFIX, part(project), part(field), ...(item ? [part(item)] : [])].join(":");
}

export function readDraft(key: string): string {
  try { return window.localStorage.getItem(key) ?? ""; } catch { return ""; }
}

/** Empty (or whitespace-only) text removes the draft. */
export function writeDraft(key: string, text: string): void {
  try {
    if (text.trim()) window.localStorage.setItem(key, text); else window.localStorage.removeItem(key);
  } catch { /* storage unavailable — the draft just stays in memory */ }
}

/** Drafts with text in a field that is on screen now (`useDraft` registers them): a new version waits for a tap then. */
const shown = new Set<object>();

export function showDraft(token: object, on: boolean): void {
  if (on) shown.add(token); else shown.delete(token);
}

export function hasShownDraft(): boolean {
  return shown.size > 0;
}

/**
 * The message a field is answering (Zprávy, an item's thread) is kept next to its draft: `kokpit-odpoved:<project>:
 * <field>[:<item>]` holds the preview `{id, created_by, text}` as JSON, so a reload or remount keeps the quote bar.
 */
export function replyKey(draft: string): string {
  return draft.startsWith(`${PREFIX}:`) ? `kokpit-odpoved:${draft.slice(PREFIX.length + 1)}` : `kokpit-odpoved:${draft}`;
}

export function readReply(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

/** null removes it. */
export function writeReply(key: string, value: unknown): void {
  try {
    if (value) window.localStorage.setItem(key, JSON.stringify(value)); else window.localStorage.removeItem(key);
  } catch { /* storage unavailable — the reply target just stays in memory */ }
}
