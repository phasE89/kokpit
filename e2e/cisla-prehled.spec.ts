/** Čísla · Přehled: the board the session sends is drawn in Kokpit's panels — increments, the daily count under the
 *  session's own names, visits, hex coverage map, negotiations, growth, pages; "Přehled" first; nothing wider than the screen. */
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
    // days 0–32 hold nothing, the last seven hold 1 2 0 3 1 0 4 (= 11); the seven before them 0 (the arrow says ▲ 11)
    denne: { nazev: "Výlety", rady: ["domluvené výlety", "nové trasy", "žádosti", "přihlášky na srazy"],
      dny: Array.from({ length: 40 }, (_, i) => ({ den: day(39 - i), n: [i < 33 ? 0 : [1, 2, 0, 3, 1, 0, 4][i - 33], 2, i < 33 ? 1 : 0, 0] })) },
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
  for (const t of ["Přírůstky", "Výlety", "Návštěvnost", "Pokrytí", "Domluvy", "Stránky"]) await expect(nb.locator(".kp-title", { hasText: t })).toBeVisible();
  // the daily count: four sums of 7 days with the change against the 7 before, the days as a line
  const sums = nb.locator(".nb-day .nb-sums > div");
  await expect(sums).toHaveCount(4);
  await expect(sums.nth(0)).toContainText("11");
  await expect(sums.nth(0)).toContainText("domluvené výlety");
  await expect(sums.nth(0).locator("em")).toHaveText(/▲\s11/);
  await expect(sums.nth(1).locator("em")).toHaveText("=");
  await expect(sums.nth(2).locator("em")).toHaveText(/▼\s7/);
  expect((await nb.locator(".nb-day .nb-chart path.line").getAttribute("d"))?.match(/[ML]/g)?.join("")).toBe(`M${"L".repeat(29)}`);
  // the same day a week earlier is one dashed line across all 30 days (the board reaches 40 days back)
  expect((await nb.locator(".nb-day .nb-chart path.prev").getAttribute("d"))?.match(/[ML]/g)?.join("")).toBe(`M${"L".repeat(29)}`);
  await expect(nb.locator(".nb-day .nb-leg")).toContainText("o týden dřív");
  await expect(nb.locator(".nb-day .nb-chart rect.hit")).toHaveCount(30);
  await expect(nb.locator(".nb-day .nb-chart rect.hit").last().locator("title")).toHaveText(/: 4 · o týden dřív 0$/);
  // it stands right under the increments (a phone) or beside them (a computer), before the visits
  expect(await nb.locator("section").evaluateAll((all) => all.map((x) => x.className.match(/nb-\w+/)?.[0]))).toEqual(["nb-grow", "nb-day", "nb-vis", "nb-cov", "nb-dom", "nb-cum", "nb-top"]);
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
