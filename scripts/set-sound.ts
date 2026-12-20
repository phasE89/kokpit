/**
 * Sets the sound of a new message from a file (WAV, MP3, OGG ≤ 1 MB — the same check as in Nastavení).
 *   DATABASE_URL=… node scripts/set-sound.ts /cesta/ke/zvuku.wav
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { setSoundFile } from "../src/lib/data/sound.ts";

loadEnv();
const file = process.argv[2];
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!file || !url) { console.error(file ? "Chybí DATABASE_URL." : "node scripts/set-sound.ts SOUBOR"); process.exit(1); }
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
try {
  const hash = await setSoundFile(sql, new Uint8Array(readFileSync(file)), null);
  console.log(`zvuk nové zprávy: ${hash}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
