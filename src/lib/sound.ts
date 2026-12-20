/**
 * The sound of a new message (migration 035) — the pure part: what file the owner may upload, and when the page plays.
 * The playing itself is `src/components/app/sound.ts`.
 */
export const SOUND_MAX = 1024 * 1024;
export type SoundType = "audio/wav" | "audio/mpeg" | "audio/ogg";

/** The type by the file's first bytes (never by its name); null = not a sound we take. */
export function sniffSound(b: Uint8Array): SoundType | null {
  const at = (i: number, s: string) => b.length >= i + s.length && [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(0, "RIFF") && at(8, "WAVE")) return "audio/wav";
  if (at(0, "OggS")) return "audio/ogg";
  if (at(0, "ID3")) return "audio/mpeg";
  // an MPEG audio frame without a tag: 11 sync bits, layer III
  if (b.length > 3 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) === 0x02) return "audio/mpeg";
  return null;
}

/** Does this device sound? Its own choice ("on" / "off", kept in the browser); without one, only when the owner has a file of his own. */
export const soundOn = (chosen: string | null, hash: string | null): boolean => (chosen === "on" ? true : chosen === "off" ? false : hash !== null);

/**
 * Does the newest message (`now`, its time; "" = none) call for a sound? `before` = the newest one this page knew
 * (null = the page has just loaded: what was there is no news); `played` = the newest one any tab of this browser has
 * played for, so that two open tabs sound once.
 */
export function soundDue(before: string | null, now: string, played: string | null): boolean {
  return before !== null && now > before && !(played !== null && played >= now);
}
