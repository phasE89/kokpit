/**
 * The last resort when the phone with the authenticator app and the recovery codes are both gone: turns the second
 * factor off straight in the database and ends every session (the password is asked again everywhere).
 * Whoever can run this holds the database — the root of trust of the installation anyway.
 *   DATABASE_URL=postgres://… npm run second-factor-off
 */
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { forceSecondFactorOff } from "../src/lib/data/secondFactor.ts";
import type { Sql } from "../src/lib/db.ts";

loadEnv();
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is missing.");
  process.exit(1);
}
const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice: () => {} }) as unknown as Sql;
try {
  const was = await forceSecondFactorOff(sql);
  console.log(was ? "The second factor is off. Every session ended: log in with the password and set it up again in Settings."
                  : "The second factor was not on. Nothing changed.");
} finally {
  await sql.end();
}
