/**
 * Nastavení → Upozornění: the device row (Zapnout where the browser can, the home-screen hint on an iPhone in Safari)
 * and a switch per project that the server keeps (all devices).
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}
async function pushOf(slug: string) {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const [r] = await sql`select push from projects where slug = ${slug}`;
  await sql.end();
  return r.push as boolean;
}

test("upozornění: přepínač u projektu platí po načtení i na serveru; zařízení jde zapnout", async ({ page, context }) => {
  await login(page);
  await page.goto("/nastaveni");
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Upozornění" }) });
  await expect(section).toBeVisible();
  await expect(section.getByText("Upozornění na tomto zařízení")).toBeVisible();
  // headless Chromium blocks notifications: the row says where to allow them, no button
  await expect(section).toContainText("v nastavení zařízení zakázaná");
  await expect(section.getByRole("button", { name: "Zapnout" })).toHaveCount(0);
  // a browser that has not been asked yet (headless Chromium cannot grant it, so the state is pretended)
  await context.addInitScript(() => Object.defineProperty(Notification, "permission", { configurable: true, get: () => "default" }));
  await page.reload();
  await expect(section.getByRole("button", { name: "Zapnout" })).toBeVisible();
  const sw = section.getByRole("switch", { name: "Upozornění: Výletník" });
  await expect(sw).toBeChecked();
  const box = (await section.locator("label.push-project").first().boundingBox())!;
  expect(box.height, "řádek na dotyk").toBeGreaterThanOrEqual(44);
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect.poll(() => pushOf("vyletnik")).toBe(false);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Upozornění: Výletník" })).not.toBeChecked();
  await page.getByRole("switch", { name: "Upozornění: Výletník" }).click();
  await expect.poll(() => pushOf("vyletnik")).toBe(true);
});

async function iphone(browser: Browser, baseURL: string) {
  const ctx = await browser.newContext({
    baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "cs-CZ",
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  });
  return ctx;
}

test("upozornění na iPhonu v Safari: návod Přidat na plochu místo tlačítka", async ({ browser, baseURL }) => {
  const ctx = await iphone(browser, baseURL as string);
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/nastaveni");
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Upozornění" }) });
  await expect(section.locator(".push-howto")).toContainText("Sdílet → Přidat na plochu");
  await expect(section.getByRole("button", { name: "Zapnout" })).toHaveCount(0);
  // the project switches are there anyway (they hold for every device)
  await expect(section.getByRole("switch", { name: "Upozornění: Výletník" })).toBeChecked();
  await ctx.close();
});
