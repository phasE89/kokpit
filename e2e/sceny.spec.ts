/**
 * Scenes (Noční stůl): looks on the Klubovna layout with their own stylesheet and photographs
 * (src/app/looks/<id>.css). Each switches on in Settings, is kept with the account and rendered by the server before
 * first paint; its pictures load; and what could be opened in Klubovna can still be opened — nothing covers the
 * controls, nothing overflows the phone, a message can be typed. The whole suite also runs in a scene on demand:
 * E2E_LOOK=stul npm run e2e.
 */
import { expect, test, type Page } from "@playwright/test";
import { SCENES } from "./look";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 720;
const panel = (page: Page) => page.locator("dialog.detail-panel[open]");
const NAME: Record<(typeof SCENES)[number], string> = { stul: "Noční stůl" };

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
async function unfold(page: Page, panelSel: string) {
  if (!isPhone(page)) return;
  const t = page.locator(`${panelSel} .kp-toggle`).first();
  await t.waitFor();
  if ((await t.getAttribute("aria-expanded")) === "false") await t.click();
}
const pickLook = (page: Page, name: string) => page.getByRole("group", { name: "Styl" }).getByRole("button", { name, exact: true });

test.skip(!!process.env.E2E_LOOK, "přepíná vzhled sama");

for (const id of SCENES) {
  test(`${NAME[id]}: zapnout v Nastavení, server ji vykreslí, obrázky se načtou, všechno jde otevřít; zpět na Klasický`, async ({ page, context }) => {
    // every picture and font the pages ask for, wherever it points: a scene's photographs must come and none may be
    // missing (an address the build did not rewrite ends outside /_next/static/media/, at the login redirect)
    const media: { url: string; status: number }[] = [];
    page.on("response", (r) => { if (/\.(webp|avif|png|jpe?g|woff2)(\?|$)/.test(r.url())) media.push({ url: r.url(), status: r.status() }); });

    await login(page);
    await page.goto("/nastaveni");
    await expect(pickLook(page, NAME[id])).toBeVisible();
    await noOverflow(page, "Nastavení · Klasický (čtyři vzhledy v přepínači)");
    await pickLook(page, NAME[id]).click();
    await expect(page.locator("html")).toHaveAttribute("data-look", "klubovna");
    await expect(page.locator("html")).toHaveAttribute("data-tema", id);
    await expect(pickLook(page, NAME[id])).toHaveAttribute("aria-pressed", "true");
    expect((await context.cookies()).find((c) => c.name === "kokpit-look")?.value).toBe(id);
    await noOverflow(page, `Nastavení · ${id}`);

    // the server sends the scene itself (no flash of Klubovna): raw HTML
    await expect.poll(async () => (await (await page.request.get("/p/vyletnik")).text()).match(/<html[^>]*>/)?.[0] ?? "").toMatch(new RegExp(`data-tema="${id}"`));
    expect((await (await page.request.get("/p/vyletnik")).text()).match(/<html[^>]*>/)?.[0]).toMatch(/data-look="klubovna"/);

    // Přehled: the headline and the waiting list, a row opens its detail
    await page.goto("/");
    const main = page.locator("section.kp-main");
    await expect(main.getByRole("heading", { name: "Všechny projekty" })).toBeAttached();
    await expect(page.locator("header.phead").getByText(/Čeká na tebe/)).toBeVisible();
    const row = main.locator("li.row").first();
    await expect(row).toBeVisible();
    await noOverflow(page, `Přehled · ${id}`);
    // a row opens its detail and its answer can be pressed (nothing of the scene lies over them)
    await row.locator(".row-actions button").first().click({ trial: true });
    await row.locator("button.row-open").click();
    await expect(panel(page)).toBeVisible();
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    // a scene is a picture: at least one photograph of the build came, and none is missing
    await expect.poll(() => media.filter((m) => m.url.includes("/_next/static/media/") && /\.(webp|avif|png|jpe?g)(\?|$)/.test(m.url) && m.status === 200).length).toBeGreaterThan(0);

    // into a project the way the owner goes: the left panel (computer) / the bottom bar after the switcher (phone)
    if (isPhone(page)) {
      await page.locator(".topbar .switcher").click();
      await page.locator("html[data-drawer] aside.rail").getByRole("link", { name: /^Výletník — Zprávy/ }).click();
      await expect(page).toHaveURL(/\/p\/vyletnik\/zpravy$/);
      const bar = page.locator("nav.bottombar");
      await expect(bar).toBeVisible();
      await bar.getByRole("link", { name: /^Teď/ }).click();
    } else {
      await page.locator("aside.rail").getByRole("link", { name: "Výletník — Teď", exact: true }).click();
    }
    await expect(page).toHaveURL(/\/p\/vyletnik$/);
    await expect(page.locator("section.kp-main").getByRole("heading", { name: /Čeká na tebe/ })).toBeVisible();
    await expect(page.locator("section.kp-main li.row").first()).toBeVisible();
    await noOverflow(page, `Teď · ${id}`);

    // the objects of the desk still open what they stand for
    await unfold(page, "section.kp-ticket");
    await page.locator("button.ticket").click();
    await expect(panel(page)).toBeVisible();
    await noOverflow(page, `detail · ${id}`);
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    await unfold(page, "section.kp-pile");
    await page.locator("button.pile-card.top").click();
    await expect(panel(page)).toBeVisible();
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);

    // the cards of the project (computer: the tabs themselves are clicked; phone: the bottom bar and "Víc")
    if (!isPhone(page)) {
      const tabs = page.locator("nav.tabs");
      for (const [label, url] of [["Úkoly", /\/ukoly$/], ["Čísla", /\/cisla$/], ["Zprávy", /\/zpravy$/]] as const) {
        await tabs.getByRole("tab", { name: new RegExp(`^${label}`) }).click();
        await expect(page).toHaveURL(url);
        await noOverflow(page, `${label} · ${id}`);
      }
    } else {
      const bar = page.locator("nav.bottombar");
      await bar.getByRole("button").last().click(); // "Víc"
      const sheet = page.locator("dialog.sheet[open]");
      await expect(sheet).toBeVisible();
      await sheet.getByRole("link", { name: /Plán/ }).click();
      await expect(page).toHaveURL(/\/plan$/);
      await noOverflow(page, `Plán · ${id}`);
      await page.locator("nav.bottombar").getByRole("link", { name: /^Zprávy/ }).click();
      await expect(page).toHaveURL(/\/zpravy$/);
    }

    // Zprávy: the conversation is readable, a message can be typed, the quick answers and Send can be pressed
    const box = page.getByRole("textbox", { name: "Zpráva pro Clauda" });
    await expect(box).toBeVisible();
    await box.fill("Zkouška psaní ve vzhledu");
    await expect(box).toHaveValue("Zkouška psaní ve vzhledu");
    await page.getByRole("button", { name: "Odeslat" }).click({ trial: true });
    await box.fill("");
    await noOverflow(page, `Zprávy · ${id}`);

    for (const path of ["/p/vyletnik/navrhy", "/p/vyletnik/terminy", "/p/vyletnik/stav", "/p/vyletnik/zaznam", "/novy-projekt"]) {
      await page.goto(path);
      await page.waitForTimeout(250);
      await noOverflow(page, `${path} · ${id}`);
    }
    expect(media.filter((m) => m.status !== 200 && m.status !== 304), "chybějící soubory vzhledu").toEqual([]);

    // back to Klasický — from inside the scene (its Settings must work too)
    await page.goto("/nastaveni");
    await pickLook(page, "Klasický").click();
    await expect(page.locator("html")).not.toHaveAttribute("data-look", /./);
    await expect(page.locator("html")).not.toHaveAttribute("data-tema", /./);
    expect((await context.cookies()).find((c) => c.name === "kokpit-look")?.value ?? "").toBe("");
  });
}
