/**
 * First setup of your own Kokpit: asks for a password and prints everything the server needs — the password hash,
 * the session secret and the web push keys — as lines for `.env.local` / the hosting's environment variables.
 * Nothing is sent anywhere; the password itself is never printed or stored.
 *   npm run setup                 (prints the lines)
 *   npm run setup -- --write      (also writes them to .env.local when that file does not exist yet)
 *   printf '%s\n' "$PASSWORD" en | npm run setup     (no terminal — an agent or a script: password, then language)
 */
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { hashPassword } from "../src/lib/auth/password.ts";

let piped: Promise<string[]> | undefined;
async function ask(question: string, hidden: boolean): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    // piped (an agent or a script runs the setup): the whole input is read once, one line per question; a question
    // past the last line gets an empty answer (the default)
    piped ??= new Promise<string[]>((res) => {
      let buf = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (c: string) => { buf += c; });
      stdin.on("end", () => res(buf.split("\n").map((l) => l.replace(/\r$/, ""))));
      stdin.resume();
    });
    return (await piped).shift() ?? "";
  }
  process.stderr.write(question);
  stdin.setRawMode(hidden);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((res) => {
    let s = "";
    const on = (ch: string) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") { stdin.off("data", on); if (hidden) stdin.setRawMode(false); stdin.pause(); if (hidden) process.stderr.write("\n"); res(s); return; }
        if (c === "\u0003") { process.stderr.write("\n"); process.exit(130); }
        if (c === "\u007f" || c === "\b") s = s.slice(0, -1); else s += c;
      }
    };
    stdin.on("data", on);
  });
}

const pw = await ask("Password for your Kokpit (hidden, at least 10 characters): ", true);
if (process.stdin.isTTY && (await ask("Once more: ", true)) !== pw) { console.error("The two passwords differ."); process.exit(1); }
if (pw.length < 10) { console.error("The password needs at least 10 characters."); process.exit(1); }
let hash: string;
try { hash = await hashPassword(pw); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
const langAns = (await ask("Language — en or cs [en]: ", false)).trim().toLowerCase();
const lang = langAns === "cs" ? "cs" : "en";
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Prague";
const vapid = (createRequire(import.meta.url)("web-push") as { generateVAPIDKeys: () => { publicKey: string; privateKey: string } }).generateVAPIDKeys();

const lines = [
  `KOKPIT_PASSWORD_HASH=${hash}`,
  `KOKPIT_SESSION_SECRET=${randomBytes(48).toString("base64url")}`,
  `KOKPIT_VAPID_PUBLIC=${vapid.publicKey}`,
  `KOKPIT_VAPID_PRIVATE=${vapid.privateKey}`,
  `KOKPIT_LANG=${lang}`,
  `KOKPIT_TZ=${tz}`,
];
const file = resolve(import.meta.dirname, "..", ".env.local");
if (process.argv.includes("--write")) {
  if (existsSync(file)) { console.error(".env.local already exists — not touching it. The lines:"); }
  else {
    writeFileSync(file, `DATABASE_URL=postgres://kokpit:kokpit@localhost:57470/kokpit\n${lines.join("\n")}\n`, { mode: 0o600 });
    console.error("Written to .env.local (with the local Docker database address). The same lines for your hosting:");
  }
}
console.log(lines.join("\n"));
console.error("\nAdd DATABASE_URL (your Postgres) next to them, then: npm run db:migrate");
