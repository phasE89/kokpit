/**
 * A new build while the page is open (`/verze` faked by the browser): hidden or back and idle → reloads by itself,
 * exactly once (no loop, then only the bar); writing → the bar, „Načíst“ reloads and the draft is back; Obnovit reloads;
 * the bar goes away once the served build matches again.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
const OTHER = "0000000000ff";

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

/** Serve another build (or the real one again with `null`). */
async function fakeBuild(page: Page, build: string | null) {
  await page.unroute("**/verze");
  if (build) await page.route("**/verze", (r) => r.fulfill({ json: { build } }));
}

/** The page goes to the background (and, with `back`, comes back right after). */
async function setVisibility(page: Page, state: "hidden" | "visible") {
  await page.evaluate((st) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => st });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

/** A mark that a reload wipes. */
const mark = (page: Page) => page.evaluate(() => { (window as unknown as { __kpMark?: number }).__kpMark = 1; });
const marked = (page: Page) => page.evaluate(() => (window as unknown as { __kpMark?: number }).__kpMark === 1);

test("nová verze: na pozadí se načte sama, jen jednou; pak proužek; shoda proužek schová", async ({ page }) => {
  await login(page);
  await page.goto("/p/vyletnik");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Výletník");
  await page.waitForLoadState("networkidle"); // hydrated: the page hears that it went to the background
  const served = await (await page.request.get("/verze")).json();
  expect(served.build, "sestavení má identitu").toMatch(/^[0-9a-f]{12}$/);
  await fakeBuild(page, OTHER);
  await mark(page);
  // goes to the background → reloads by itself
  await Promise.all([page.waitForEvent("load"), setVisibility(page, "hidden")]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Výletník");
  expect(await marked(page)).toBe(false);
  // still old after that reload: no second reload, only the bar
  const bar = page.locator(".newver");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Je tu nová verze");
  await mark(page);
  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  await page.waitForTimeout(800);
  expect(await marked(page), "žádná smyčka načítání").toBe(true);
  // the served build matches again → the bar goes away
  await fakeBuild(page, null);
  await setVisibility(page, "hidden");
  await expect(bar).toHaveCount(0);
  expect(await marked(page)).toBe(true);
});

test("nová verze při psaní: jen proužek, Načíst načte a koncept zprávy zůstane", async ({ page }) => {
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const field = page.getByPlaceholder("Napiš Claudovi…");
  await field.fill("Rozepsaná zpráva před novou verzí");
  await fakeBuild(page, OTHER);
  await mark(page);
  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  const bar = page.locator(".newver");
  await expect(bar).toBeVisible();
  expect(await marked(page), "nenačte se pod rukou").toBe(true);
  const load = bar.getByRole("button", { name: "Načíst" });
  if (isPhone(page)) expect((await load.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await Promise.all([page.waitForEvent("load"), load.click()]);
  expect(await marked(page)).toBe(false);
  await expect(page.getByPlaceholder("Napiš Claudovi…")).toHaveValue("Rozepsaná zpráva před novou verzí");
  // the draft field on screen keeps the bar instead of reloading
  await expect(bar).toBeVisible();
  await page.getByPlaceholder("Napiš Claudovi…").fill("");
});

test("nová verze: Obnovit načte celou stránku", async ({ page }) => {
  test.skip(!isPhone(page), "na počítači tlačítko Obnovit není (data i nová verze se načítají samy, zbývá proužek)");
  await login(page);
  await page.goto("/p/vyletnik");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Výletník");
  await fakeBuild(page, OTHER);
  await mark(page);
  const button = page.locator(".phead").getByRole("button", { name: "Obnovit" });
  await Promise.all([page.waitForEvent("load"), button.click()]);
  expect(await marked(page)).toBe(false);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Výletník");
});

test("nová verze: co by se načtením ztratilo, drží stránku i po Obnovit (formulář nového projektu)", async ({ page }) => {
  await login(page);
  await page.goto("/novy-projekt");
  await page.waitForLoadState("networkidle"); // hydrated: a fold opened before would be closed again by React
  await page.getByText("Založit ručně").click();
  const name = page.locator("#new-name");
  await name.fill("Rozepsaný projekt");
  await name.blur();
  await fakeBuild(page, OTHER);
  await mark(page);
  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  await expect(page.locator(".newver")).toBeVisible();
  // a phone has Obnovit in the top bar; the computer's rail has none any more (data and versions load by themselves)
  if (isPhone(page)) await page.locator(".topbar").getByRole("button", { name: /Obnovit/ }).click();
  else await expect(page.locator("aside.rail").getByRole("button", { name: /Obnovit/ })).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(await marked(page)).toBe(true);
  await expect(name).toHaveValue("Rozepsaný projekt");
});
