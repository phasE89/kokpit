/**
 * Prints a KOKPIT_PASSWORD_HASH for a password read from stdin (never from arguments — they end up in shell history
 * and process lists). The password itself is never printed.
 *   npm run --silent hash-password            (type the password, Enter; input is hidden on a terminal)
 *   printf '%s' "$HESLO" | npm run --silent hash-password
 */
import { hashPassword } from "../src/lib/auth/password.ts";

async function readSecret(): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  }
  process.stderr.write("Heslo (nezobrazuje se): ");
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let pw = "";
    stdin.on("data", (ch: string) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") { stdin.setRawMode(false); stdin.pause(); process.stderr.write("\n"); resolve(pw); return; }
        if (c === "\u0003") { process.stderr.write("\n"); process.exit(130); }
        if (c === "\u007f" || c === "\b") pw = pw.slice(0, -1); else pw += c;
      }
    });
  });
}

const pw = await readSecret();
try {
  process.stdout.write(`${await hashPassword(pw)}\n`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
