/** The sound of a new message (migration 035): the owner's own sound file. */
import { createHash } from "node:crypto";
import type { Sql } from "../db.ts";
import { KokpitError } from "../errors.ts";
import { t } from "../i18n.ts";
import { SOUND_MAX, sniffSound } from "../sound.ts";
import { audit } from "./audit.ts";

/** Stores the owner's sound (checked by content) and returns its hash; null = back to the built-in chime. */
export async function setSoundFile(sql: Sql, input: Uint8Array | null, ip: string | null): Promise<string | null> {
  let type: string | null = null;
  let hash: string | null = null;
  if (input) {
    if (input.length > SOUND_MAX) throw new KokpitError(413, "sound_too_large", t("Zvuk může mít nejvýš 1 MB."));
    type = sniffSound(input);
    if (!type) throw new KokpitError(400, "sound_type", t("Zvuk jen jako WAV, MP3 nebo OGG."));
    hash = createHash("sha256").update(input).digest("hex").slice(0, 16);
  }
  await sql`update settings set sound = ${input ? Buffer.from(input) : null}, sound_type = ${type}, sound_hash = ${hash} where id = 1`;
  await audit(sql, { actor: "martin", action: "settings.sound", detail: { bytes: input?.length ?? 0, type }, ip });
  return hash;
}

export async function soundFile(sql: Sql): Promise<{ data: Buffer; type: string; hash: string } | null> {
  const [r] = await sql`select sound, sound_type, sound_hash from settings where id = 1 and sound is not null`;
  return r ? { data: r.sound as Buffer, type: String(r.sound_type), hash: String(r.sound_hash) } : null;
}
