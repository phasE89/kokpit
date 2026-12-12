/**
 * Tabulka: the Klasický board inside a spreadsheet window (src/app/looks/tabulka.css, src/components/app/Sheet.tsx).
 * It switches on in Settings and the server renders it before first paint, with a neutral browser tab; its frame is
 * there (title bar, formula bar, column letters, sheet tabs, status bar) and every frame control that can be
 * clicked does what it says; a row opens, a decision's answer can be pressed, a message can be typed, the projects
 * and cards switch; nothing overflows the phone; and it switches back to Klasický from inside.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
const panel = (page: Page) => page.locator("dialog.detail-panel[open]");
const pickLook = (page: Page, name: string) => page.getByRole("group", { name: "Styl" }).getByRole("button", { name, exact: true });

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}
async function noOverflow(page: Page, what: string) {
  const vw = page.viewportSize()?.width ?? 0;
  const over = await page.evaluate((w) => Math.max(document.documentElement.scrollWidth, window.innerWidth) - w, vw);
  expect(over, `vodorovné přetečení: ${what}`).toBeLessThanOrEqual(0);
}
/** The fixed frame must not lie over the first line of the page. */
async function notCovered(page: Page, what: string) {
  const gap = await page.evaluate(() => {
    const top = document.querySelector(".xl-top")?.getBoundingClientRect().bottom ?? 0;
    // the first element that is drawn: a hidden one has an empty box at 0, 0
    const first = [...document.querySelectorAll("#obsah .phead > *, #obsah [role=tabpanel] > *")]
      .map((e) => e.getBoundingClientRect())
      .find((r) => r.height > 0);
    return first ? first.top - top : 0;
  });
  expect(gap, `rám zakrývá obsah: ${what}`).toBeGreaterThanOrEqual(-1);
}

test.skip(!!process.env.E2E_LOOK, "přepíná vzhled sama");

test("Tabulka: zapnout v Nastavení, rám tabulky, všechno jde otevřít a odpovědět; zpět na Klasický", async ({ page, context }) => {
  await login(page);
  await page.goto("/nastaveni");
  await pickLook(page, "Tabulka").click();
  await expect(page.locator("html")).toHaveAttribute("data-look", "tabulka");
  await expect(page.locator("html")).not.toHaveAttribute("data-tema", /./);
  await expect(pickLook(page, "Tabulka")).toHaveAttribute("aria-pressed", "true");
  expect((await context.cookies()).find((c) => c.name === "kokpit-look")?.value).toBe("tabulka");
  await noOverflow(page, "Nastavení · tabulka");

  // the server sends the look itself, and the tab is a document, not Kokpit
  await expect.poll(async () => (await (await page.request.get("/p/vyletnik")).text()).match(/<html[^>]*>/)?.[0] ?? "").toMatch(/data-look="tabulka"/);
  const html = await (await page.request.get("/p/vyletnik")).text();
  expect(html).toMatch(/<title>Rozpis prací\.ods<\/title>/);
  expect(html).toMatch(/<link rel="icon" href="\/tabulka\.svg"/);
  expect((await page.request.get("/tabulka.svg")).status()).toBe(200);

  // Přehled: the frame and the sheet
  await page.goto("/");
  await expect(page).toHaveTitle(/Rozpis prací\.ods$/);
  await expect(page.locator(".xl-top .xl-title")).toBeVisible();
  await expect(page.locator(".xl-fbar")).toBeVisible();
  await expect(page.locator(".xl-cols")).toBeVisible();
  await expect(page.locator(".xl-fbar .xl-fx-text")).not.toHaveText(""); // the first line of the page: the date, a notice or the headline
  await notCovered(page, "Přehled");
  await noOverflow(page, "Přehled · tabulka");
  const row = page.locator("#obsah li.row").first();
  await expect(row).toBeVisible();
  // the formula bar names the row under the pointer
  if (!isPhone(page)) {
    await row.locator(".row-title").hover();
    await expect(page.locator(".xl-namebox")).toHaveText(/^B\d+$/);
    await expect(page.locator(".xl-fx-text")).not.toHaveText("");
  }
  await row.locator("button.row-open").click();
  await expect(panel(page)).toBeVisible();
  await noOverflow(page, "detail · tabulka");
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);

  // into a project by its sheet tab; the cards (computer: the row of tabs; phone: the bottom bar, the cards as sheets)
  await page.locator(".xl-sheets").getByRole("link", { name: /^Výletník/ }).click();
  await expect(page).toHaveURL(/\/p\/vyletnik/);
  if (isPhone(page)) {
    await page.locator("nav.bottombar").getByRole("link", { name: /^Teď/ }).click();
  } else {
    await page.locator("nav.tabs").getByRole("tab", { name: /^Teď/ }).click();
  }
  await expect(page).toHaveURL(/\/p\/vyletnik$/);
  await notCovered(page, "Teď");
  await noOverflow(page, "Teď · tabulka");

  // a decision's answer is a button that can be pressed (nothing of the frame lies over it)
  const decision = page.locator("#obsah li.row:has(.row-actions button)").first();
  await expect(decision).toBeVisible();
  await decision.locator(".row-actions button").first().click({ trial: true });

  // the status bar (computer): what waits (the usage limits appear there only once a session has reported them)
  if (!isPhone(page)) await expect(page.locator(".xl-status")).toContainText("Čeká:");

  // Zprávy: a message can be typed, a picture can be added, Send can be pressed; the field is not under the frame
  if (isPhone(page)) await page.locator("nav.bottombar").getByRole("link", { name: /^Zprávy/ }).click();
  else await page.locator("nav.tabs").getByRole("tab", { name: /^Zprávy/ }).click();
  await expect(page).toHaveURL(/\/zpravy$/);
  const box = page.getByRole("textbox", { name: "Zpráva pro Clauda" });
  await expect(box).toBeVisible();
  await box.fill("Zkouška psaní v tabulce");
  await expect(box).toHaveValue("Zkouška psaní v tabulce");
  await page.getByRole("button", { name: "Odeslat" }).click({ trial: true });
  await box.fill("");
  const under = await page.evaluate(() => {
    const dock = document.querySelector(".msgs > .msgs-dock")?.getBoundingClientRect();
    const frame = document.querySelector(".xl-bottom, nav.bottombar");
    const top = [...document.querySelectorAll(".xl-bottom, nav.bottombar")].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top);
    return dock && frame ? dock.bottom - Math.min(...top) : 0;
  });
  expect(under, "pole zprávy pod spodním rámem").toBeLessThanOrEqual(1);
  await noOverflow(page, "Zprávy · tabulka");

  for (const path of ["/p/vyletnik/ukoly", "/p/vyletnik/plan", "/p/vyletnik/navrhy", "/p/vyletnik/cisla", "/p/vyletnik/terminy", "/p/vyletnik/stav", "/p/vyletnik/zaznam", "/novy-projekt"]) {
    await page.goto(path);
    await page.waitForTimeout(250);
    await noOverflow(page, `${path} · tabulka`);
  }

  // the frame's own controls: Soubor (computer) and the drawer with the left menu (phone)
  if (isPhone(page)) {
    await page.locator(".xl-burger").click();
    await expect(page.locator("html[data-drawer] aside.rail")).toBeVisible();
    await page.locator("html[data-drawer] aside.rail").getByRole("link", { name: "Nastavení" }).click();
  } else {
    await page.locator(".xl-file").click();
    await page.locator(".xl-menu").getByRole("link", { name: "Nastavení" }).click();
  }
  await expect(page).toHaveURL(/\/nastaveni$/);

  // back to Klasický from inside the look: the frame and the tab's name go with it
  await pickLook(page, "Klasický").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-look", /./);
  await expect(page.locator(".xl-top")).toHaveCount(0);
  await expect(page).toHaveTitle(/Kokpit$/);
  expect((await context.cookies()).find((c) => c.name === "kokpit-look")?.value ?? "").toBe("");
});
