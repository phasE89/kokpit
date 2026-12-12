// Screenshots of every screen in both widths and both themes → OUT (default e2e/test-results/snimky, git-ignored).
//   BASE=http://localhost:57471 PW=… [OUT=…] node e2e/shots.mjs [filter]
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:57471";
const PW = process.env.PW;
const OUT = process.env.OUT ?? new URL("./test-results/snimky", import.meta.url).pathname;
const only = process.argv[2];
mkdirSync(OUT, { recursive: true });

const views = [
  ["prehled", "/"],
  ["ted", "/p/vyletnik"],
  ["ukoly", "/p/vyletnik/ukoly"],
  ["plan", "/p/vyletnik/plan"],
  ["cisla", "/p/vyletnik/cisla"],
  ["terminy", "/p/vyletnik/terminy"],
  ["stav", "/p/vyletnik/stav"],
  ["zaznam", "/p/vyletnik/zaznam"],
  ["navrhy", "/p/vyletnik/navrhy"],
  ["ukazka", "/p/ukazka"],
  ["ukazka-cisla", "/p/ukazka/cisla"],
  ["nastaveni", "/nastaveni"],
  ["novy", "/novy-projekt"],
];
const sizes = [["telefon", { width: 390, height: 844 }, true], ["pocitac", { width: 1280, height: 900 }, false]];
const browser = await chromium.launch();
for (const scheme of ["light", "dark"]) {
  for (const [sname, viewport, mobile] of sizes) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, colorScheme: scheme, locale: "cs-CZ", timezoneId: "Europe/Prague" });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/prihlaseni`);
    if (!only || only === "login") await page.screenshot({ path: `${OUT}/login-${sname}-${scheme}.png` });
    await page.fill("#heslo", PW);
    await page.click("button[type=submit]");
    await page.waitForURL(`${BASE}/`);
    for (const [name, path] of views) {
      if (only && !name.startsWith(only)) continue;
      await page.goto(`${BASE}${path}`);
      await page.waitForTimeout(400);
      const over = await page.evaluate((w) => Math.max(document.documentElement.scrollWidth, window.innerWidth) - w, viewport.width);
      if (over > 0) console.log(`PŘETEČENÍ ${name} ${sname} ${scheme}: ${over}px`);
      await page.screenshot({ path: `${OUT}/${name}-${sname}-${scheme}.png`, fullPage: true });
      await page.screenshot({ path: `${OUT}/${name}-${sname}-${scheme}-obrazovka.png` });
    }
    // details: opened the way a person would (tap), photographed as the screen shows them
    const details = [
      ["detail-termin", "/p/vyletnik/terminy", ".cal-list li.row:has-text('Prosba o minutku') .row-open"],
      ["detail-rozhodnuti", "/p/vyletnik", "li.row:has-text('Vrbice') .row-open"],
      ["detail-dlazdice", "/p/vyletnik/stav", "button.tile:has-text('Připomínky oddílům')"],
      ["detail-plan", "/p/vyletnik/plan", "button.plan-card:has-text('Rakousko')"],
      ["detail-den", "/", "button.tl-day.today, button.tl-day >> nth=0"],
      ["detail-ukol", "/p/vyletnik/ukoly", "li.row:has-text('Svaz turistů') .row-open"],
      ["detail-navrh", "/p/vyletnik/navrhy", "button.idea-card:has-text('První termín')"],
    ];
    for (const [name, path, sel] of details) {
      if (only && !name.startsWith(only)) continue;
      await page.goto(`${BASE}${path}`);
      await page.waitForTimeout(300);
      await page.locator(sel).first().click();
      await page.waitForSelector("dialog.detail-panel[open]");
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/${name}-${sname}-${scheme}.png` });
      if (name === "detail-navrh") {
        await page.locator("dialog.detail-panel[open] .g-item").first().click();
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${OUT}/detail-navrh-zvetseni-${sname}-${scheme}.png` });
      }
    }
    if (!only || only === "matice") {
      if (!mobile) {
        await page.goto(`${BASE}/p/vyletnik/navrhy`);
        await page.getByRole("button", { name: "Přínos × pracnost" }).click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/navrhy-matice-${sname}-${scheme}.png`, fullPage: true });
      }
    }
    await ctx.close();
  }
}
await browser.close();
console.log("hotovo");
