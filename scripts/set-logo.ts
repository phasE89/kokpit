/**
 * Sets a project's logo from a file — the same processing as an upload in Nastavení (type by file header, square,
 * ≤ 64 kB, WebP/PNG, never SVG).
 *   DATABASE_URL=… node scripts/set-logo.ts <projekt> /cesta/k/logu.png
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { logoColor, processLogo } from "../src/lib/images.ts";
import { PROJECT_COLORS } from "../src/lib/projcolor.ts";

loadEnv();
const [slug, file] = process.argv.slice(2);
if (!slug || !file) {
  console.error("node scripts/set-logo.ts SLUG SOUBOR");
  process.exit(1);
}
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("Chybí DATABASE_URL.");
  process.exit(1);
}
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
try {
  const logo = await processLogo(readFileSync(file));
  const r = await sql`update projects set logo = ${logo.data}, logo_type = ${logo.type}, logo_hash = ${logo.hash}, logo_by = 'owner' where slug = ${slug} returning id`;
  if (!r.length) throw new Error(`Projekt ${slug} neexistuje.`);
  const c = await logoColor(logo.data); // a colour nobody chose follows the logo (src/lib/projcolor.ts)
  if (c) await sql`update projects set color = ${c} where id = ${r[0].id} and upper(color) = any(${[...PROJECT_COLORS]}::text[])`;
  await sql`insert into audit_log (actor, project_id, action, detail) values ('martin', ${r[0].id}, 'project.logo', ${sql.json({ bytes: logo.data.length, type: logo.type, via: "script" } as never)})`;
  console.log(`logo ${slug}: ${logo.type}, ${(logo.data.length / 1024).toFixed(1)} kB, ${logo.hash}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
