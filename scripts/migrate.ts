/**
 * Applies db/migrations/*.sql in name order, each in its own transaction, recording them in `schema_migrations`.
 * Idempotent: applied files are skipped; an advisory lock keeps two runs from racing.
 *   DATABASE_URL=postgres://… npm run db:migrate
 */
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import postgres from "postgres";
import { loadEnv } from "./env.ts";

loadEnv();
// Prefer the direct (unpooled) connection for DDL when the platform provides one (Neon via Vercel).
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is missing.");
  process.exit(1);
}
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} });
const dir = resolve(import.meta.dirname, "..", "db", "migrations");

try {
  await sql`select pg_advisory_lock(727001)`;
  await sql`create table if not exists schema_migrations (
    version text primary key, checksum text not null, applied_at timestamptz not null default now())`;
  const done = new Map((await sql`select version, checksum from schema_migrations`).map((r) => [r.version as string, r.checksum as string]));
  const files = readdirSync(dir).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
  let applied = 0;
  for (const f of files) {
    const text = readFileSync(resolve(dir, f), "utf8");
    const sum = createHash("sha256").update(text).digest("hex");
    const version = f.replace(/\.sql$/, "");
    if (done.has(version)) {
      if (done.get(version) !== sum) console.warn(`note: ${f} changed since it was applied (checksum differs) — a new change belongs in a new migration`);
      continue;
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (version, checksum) values (${version}, ${sum})`;
    });
    console.log(`applied: ${f}`);
    applied++;
  }
  console.log(applied ? `done, migrations applied: ${applied}` : "the database is up to date");
} catch (e) {
  console.error("Migration failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await sql`select pg_advisory_unlock(727001)`.catch(() => {});
  await sql.end();
}
