/**
 * Dictating a message (the owner 22. 12. 2026: "v Kokpitu budeme mít tlačítko na voice to text, abych nemusel vše psát
 * ručně"). The browser's own speech recognition (`SpeechRecognition`, in Chrome, Edge and Safari on the iPhone) turns
 * speech into text; nothing is sent by Kokpit itself and no key is needed. Opera has the interface but no service
 * behind it: there the button only says what to use instead. Pure helpers; the hook is src/components/app/Dictate.tsx.
 */
import type { Lang } from "./i18n.ts";

export const DICTATE_LANG: Record<Lang, string> = { cs: "cs-CZ", en: "en-US" };

/** Does this browser dictate? `hasApi` = the interface exists; Opera (and Opera GX) only pretends. */
export const canDictate = (hasApi: boolean, userAgent: string): boolean => hasApi && !/\bOPR\/|\bOpera\b/.test(userAgent);

/** What was in the field, then what was said: one space between, none at the start or after a line break; cut at `max`. */
export function joinDictated(base: string, spoken: string, max: number): string {
  const s = spoken.replace(/\s+/g, " ").trim();
  if (!s) return base;
  const gap = base && !/\s$/.test(base) ? " " : "";
  return (base + gap + s).slice(0, max);
}

/**
 * Everything said in one listening, from the recognizer's whole result list — rebuilt from scratch on every event, so a
 * result sent twice changes nothing. The iPhone sends the list differently from Chrome: an entry often repeats all
 * that came before it (cumulative) and the same finished entry comes again and again; adding "new" finished entries
 * to the text, as Chrome allows, made the text grow without end there and the app froze (the owner, 22. 12. 2026).
 * An entry that begins with all that is gathered so far therefore replaces it.
 */
export function spokenOf(transcripts: readonly string[]): string {
  let out = "";
  for (const raw of transcripts) {
    const s = raw.replace(/\s+/g, " ").trim();
    if (!s) continue;
    if (!out || s.toLowerCase().startsWith(out.toLowerCase())) out = s;
    else out = `${out} ${s}`;
  }
  return out;
}

/** The recognizer's error code in words for the owner (keys of the dictionary); null = nothing to say (he stopped it). */
export function dictateError(code: string): string | null {
  if (code === "aborted" || code === "no-speech") return null;
  if (code === "not-allowed" || code === "service-not-allowed") return "Prohlížeč nemá povolený mikrofon. Povol ho pro Kokpit a zkus to znovu.";
  if (code === "audio-capture") return "Mikrofon se nenašel.";
  if (code === "network") return "Diktování se nespojilo se službou prohlížeče. Zkus to znovu, nebo jiný prohlížeč.";
  if (code === "language-not-supported") return "Prohlížeč tenhle jazyk nediktuje.";
  return "Diktování se nepovedlo. Zkus to znovu.";
}
