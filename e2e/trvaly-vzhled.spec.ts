/**
 * Appearance is kept with the account (migration 014): after the device forgets (Safari drops a cookie written by
 * JavaScript after 7 days, an update, another device) the server still renders the chosen look and theme before the
 * first paint. The app icon follows the choice in the page head and the manifest; the icon files are public.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

test.skip(!!process.env.E2E_LOOK, "přepíná vzhled sám");

test("vzhled přežije ztrátu kopie v zařízení; tmavý režim i Klubovna z účtu, bez probliknutí", async ({ page, context }) => {
  await login(page);
  await page.goto("/nastaveni");
  await page.getByRole("group", { name: "Vzhled", exact: true }).getByRole("button", { name: "Tmavý" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(800); // the save goes to the server
  // the device forgets: localStorage cleared, the look cookie gone (only the session stays)
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // straight from the server (no script needed): the raw HTML already says dark
  const html = await (await page.request.get("/nastaveni")).text();
  expect(html).toMatch(/<html[^>]*data-theme="dark"/);
  await page.getByRole("group", { name: "Styl" }).getByRole("button", { name: "Klubovna" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-look", "klubovna");
  await page.waitForTimeout(800);
  await context.clearCookies({ name: "kokpit-look" });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-look", "klubovna");
  expect(await (await page.request.get("/nastaveni")).text()).toMatch(/<html[^>]*data-look="klubovna"/);
  // back: Klasický, follow the system
  await page.getByRole("group", { name: "Styl" }).getByRole("button", { name: "Klasický" }).click();
  await page.getByRole("group", { name: "Vzhled", exact: true }).getByRole("button", { name: "Podle systému" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-look", /./);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
});

test("ikona aplikace: výběr v Nastavení mění hlavičku stránky i manifest; soubory ikon jsou veřejné", async ({ page, playwright }) => {
  await login(page);
  await page.goto("/nastaveni");
  const icons = page.getByRole("radiogroup", { name: "Ikona aplikace" });
  await expect(icons.getByRole("radio")).toHaveCount(4);
  await expect(icons.getByRole("radio", { name: "Noční" })).toHaveAttribute("aria-checked", "true"); // the default
  await expect(page.locator("link[rel=apple-touch-icon]")).toHaveAttribute("href", "/ikony/navy-180.png");
  // the "i": what to do on the phone
  await page.getByRole("button", { name: "Kdy se změní na ploše" }).click();
  await expect(page.locator("#ikona-i")).toContainText("smažeš a znovu přidáš");
  await icons.getByRole("radio", { name: "Dřevo" }).click();
  await expect(icons.getByRole("radio", { name: "Dřevo" })).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator("link[rel=apple-touch-icon]")).toHaveAttribute("href", "/ikony/drevo-180.png");
  const manifest = await (await page.request.get("/manifest.webmanifest")).json() as { icons: { src: string; purpose?: string }[] };
  expect(manifest.icons.map((i) => i.src)).toEqual(["/ikony/drevo-192.png", "/ikony/drevo-512.png", "/ikony/drevo-512.png"]);
  // without a session: the icon files and the manifest load, other paths do not
  const anon = await playwright.request.newContext({ baseURL: process.env.E2E_BASE ?? "http://localhost:57473" });
  const img = await anon.get("/ikony/drevo-180.png", { maxRedirects: 0 });
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toContain("image/png");
  expect((await anon.get("/manifest.webmanifest", { maxRedirects: 0 })).status()).toBe(200);
  expect((await anon.get("/ikony/../nastaveni", { maxRedirects: 0 })).status()).not.toBe(200);
  await anon.dispose();
  // back to the default
  await page.goto("/nastaveni");
  await page.getByRole("radiogroup", { name: "Ikona aplikace" }).getByRole("radio", { name: "Noční" }).click();
  await page.waitForTimeout(800);
});
