// Word count of the visible text (innerText of <main> + navigation) per screen and width → for the "less text" pass.
//   BASE=… PW=… node e2e/words.mjs
import { chromium } from "@playwright/test";
const BASE = process.env.BASE ?? "http://localhost:57471";
const screens = ["/", "/p/vyletnik", "/p/vyletnik/ukoly", "/p/vyletnik/plan", "/p/vyletnik/navrhy", "/p/vyletnik/cisla", "/p/vyletnik/terminy", "/p/vyletnik/stav", "/p/vyletnik/zaznam", "/nastaveni"];
const browser = await chromium.launch();
for (const [name, viewport] of [["telefon", { width: 390, height: 844 }], ["pocitac", { width: 1280, height: 900 }]]) {
  const page = await (await browser.newContext({ viewport })).newPage();
  await page.goto(`${BASE}/prihlaseni`);
  await page.fill("#heslo", process.env.PW);
  await page.click("button[type=submit]");
  await page.waitForURL(`${BASE}/`);
  const out = [];
  for (const s of screens) {
    await page.goto(BASE + s);
    await page.waitForTimeout(700);
    const n = await page.evaluate(() => (document.querySelector("main")?.innerText ?? "").split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length);
    out.push(`${s} ${n}`);
  }
  console.log(name, out.join(" | "));
}
await browser.close();
