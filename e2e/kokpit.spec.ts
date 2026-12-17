/**
 * Browser scenarios on the dev seed (scripts/e2e.sh seeds a fresh database for each viewport).
 * Projects: telefon 390 × 844, pocitac 1280 × 900.
 */
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { DESK_RUN } from "./look";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
const panel = (page: Page) => page.locator("dialog.detail-panel[open]");

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

/** Against the device width, not innerWidth: on a phone a too-wide element zooms the layout out and innerWidth grows. */
async function noOverflow(page: Page, what: string) {
  const vw = page.viewportSize()?.width ?? 0;
  const over = await page.evaluate((w) => Math.max(document.documentElement.scrollWidth, window.innerWidth) - w, vw);
  expect(over, `vodorovné přetečení: ${what}`).toBeLessThanOrEqual(0);
}

/** The nearest dated things on Přehled: the list under the 14 days, in Klubovna the lines under the ticket. */
async function nearest(page: Page) {
  if (!DESK_RUN) return page.locator(".next-item").first();
  await unfold(page, "section.kp-ticket");
  return page.locator("section.kp-ticket button.fx").first();
}

/** Klubovna on a phone folds the desk panels into their strip; the toggle appears once the page is hydrated. */
async function unfold(page: Page, panelSel: string) {
  if (!DESK_RUN || (page.viewportSize()?.width ?? 1000) >= 720) return;
  const t = page.locator(`${panelSel} .kp-toggle`);
  await t.waitFor();
  if ((await t.getAttribute("aria-expanded")) === "false") await t.click();
}

async function openTab(page: Page, label: string) {
  if (isPhone(page)) {
    const bar = page.locator("nav.bottombar");
    // count() does not wait: right after a navigation the bar may not be there yet and the tab would be looked for
    // under "Víc" (flaky in the Klubovna run) — wait for the bar's first link first
    await bar.getByRole("link").first().waitFor();
    const direct = bar.getByRole("link", { name: new RegExp(`^${label}`) });
    if (await direct.count()) await direct.first().click();
    else {
      await bar.getByRole("button").last().click();
      await page.locator("dialog.sheet[open]").getByRole("link", { name: new RegExp(label) }).click();
    }
  } else {
    await page.locator("nav.tabs").getByRole("tab", { name: new RegExp(`^${label}`) }).click();
  }
}

/** Phone: outside a project the top bar opens "Kam", inside a project its header band does (one bar, not two). */
const switcher = (page: Page) => page.locator(".topbar .switcher, .phead .proj-switch");

/** Computer: the project's name in the left panel opens Teď (the rest of its row Zprávy — e2e/menu.spec.ts). Phone: the
 *  whole row is one target, Zprávy; Teď is then the bottom bar's. */
async function openProject(page: Page, name: string) {
  if (isPhone(page)) {
    await switcher(page).click();
    await page.locator("html[data-drawer] aside.rail[aria-label=Navigace]").getByRole("link", { name: new RegExp(`^${name} — Zprávy`) }).click();
    await expect(page).toHaveURL(/\/zpravy$/);
    await openTab(page, "Teď");
  } else {
    await page.locator("aside.rail").getByRole("link", { name: `${name} — Teď`, exact: true }).click();
  }
}

test("přihlášení: špatné heslo, pak správné; bez přihlášení nic", async ({ page }) => {
  await page.goto("/p/vyletnik/cisla");
  await expect(page).toHaveURL(/\/prihlaseni$/);
  await expect(page.locator("body")).not.toContainText("Výletník");
  await page.fill("#heslo", "spatne-heslo");
  await page.click("button[type=submit]");
  await expect(page.locator("#login-err")).toHaveText("Heslo nesedí.");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Čeká na tebe");
  await noOverflow(page, "přehled");
});

test("brzda přihlášení po 5 špatných pokusech", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-real-ip": `10.77.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}` } });
  const page = await ctx.newPage();
  await page.goto("/prihlaseni");
  for (let i = 0; i < 5; i++) {
    await page.fill("#heslo", `spatne-${i}`);
    await page.click("button[type=submit]");
    await expect(page.locator("#login-err")).toHaveText("Heslo nesedí.");
  }
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await expect(page.locator("#login-err")).toContainText("Příliš mnoho pokusů");
  await ctx.close();
});

test("přehled: rozhodnout v řádku, vzít zpět; detail rozhodnutí, napsat jinak", async ({ page }) => {
  await login(page);
  const list = page.locator("section[aria-label='Co čeká na tebe'] > ul");
  const row = list.locator("> li.row", { hasText: "Zdražit předplatné od ledna?" });
  await row.getByRole("button", { name: "Zdražit o 10 %" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Odesláno Claudovi" });
  await expect(toast).toBeVisible();
  await expect(list.locator("> li.row", { hasText: "Zdražit předplatné" })).toHaveCount(0);
  await toast.getByRole("button", { name: "Vzít zpět" }).click();
  await expect(list.locator("> li.row", { hasText: "Zdražit předplatné" })).toHaveCount(1);
  // tap on the row = its detail, in the address
  await list.locator("> li.row", { hasText: "Zdražit předplatné" }).locator(".row-open").click();
  await expect(panel(page)).toBeVisible();
  await expect(page).toHaveURL(/\?d=[0-9a-f-]{36}$/);
  await expect(panel(page)).toContainText("Návrh");
  await expect(panel(page).getByRole("button", { name: "Zrušit tarif" })).toBeVisible();
  // one field under the options (5. 12. 2026): what is written goes to the item's thread, the decision stays open
  await expect(panel(page).getByRole("button", { name: "Napsat jinak…" })).toHaveCount(0);
  await expect(panel(page).locator("form.msg-compose")).toHaveCount(1);
  const ask = panel(page).locator(".dp-ask form.msg-compose");
  await ask.getByPlaceholder("Napsat jinak nebo se zeptat…").fill("Zdražit až od března?");
  await ask.getByRole("button", { name: "Odeslat" }).click();
  await expect(panel(page).locator(".dp-ask-list li.msg.me")).toContainText("Zdražit až od března?");
  await expect(panel(page).locator(".dp-answer")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Zrušit tarif" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(list.locator("> li.row", { hasText: "Zdražit předplatné" })).toHaveCount(1);
});

test("detail z každého místa; Zpět zavře a stránka se neposune; odkaz s detailem", async ({ page }) => {
  await login(page);
  // nearest things on Přehled → detail; closing returns exactly where the page was
  const first = await nearest(page);
  await first.evaluate((e) => e.scrollIntoView({ block: "center" }));
  const y0 = await page.evaluate(() => window.scrollY);
  await first.click();
  await expect(panel(page)).toBeVisible();
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(y0);
  // event detail with its related todo (from the Termíny tab)
  await page.goto("/p/vyletnik/terminy");
  const item = page.locator(".cal-list li.row", { hasText: "Prosba o minutku" }).locator(".row-open");
  await page.waitForLoadState("networkidle");
  await item.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(200);
  const y = await page.evaluate(() => window.scrollY);
  await item.click();
  await expect(panel(page)).toContainText("O co jde");
  await expect(panel(page)).toContainText(/v.8:32/);
  await panel(page).getByRole("button", { name: /Zkontrolovat doručení/ }).click();
  await expect(panel(page).locator(".dp-title")).toContainText("Zkontrolovat doručení");
  await page.goBack();
  await expect(panel(page).locator(".dp-title")).toContainText("Prosba o minutku");
  const url = page.url();
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  // the address with a detail opens it directly
  await page.goto(url);
  await expect(panel(page)).toContainText("O co jde");
  await page.locator("dialog.detail-panel[open]").getByRole("button", { name: "Zavřít" }).click();
  await expect(panel(page)).toHaveCount(0);
  // a day in the strip → the day's list
  await page.goto("/?vyber=1");
  await unfold(page, "section.kp-days");
  await page.locator("button.tl-day").first().click();
  await expect(panel(page).locator("li.row").first()).toBeVisible();
  await page.keyboard.press("Escape");
  // todo row → detail with actions
  await page.goto("/p/vyletnik/ukoly");
  await page.locator("li.row", { hasText: "Svaz turistů: napsat Claudovi" }).locator(".row-open").click();
  await expect(panel(page).getByRole("button", { name: "Hotovo" })).toBeVisible();
  await panel(page).getByRole("button", { name: "Upravit" }).click();
  await expect(panel(page).getByLabel("Poznámka")).not.toHaveValue("");
  await page.keyboard.press("Escape");
  // status tile → structured detail: numbers, chart, table; no page overflow at 390 px
  await page.goto("/p/vyletnik/stav");
  await page.locator("button.tile", { hasText: "Připomínky oddílům" }).click();
  await expect(panel(page).locator(".dp-summary")).toContainText("Dnes");
  await expect(panel(page).locator(".dp-bars svg")).toBeVisible();
  await panel(page).getByText(/^Tabulka/).click();
  await expect(panel(page).locator("table")).toContainText("30. 11.");
  await noOverflow(page, "detail dlaždice");
  await page.keyboard.press("Escape");
  // log line → detail
  await page.goto("/p/vyletnik/zaznam");
  await page.locator(".tl-item", { hasText: "Android 1.0.2 sestaven" }).click();
  await expect(panel(page)).toContainText("Čeká na nahrání do Google Play");
  await page.keyboard.press("Escape");
  // plan card → area detail
  await page.goto("/p/vyletnik/plan");
  await page.locator("button.plan-card", { hasText: "Rakousko" }).click();
  await expect(panel(page)).toContainText("Další krok");
  await expect(panel(page).locator(".progress")).toBeVisible();
  await noOverflow(page, "detail plánu");
});

test("úkoly: přidat Enterem, odškrtnout, smazat vlastní; karty v adrese", async ({ page }) => {
  await login(page);
  await openProject(page, "Výletník");
  await expect(page).toHaveURL(/\/p\/vyletnik$/);
  await openTab(page, "Úkoly");
  await expect(page).toHaveURL(/\/p\/vyletnik\/ukoly$/);
  await page.getByLabel("Nový úkol").fill("Zkušební úkol z e2e");
  await page.getByLabel("Nový úkol").press("Enter");
  const row = page.locator("li.row", { hasText: "Zkušební úkol z e2e" });
  await expect(row).toBeVisible();
  await expect(row).not.toHaveClass(/is-pending/, { timeout: 10_000 });
  await row.getByRole("checkbox", { name: /Hotovo: Zkušební úkol/ }).click();
  await expect(page.locator(".rows > li.row:not(.closed)", { hasText: "Zkušební úkol z e2e" })).toHaveCount(0);
  await page.reload();
  await page.getByText(/^Hotové \(/).click();
  await page.locator("details[open] li.row", { hasText: "Zkušební úkol z e2e" }).locator(".row-open").click();
  page.once("dialog", (d) => d.accept());
  await panel(page).getByRole("button", { name: "Smazat" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator("li.row", { hasText: "Zkušební úkol z e2e" })).toHaveCount(0);
  await openTab(page, "Čísla");
  await expect(page).toHaveURL(/\/cisla$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/ukoly$/);
  await openProject(page, "Ukázkový projekt");
  await expect(page).toHaveURL(/\/p\/ukazka$/);
});

test("čísla: za den (dlaždice, oblasti, rozsah), celkem (KPI, vývoj, přírůstky, podíl oblastí); nic nepřetéká", async ({ page }) => {
  await login(page);
  await page.goto("/p/vyletnik/cisla");
  // with a board (cisla-prehled.spec) "Přehled" comes first; this test is about the per-day and total views
  const perDay = page.getByRole("button", { name: "Za den", exact: true });
  await expect(perDay).toBeVisible(); // shown once the board is known (no placeholder any more)
  await perDay.click();
  await expect(perDay).toHaveAttribute("aria-pressed", "true");
  const teams = page.locator("article.dtile", { has: page.getByRole("heading", { name: "Trasy s popisem" }) });
  await expect(teams).toBeVisible();
  await expect(teams.locator(".dtile-big")).toContainText("dnes");
  await expect(teams.locator(".chart svg rect[fill='var(--bar)'], .chart svg rect[fill='var(--amber)']").first()).toBeVisible();
  const before = await teams.locator(".dtile-total").textContent();
  await teams.getByRole("button", { name: /^Slovensko:/ }).click();
  await expect(teams.getByRole("button", { name: /^Slovensko:/ })).toHaveAttribute("aria-pressed", "true");
  await expect(teams.locator(".dtile-total")).not.toHaveText(before ?? "");
  await page.getByRole("group", { name: "Období" }).getByRole("button", { name: "6 týdnů" }).click();
  await expect(teams.locator(".chart svg text").last()).toBeVisible();
  await noOverflow(page, "čísla za den");
  await page.getByRole("group", { name: "Pohled" }).getByRole("button", { name: "Celkem" }).click();
  await expect(page.locator(".chart svg").first()).toBeVisible();
  await expect(page.locator("#inc-title")).toHaveText("Přírůstek za den");
  await expect(page.locator(".share")).toBeVisible();
  await page.getByRole("button", { name: /^Oddíly s vedoucím:/ }).click();
  await expect(page.locator("#chart-title")).toContainText("Oddíly");
  for (const tab of ["", "/ukoly", "/plan", "/cisla", "/terminy", "/stav", "/zaznam"]) {
    await page.goto(`/p/vyletnik${tab}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(300);
    await noOverflow(page, `vyletnik${tab}`);
  }
  for (const p of ["/?vyber=1", "/nastaveni", "/novy-projekt", "/p/ukazka", "/p/ukazka/cisla"]) {
    await page.goto(p);
    await page.waitForLoadState("networkidle");
    await noOverflow(page, p);
  }
});

test("nový projekt: token jednou, logo PNG ano, SVG ne", async ({ page }) => {
  await login(page);
  await page.goto("/novy-projekt");
  await expect(page.getByText("Ze složky projektu")).toBeVisible();
  await page.waitForLoadState("networkidle"); // hydrated: a fold opened before would be closed again by React
  await page.getByText("Založit ručně").click();
  await page.getByLabel("Název").fill(`Test ${test.info().project.name}`);
  await page.getByRole("button", { name: "Vytvořit projekt" }).click();
  const box = page.locator(".token-box");
  await expect(box).toContainText(/"token": "kk_[A-Za-z0-9_-]{43}"/);
  const token = (await box.textContent())?.match(/kk_[A-Za-z0-9_-]{43}/)?.[0] as string;
  await page.locator("input[type=file]").setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
  await expect(page.locator(".logo-row .err")).toContainText("SVG ne");
  await page.locator("input[type=file]").setInputFiles({ name: "obrazek.png", mimeType: "image/png", buffer: Buffer.from("<html>není obrázek</html>") });
  await expect(page.locator(".logo-row .err")).toBeVisible();
  await page.locator("input[type=file]").setInputFiles("public/icon-512.png");
  await expect(page.locator(".logo-row img.pmark-img")).toBeVisible();
  await page.getByRole("button", { name: "Otevřít projekt" }).click();
  await expect(page.locator("h1")).toContainText("Test");
  // a project just added waits for its session's first setup: an hourglass, one panel; the owner may skip it
  await expect(page.locator(".phead .pmark-setup, .tabs-proj .pmark-setup").filter({ visible: true }).first()).toBeVisible();
  await page.locator(".setup-panel").getByRole("button", { name: "Zobrazit projekt i tak" }).click();
  await expect(page.locator(".setup-panel")).toHaveCount(0);
  await expect(page.locator(".phead img.pmark-img, .tabs-proj img.pmark-img").filter({ visible: true }).first()).toBeVisible();
  await page.goto("/nastaveni");
  await expect(page.locator("body")).not.toContainText(token);
  const r = await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${token}` } });
  expect((await r.json()).slug).toBe(`test-${test.info().project.name}`);
});

test("tmavý režim a odhlášení", async ({ page }) => {
  test.skip(DESK_RUN, "Klubovna má jednu pevnou paletu, přepínač světlý/tmavý v ní není");
  await login(page);
  await page.goto("/nastaveni");
  await page.getByRole("group", { name: "Vzhled" }).getByRole("button", { name: "Tmavý" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("group", { name: "Vzhled" }).getByRole("button", { name: "Podle systému" }).click();
  await page.locator("main").getByRole("button", { name: "Odhlásit", exact: true }).click();
  await page.waitForURL(/\/prihlaseni$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/prihlaseni$/);
});

test("hromadné maily: popisky u sloupců, klepnutí ukáže den, pás týdnů", async ({ page }) => {
  await login(page);
  await page.goto("/p/vyletnik/stav");
  await page.locator("button.tile", { hasText: "Hromadné maily" }).click();
  const p = panel(page);
  const wk = p.locator(".wk");
  await expect(wk).toBeVisible();
  await expect(wk.locator(".wk-sq")).toHaveCount(16);
  expect(await wk.locator(".wk-sq.gap").count()).toBeGreaterThan(0);
  await expect(p.locator(".dp-bars .t-ev").first()).toBeVisible();
  await p.locator(".dp-bars svg g").first().click();
  await expect(p.locator(".dp-bars-info")).toContainText("Výzva vedoucím");
  await wk.locator(".wk-sq.gap").first().click(); // a week with no mail (which one shifts with the calendar)
  await expect(wk.locator(".wk-info")).toContainText("nic");
  await noOverflow(page, "hromadné maily");
});

test("úvodní adresa otevře naposledy otevřený projekt; Přehled zůstane dostupný", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Čeká na tebe"); // no cookie yet: the overview
  await openProject(page, "Výletník");
  await expect(page).toHaveURL(/\/p\/vyletnik/);
  // the page remembers the project in a cookie after it renders (slow machines: wait for it)
  await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "kokpit-posledni")?.value).toBe("vyletnik");
  await page.goto("/");
  await expect(page).toHaveURL(/\/p\/vyletnik$/);
  await page.waitForLoadState("networkidle"); // hydrated: a tap on the switcher before that is lost (a busy computer)
  // the way back to the overview, also after a reload
  if (isPhone(page)) {
    await switcher(page).click();
    await page.locator("html[data-drawer] aside.rail[aria-label=Navigace]").getByRole("link", { name: /Přehled/ }).click();
  } else {
    await page.locator("aside.rail").getByRole("link", { name: /Přehled/ }).click();
  }
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Čeká na tebe");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Čeká na tebe");
});

test("hlavička projektu na telefonu je zároveň přepínač: jeden pruh, nízký, tečka zvlášť", async ({ page }) => {
  await login(page);
  await page.goto("/p/vyletnik");
  const band = page.locator(".phead-wrap");
  if (!isPhone(page)) {
    // computer: the rail switches projects, the header stays logo + name + dot
    await expect(page.locator(".phead .proj-switch")).toBeHidden();
    await expect(page.locator(".phead").getByRole("button", { name: "Obnovit" })).toBeHidden();
    return;
  }
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Výletník");
  const box = (await band.boundingBox())!;
  expect(box.height, "pruh nejvýš ~64 px").toBeLessThanOrEqual(64);
  for (const b of [page.locator(".phead .proj-switch"), page.locator(".phead .sdot"), page.locator(".phead").getByRole("button", { name: "Obnovit" })]) {
    const r = (await b.boundingBox())!;
    expect(r.height, "cíl na dotyk").toBeGreaterThanOrEqual(40);
  }
  // the dot shows the session state, it does not open the switcher
  await page.locator(".phead .sdot").click();
  await expect(page.locator(".phead .tip-bubble.show")).toBeVisible();
  await expect(page.locator("html[data-drawer] aside.rail[aria-label=Navigace]")).toHaveCount(0);
  // tapping the name opens "Kam" (the switch button's hit area lies over the whole band, hence force)
  await page.getByRole("heading", { level: 1 }).click({ force: true });
  const sheet = page.locator("html[data-drawer] aside.rail[aria-label=Navigace]");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("link", { name: /Výletník/ })).toHaveAttribute("aria-current", "page");
  await sheet.getByRole("link", { name: /Přehled/ }).click();
  await expect(page).toHaveURL(/\/\?vyber=1$/);
  await expect(page.locator(".topbar .switcher")).toBeVisible();
  // the band stays on top while scrolling
  await page.goto("/p/vyletnik");
  await expect(band).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  expect(await band.evaluate((e) => Math.round(e.getBoundingClientRect().top))).toBe(0);
  await noOverflow(page, "hlavička projektu");
});

test("telefon: levý panel tlačítkem i tahem od levého okraje, zavře se tažením zpět, klepnutím vedle i Esc", async ({ page }) => {
  test.skip(!isPhone(page), "jen telefon");
  await login(page);
  await page.goto("/p/vyletnik");
  await page.waitForLoadState("networkidle"); // hydrated: the header button opens the panel
  const panel = page.locator("aside.rail[aria-label=Navigace]");
  await expect(panel).toBeHidden();
  // the header button
  await switcher(page).click();
  await expect(page.locator("html")).toHaveAttribute("data-drawer", "");
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("role", "dialog");
  for (const name of [/Přehled/, /Výletník/, /Přidat projekt/, /Nastavení/]) await expect(panel.getByRole("link", { name })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Odhlásit" })).toBeVisible();
  await expect(page.locator("main")).toHaveJSProperty("inert", false); // main sits in an inert column, not itself
  expect(await page.evaluate(() => (document.querySelector(".app > *:not(.rail):not(.drawer-scrim)") as HTMLElement).inert)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).not.toHaveAttribute("data-drawer", /.*/);
  await expect(panel).toBeHidden();
  // a tap beside it
  await switcher(page).click();
  await expect(panel).toBeVisible();
  await page.mouse.click(370, 400);
  await expect(panel).toBeHidden();
  // a drag right from the screen's left edge opens it (11. 12. 2026; the touch is taken from the system's "back");
  // a drag back on the open panel closes it — synthetic touches, the same in Chromium and WebKit
  const drag = (from: number, to: number) => page.evaluate(([a, b]) => {
    const pt = (x: number) => new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 420 });
    document.dispatchEvent(new TouchEvent("touchstart", { touches: [pt(a)], bubbles: true, cancelable: true }));
    for (let i = 1; i <= 8; i++) document.dispatchEvent(new TouchEvent("touchmove", { touches: [pt(a + ((b - a) * i) / 8)], bubbles: true }));
    document.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [pt(b)], bubbles: true }));
  }, [from, to]);
  await drag(4, 300);
  await expect(page.locator("html")).toHaveAttribute("data-drawer", "");
  await expect(panel).toBeVisible();
  await drag(250, 20);
  await expect(page.locator("html")).not.toHaveAttribute("data-drawer", /.*/);
  // going somewhere closes it
  await switcher(page).click();
  await panel.getByRole("link", { name: /Nastavení/ }).click();
  await expect(page).toHaveURL(/\/nastaveni$/);
  await expect(panel).toBeHidden();
});

test("Přehled, karta projektu: „Claude neběží · čeká N“ má svůj řádek a nepřekrývá počet ani tečku relace", async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const [before] = await sql`select heartbeat_at from projects where slug = 'vyletnik'`;
  try {
    // the session last checked in two hours ago and work waits for it: the alert shows
    await sql`update projects set heartbeat_at = now() - interval '2 hours' where slug = 'vyletnik'`;
    await login(page);
    await unfold(page, "section.kp-projects");
    const card = page.locator(".pcard", { hasText: "Výletník" }).first();
    const alert = card.locator(".sdot-alert");
    await expect(alert).toContainText("Claude neběží · čeká");
    await alert.scrollIntoViewIfNeeded();
    const box = async (sel: string) => (await card.locator(sel).first().boundingBox())!;
    const a = await box(".sdot-alert");
    for (const sel of [".count.big", ".sdot", ".pcard-name"]) {
      const b = await box(sel);
      const apart = a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;
      expect(apart, `„Claude neběží“ překrývá ${sel}`).toBe(true);
    }
    await noOverflow(page, "karta projektu s „Claude neběží“");
  } finally {
    await sql`update projects set heartbeat_at = ${before.heartbeat_at} where slug = 'vyletnik'`;
    await sql.end();
  }
});
