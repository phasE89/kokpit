/** Čísla · Přehled: the board the session sends is drawn in Kokpit's panels — increments, visits, hex coverage map,
 *  negotiations, growth, pages; "Přehled" first; nothing wider than the screen. */
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const day = (k: number) => new Date(Date.now() - k * 86_400_000).toISOString().slice(0, 10);

test("čísla: přehled jako dashboard projektu", async ({ page, request }) => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")} where slug = 'vyletnik'`;
  await sql.end();
  const board = {
    stav_k: new Date().toISOString(),
    prirustky: { radky: [{ nazev: "Vedoucí", celkem: 1125, dnes: 11, d7: 73, d30: 427 }, { nazev: "Trasy", celkem: 1450, dnes: 29, d7: 127, d30: 687, rozpad: [{ kod: "CZ", d30: 335 }, { kod: "SK", d30: 290 }] }] },
    navstevnost: { dny: Array.from({ length: 40 }, (_, i) => ({ den: day(39 - i), lide: 150 + ((i * 37) % 90), pocitac: 40 })), aplikace7: 337 },
    pokryti: { viewbox: [0, 0, 1000, 600], obrys: "M10 10L990 10L990 590L10 590Z", r: 26, bunky: [{ x: 200, y: 200, k: 1, okres: "Beroun" }, { x: 245, y: 200, k: 9, okres: "Praha" }],
      zeme: [{ kod: "CZ", okresy: 76, celkem: 77 }, { kod: "SK", okresy: 50, celkem: 79 }], top: [{ okres: "Praha-východ", kod: "CZ", tymy: 37 }], bez_okresu: 121 },
    domluvy: { ceka: 67, domluveno: 105, odmitnuto: 72, stazeno: 38, tydny: Array.from({ length: 8 }, (_, i) => ({ od: day(7 * (7 - i)), zadosti: 10 + i, domluveno: 3, ceka: 2 })) },
    rust: { dny: Array.from({ length: 31 }, (_, i) => ({ den: day(30 - i), tymy: 800 + i * 20, treneri: 700 + i * 14 })) },
    stranky: { radky: [{ nazev: "Kalendář", lide: 657 }, { nazev: "Úvod", lide: 314 }], celkem: 2046 },
  };
  expect((await request.put("/api/v1/board", { headers: { authorization: `Bearer ${token}` }, data: board })).status()).toBe(200);
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
  await page.goto("/p/vyletnik/cisla");
  await expect(page.getByRole("button", { name: "Přehled", exact: true })).toHaveAttribute("aria-pressed", "true");
  const nb = page.locator(".nb");
  for (const t of ["Přírůstky", "Návštěvnost", "Pokrytí", "Domluvy", "Stránky"]) await expect(nb.locator(".kp-title", { hasText: t })).toBeVisible();
  await expect(nb.locator(".nb-t tbody tr").first()).toContainText("1 125");
  await expect(nb.locator(".nb-t tr.split")).toHaveCount(0); // the split by country is not drawn (5. 12. 2026)
  await expect(nb.locator(".nb-map .hex path")).toHaveCount(2);
  await expect(nb.locator(".nb-map .hex path.h4")).toHaveCount(1);
  await expect(nb.locator(".nb-rows li").first()).toContainText("76");
  await expect(nb.locator(".nb-states")).toContainText("67");
  await expect(nb.locator(".nb-pages li").first()).toContainText("Kalendář");
  // the older views stay one tap away
  await page.getByRole("button", { name: "Celkem", exact: true }).click();
  await expect(nb).toHaveCount(0);
  await page.getByRole("button", { name: "Přehled", exact: true }).click();
  await expect(nb).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
