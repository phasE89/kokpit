/** The sounds of a new message and of what waits on the owner (migrations 035, 036): his own files and the built-in tone. */
import { createHash } from "node:crypto";
import type { Sql } from "../db.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import { SOUND_MAX, sniffSound, type AskTone, type SoundSlot } from "../sound.ts";
import { audit } from "./audit.ts";

/** Stores the owner's sound (checked by content) and returns its hash; null = back to the built-in sound. */
export async function setSoundFile(sql: Sql, input: Uint8Array | null, ip: string | null, slot: SoundSlot = "zprava"): Promise<string | null> {
  let type: string | null = null;
  let hash: string | null = null;
  if (input) {
    if (input.length > SOUND_MAX) throw new KokpitError(413, "sound_too_large", t("Zvuk může mít nejvýš 1 MB."));
    type = sniffSound(input);
    if (!type) throw new KokpitError(400, "sound_type", t("Zvuk jen jako WAV, MP3 nebo OGG."));
    hash = createHash("sha256").update(input).digest("hex").slice(0, 16);
  }
  const data = input ? Buffer.from(input) : null;
  if (slot === "ceka") await sql`update settings set ask_sound = ${data}, ask_sound_type = ${type}, ask_sound_hash = ${hash} where id = 1`;
  else await sql`update settings set sound = ${data}, sound_type = ${type}, sound_hash = ${hash} where id = 1`;
  await audit(sql, { actor: "martin", action: "settings.sound", detail: { slot, bytes: input?.length ?? 0, type }, ip });
  return hash;
}

/** Which built-in sound says that something waits on him. */
export async function setAskTone(sql: Sql, tone: AskTone): Promise<void> {
  await sql`update settings set ask_tone = ${tone} where id = 1`;
}

/** The stored file with this hash, whichever of the two it is. */
export async function soundFile(sql: Sql, hash: string): Promise<{ data: Buffer; type: string; hash: string } | null> {
  const [r] = await sql`select sound as data, sound_type as type, sound_hash as hash from settings where id = 1 and sound_hash = ${hash}
    union all select ask_sound, ask_sound_type, ask_sound_hash from settings where id = 1 and ask_sound_hash = ${hash} limit 1`;
  return r ? { data: r.data as Buffer, type: String(r.type), hash: String(r.hash) } : null;
}
