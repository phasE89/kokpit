/**
 * Sets the sound of a new message — or, with "ceka", of what waits on the owner — from a file (WAV, MP3, OGG ≤ 1 MB — the same check as in Nastavení).
 *   DATABASE_URL=… node scripts/set-sound.ts /cesta/ke/zvuku.wav [zprava|ceka]
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { setSoundFile } from "../src/lib/data/sound.ts";
import { isSoundSlot } from "../src/lib/sound.ts";

loadEnv();
const [file, slot = "zprava"] = process.argv.slice(2);
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!file || !isSoundSlot(slot)) { console.error("node scripts/set-sound.ts SOUBOR [zprava|ceka]"); process.exit(1); }
if (!url) { console.error("Chybí DATABASE_URL."); process.exit(1); }
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
try {
  const hash = await setSoundFile(sql, new Uint8Array(readFileSync(file)), null, slot);
  console.log(`zvuk (${slot}): ${hash}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
