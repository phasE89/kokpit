/** Termíny as a calendar: days picked by a tap, what each day holds (termíny, done, mass mails), the list by weeks. */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 720;
async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}
async function projectToken() {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`;
  await sql.end();
  return token;
}
const prague = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(d);

test("kalendář: dnešek vybraný, rozesílky u dne, klepnutí na jiný den ukáže jeho obsah", async ({ page, request }) => {
  const token = await projectToken();
  const today = prague();
  const tomorrow = prague(new Date(Date.now() + 86_400_000));
  // mass mails of today and a planned one tomorrow, the way a project's mailing script sends them (a "Maily" tile)
  expect((await request.put("/api/v1/items", { headers: { authorization: `Bearer ${token}` }, data: [{
    key: "s-pripominky-e2e", kind: "tile", grp: "Maily", title: "Připomínky oddílům",
    body: { value: "běží", detail: { serie: [{ label: "CZ", body: [{ den: today, value: 130 }] }] } } }, {
    key: "s-rozesilky-e2e", kind: "tile", grp: "Maily", title: "Rozesílky po dnech",
    body: { value: "dnes 213", detail: { rozesilky: [
      { den: today, pocet: 130, text: "130 připomínek oddílům (CZ)" },
      { den: today, pocet: 83, text: "83 mailů vedoucím", nazev: "Prosba o minutku" },
      { den: tomorrow, pocet: 120, text: "120 připomínek oddílům (CZ)", plan: true }] } } }] })).status()).toBe(200);
  await login(page);
  await page.goto("/p/vyletnik/terminy");
  const cal = page.locator("section.cal");
  await expect(cal).toBeVisible();
  const grid = cal.locator(".cal-month-grid"); // the whole month on a phone too (5. 12. 2026)
  await expect(cal.locator(".cal-week-grid, .cal-toggle")).toHaveCount(0);
  const todayCell = grid.locator(".cal-day.today");
  await expect(todayCell).toHaveAttribute("aria-selected", "true");
  await expect(todayCell).toHaveAttribute("aria-label", /rozesláno 213 mailů/);
  await expect(todayCell.locator(".cal-mail:not(.plan)")).toHaveCount(1);
  await expect(page.locator(".cal-dayview .cal-mails li")).toHaveText(["130 připomínek oddílům (CZ)", "83 mailů vedoucím · Prosba o minutku"]);
  for (const b of await grid.locator(".cal-day").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(isPhone(page) ? 43 : 44);
  // another day by a tap: its content (tomorrow: planned mails)
  const next = grid.locator(".cal-day[aria-label*='v plánu 120']");
  if (await next.count()) { // tomorrow can be in the next month
    await next.first().click();
    await expect(page.locator(".cal-dayview .cal-mails li.plan")).toHaveText("plán: 120 připomínek oddílům (CZ)");
  }
  // next month and back, "Dnes"
  await page.getByRole("button", { name: "Další měsíc" }).click();
  await page.getByRole("button", { name: "Dnes" }).click();
  await expect(page.locator(".cal-month-grid .cal-day.today")).toHaveAttribute("aria-selected", "true");
  // the list keeps its rows (by weeks) and nothing overflows
  await expect(page.locator(".cal-list li.row").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
