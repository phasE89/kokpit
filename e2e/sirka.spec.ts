/**
 * Nothing on a phone may be wider than the screen (5. 12. 2026: the Zprávy thread got wider than an iPhone because of
 * a one-line progress sentence). Every tab, with a long progress line and long messages present.
 */
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;

test("telefon: žádná karta není širší než obrazovka", async ({ page, request }) => {
  test.skip((page.viewportSize()?.width ?? 1000) >= 720, "jen telefon");
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")} where slug = 'vyletnik'`;
  const [p] = await sql`select id from projects where slug = 'vyletnik'`;
  const [m] = await sql`insert into items (project_id, kind, title, body, created_by, status) values (${p.id}, 'msg', 'Dlouhá', ${sql.json({ text: "Dlouhá zpráva bez mezer: " + "x".repeat(120) })}, 'martin', 'done') returning id::text`;
  await sql.end();
  const auth = { authorization: `Bearer ${token}` };
  expect((await request.post("/api/v1/progress", { headers: auth, data: { item: m.id, veta: "Profil trasy nasazen, kontrola produkce běží a ještě dlouho poběží, až do večera", pct: 90 } })).status()).toBe(200);
  expect((await request.post("/api/v1/messages", { headers: auth, data: { text: "https://your-kokpit.example/p/vyletnik/zpravy?" + "a".repeat(150) } })).status()).toBe(201);
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
  for (const tab of ["", "/zpravy", "/ukoly", "/cisla", "/terminy", "/stav", "/plan"]) {
    await page.goto(`/p/vyletnik${tab}`);
    await page.waitForTimeout(1200);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `karta ${tab || "/"}`).toBeLessThanOrEqual(0);
    // anything past the right edge that no scrolling/clipping box of its own holds (a strip that scrolls sideways is fine)
    const wide = await page.evaluate(() => {
      const held = (e: Element) => {
        for (let a = e.parentElement; a && a.id !== "obsah"; a = a.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX)) return true;
        return false;
      };
      return [...document.querySelectorAll("#obsah *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1
        && getComputedStyle(e).position !== "fixed" && !e.closest(".rail, dialog") && !held(e)).slice(0, 3).map((e) => e.className.toString() || e.tagName);
    });
    expect(wide, `přečnívá na ${tab || "/"}`).toEqual([]);
  }
});
