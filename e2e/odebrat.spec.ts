/**
 * Odebrat projekt z Kokpitu: from a project Nastavení opens that project's row by itself; "Odebrat z Kokpitu" asks
 * first, the project leaves the panel and its token stops working; "Vrátit do Kokpitu" under Odebrané brings it back.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;

test("odebrat z Kokpitu a vrátit", async ({ page, request }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
  await page.goto("/p/ukazka");
  if (isPhone(page)) await page.getByRole("button", { name: /přepnout projekt/ }).click();
  await page.locator("aside.rail").getByRole("link", { name: /Nastavení/ }).click();
  await expect(page).toHaveURL(/\/nastaveni$/);
  // the row of the project we came from is open — and the page still opens at its top, not at that row
  const remove = page.getByRole("button", { name: "Odebrat z Kokpitu" });
  await expect(remove).toHaveCount(1);
  expect(await page.evaluate(() => window.scrollY), "Nastavení se otevírá odshora").toBe(0);
  // a fresh token of the project, to see it stop and work again
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Přegenerovat token" }).click();
  const box = page.locator(".token-box");
  await expect(box).toContainText(/kk_[A-Za-z0-9_-]{43}/);
  const auth = { headers: { authorization: `Bearer ${(await box.textContent())?.match(/kk_[A-Za-z0-9_-]{43}/)?.[0]}` } };
  // Zrušit keeps it
  page.once("dialog", (d) => { expect(d.message()).toContain("Nic se nemaže"); void d.dismiss(); });
  await remove.click();
  await expect(page.locator("details.fold", { hasText: "Odebrané" })).toHaveCount(0);
  expect((await request.get("/api/v1/project", auth)).status()).toBe(200);
  // OK removes it
  page.once("dialog", (d) => void d.accept());
  await remove.click();
  const gone = page.locator("details.fold", { hasText: "Odebrané (1)" });
  await expect(gone).toBeVisible();
  await expect(page.locator("aside.rail .proj-row", { hasText: "Ukázk" })).toHaveCount(0);
  expect((await request.get("/api/v1/project", auth)).status()).toBe(401);
  // and back, without a question
  await gone.locator("summary").click();
  await gone.getByRole("button", { name: /^Upravit / }).click();
  await gone.getByRole("button", { name: "Vrátit do Kokpitu" }).click();
  await expect(page.locator("details.fold", { hasText: "Odebrané" })).toHaveCount(0);
  expect((await request.get("/api/v1/project", auth)).status()).toBe(200);
});
