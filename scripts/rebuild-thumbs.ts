/**
 * Regenerates card thumbnails of all image assets from the stored full image (assetThumb rule: 480 px wide).
 *   DATABASE_URL_UNPOOLED=… node scripts/rebuild-thumbs.ts
 */
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { assetThumb } from "../src/lib/images.ts";

loadEnv();
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) { console.error("Chybí DATABASE_URL."); process.exit(1); }
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
try {
  const ids = await sql`select id from assets order by created_at`;
  let n = 0;
  for (const { id } of ids) {
    const [a] = await sql`select data from assets where id = ${id}`;
    if (!a) continue;
    await sql`update assets set thumb = ${await assetThumb(a.data)} where id = ${id}`;
    n++;
  }
  console.log(`přegenerováno náhledů: ${n}`);
} finally {
  await sql.end();
}
