/**
 * Look (styl): Klasický stays the default; Klubovna switches on in Settings, is kept with the account (and a cookie
 * copy) and rendered by the server before first paint; its desk on Teď shows the waiting list first, the ticket, the pile,
 * the clipping, the scoreboard and the country cards — each opens what it stands for; nothing overflows the phone.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 720;
const panel = (page: Page) => page.locator("dialog.detail-panel[open]");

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
/** On a phone the desk panels are folded into their strip: open one by tapping it. */
async function unfold(page: Page, title: RegExp) {
  if (!isPhone(page)) return;
  const t = page.locator("section.kp").filter({ has: page.getByRole("heading", { name: title }) }).locator(".kp-toggle").first();
  await t.waitFor(); // the toggle appears once the page is hydrated
  if ((await t.getAttribute("aria-expanded")) === "false") await t.click();
}

test.skip(!!process.env.E2E_LOOK, "vlastní přepínání vzhledu; ve sběhu s předvoleným vzhledem nemá smysl");

test("Klubovna: zapnout v Nastavení, server ji vykreslí hned, stůl na Teď, zpět na Klasický", async ({ page, context }) => {
  await login(page);
  await page.goto("/p/vyletnik");
  await expect(page.locator("html")).not.toHaveAttribute("data-look", /./);
  await expect(page.locator(".desk")).toHaveCount(0);

  // the look is switched only in Nastavení, not in the rail
  await expect(page.locator("aside.rail").getByRole("button", { name: /Styl/ })).toHaveCount(0);
  await page.goto("/nastaveni");
  await page.getByRole("group", { name: "Styl" }).getByRole("button", { name: "Klubovna" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-look", "klubovna");
  expect((await context.cookies()).find((c) => c.name === "kokpit-look")?.value).toBe("klubovna");
  await expect(page.getByRole("group", { name: "Vzhled" })).toHaveCount(0); // light/dark belongs to Klasický

  // the server already sends the look (no flash): raw HTML of the page
  const html = await (await page.request.get("/p/vyletnik")).text();
  expect(html).toMatch(/<html[^>]*data-look="klubovna"/);

  await page.goto("/p/vyletnik");
  const main = page.locator("section.kp-main");
  await expect(main.getByRole("heading", { name: /Čeká na tebe/ })).toBeVisible();
  // what waits is first on the page (above every other panel)
  const firstPanel = await page.locator("section.kp").evaluateAll((els) => {
    const vis = els.filter((e) => (e as HTMLElement).offsetParent !== null);
    vis.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    return vis[0]?.classList.contains("kp-main");
  });
  expect(firstPanel).toBe(true);
  await expect(main.locator("li.row").first()).toBeVisible();
  await noOverflow(page, "Teď v Klubovně");

  // ticket → its detail
  await unfold(page, /Příští termín/);
  await page.locator("button.ticket").click();
  await expect(panel(page)).toBeVisible();
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);

  // pile → the top decision's detail
  await unfold(page, /K rozhodnutí/);
  const pileTop = page.locator("button.pile-card.top");
  await expect(pileTop).toBeVisible();
  await pileTop.click();
  await expect(panel(page)).toBeVisible();
  await page.goBack();

  // country card → plan detail
  await unfold(page, /Země/);
  await page.locator("button.cc", { hasText: "Rakousko" }).click();
  await expect(panel(page)).toBeVisible();
  await page.goBack();

  // scoreboard → Čísla
  await unfold(page, /Čísla/);
  await page.locator("a.board").click();
  await expect(page).toHaveURL(/\/p\/vyletnik\/cisla$/);
  await noOverflow(page, "Čísla v Klubovně");

  // the other tabs keep working in the look
  for (const path of ["/p/vyletnik/navrhy", "/p/vyletnik/zpravy", "/p/vyletnik/ukoly", "/p/vyletnik/plan", "/?vyber=1"]) {
    await page.goto(path);
    await page.waitForTimeout(300);
    await noOverflow(page, path);
  }
  await expect(page.locator("section.kp-main").getByRole("heading", { name: "Všechny projekty" })).toBeVisible();

  // back to Klasický: cookie gone, Teď as before
  await page.goto("/nastaveni");
  await page.getByRole("group", { name: "Styl" }).getByRole("button", { name: "Klasický" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-look", /./);
  expect((await context.cookies()).find((c) => c.name === "kokpit-look")?.value ?? "").toBe("");
  await page.goto("/p/vyletnik");
  await expect(page.locator(".desk")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: /Čeká na tebe/ })).toBeVisible();
});

test("Klubovna na telefonu: složené panely ukážou hlavní údaj, klepnutí je rozbalí a pamatují si to", async ({ page }) => {
  test.skip(!isPhone(page), "jen telefon");
  await login(page);
  // the look is kept with the account (migration 014): switched in Nastavení, not by a cookie
  await page.goto("/nastaveni");
  await page.getByRole("group", { name: "Styl" }).getByRole("button", { name: "Klubovna" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-look", "klubovna");
  await page.goto("/p/vyletnik");
  const pile = page.locator("section.kp-pile");
  const toggle = pile.getByRole("button", { expanded: false });
  await expect(toggle).toBeVisible();
  await expect(toggle).toContainText(/\d/); // the count is in the strip even when folded
  await expect(pile.locator("button.pile-card.top")).toBeHidden();
  const box = await toggle.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(pile.locator("button.pile-card.top")).toBeVisible();
  await page.reload();
  await expect(page.locator("section.kp-pile button.pile-card.top")).toBeVisible();
  // back to Klasický for the scenarios after this one
  await page.goto("/nastaveni");
  await page.getByRole("group", { name: "Styl" }).getByRole("button", { name: "Klasický" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-look", /./);
});
