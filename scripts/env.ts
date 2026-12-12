/** Loads `.env.local` (then `.env`) into process.env for scripts, without overriding what is already set. */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function loadEnv(): void {
  for (const f of [".env.local", ".env"]) {
    const p = resolve(import.meta.dirname, "..", f);
    if (existsSync(p)) process.loadEnvFile(p);
  }
}
