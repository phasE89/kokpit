import { defineConfig } from "@playwright/test";

const BASE = process.env.E2E_BASE ?? "http://localhost:57473";
// E2E_LOOK=klubovna runs every scenario in the Klubovna look (the device cookie is there before the first request).
const LOOK = process.env.E2E_LOOK;
const storageState = LOOK ? { cookies: [{ name: "kokpit-look", value: LOOK, domain: new URL(BASE).hostname, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" as const }], origins: [] } : undefined;

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: [["list"]],
  outputDir: "test-results",
  use: { baseURL: BASE, locale: "cs-CZ", timezoneId: "Europe/Prague", trace: "retain-on-failure", storageState },
  projects: [
    { name: "telefon", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: "pocitac", use: { viewport: { width: 1280, height: 900 } } },
    // iPhone in WebKit — run on demand: E2E_PROJECTS=iphone (phone-only specs)
    { name: "iphone", use: { browserName: "webkit", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
});
