/**
 * Deletes image assets no item references (older than a day).   DATABASE_URL=… node scripts/prune-assets.ts [hodin]
 */
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { pruneAssets } from "../src/lib/data/assets.ts";

loadEnv();
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) { console.error("Chybí DATABASE_URL."); process.exit(1); }
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
try {
  console.log(`smazáno nepoužívaných obrázků: ${await pruneAssets(sql as never, null, Number(process.argv[2] ?? 24))}`);
} finally {
  await sql.end();
}
