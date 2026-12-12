/**
 * Návrhy (ideas): the tab, state bar and filters, the detail with an image in full screen, and the three answers —
 * Udělat appears in the session's /pending, Později does not, Vzít zpět removes it.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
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
/** Opens the tab the way a person does; `all` then switches the group to Vše (the tab opens on the review group). */
async function openIdeas(page: Page, all = true) {
  await page.goto("/p/vyletnik");
  if (isPhone(page)) {
    // Návrhy live under "Víc" on a phone
    await page.locator("nav.bottombar").getByRole("button").last().click();
    await page.locator("dialog.sheet[open]").getByRole("link", { name: /Návrhy/ }).click();
  } else {
    await page.locator("nav.tabs").getByRole("tab", { name: /^Návrhy/ }).click();
  }
  await expect(page).toHaveURL(/\/p\/vyletnik\/navrhy$/);
  await expect(page.locator("button.idea-card").first()).toBeVisible();
  if (all) {
    await page.getByLabel("Skupina").selectOption("vse");
    await expect(page).toHaveURL(/\?skupina=vse$/);
  }
}
const seg = (page: Page, label: string) => page.getByRole("group", { name: "Stav" }).getByRole("button", { name: new RegExp(`^${label} · \\d+$`) });

/** A fresh API token for the seeded project (the e2e database keeps no tokens). */
async function projectToken() {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`;
  await sql.end();
  return token;
}

/**
 * The session's /pending keys. A full run (both viewports, the Klubovna look) once in a few runs got a reply without
 * `pending` here (busy machine) and the poll died on it; a short retry on a non-200 keeps the check honest — a lasting
 * error still fails, with its status.
 */
async function pendingKeys(request: APIRequestContext, token: string): Promise<string[]> {
  let last = "";
  for (let i = 0; i < 5; i++) {
    const r = await request.get("/api/v1/pending", { headers: { authorization: `Bearer ${token}` } });
    if (r.ok()) return ((await r.json()).pending as { key: string }[]).map((p) => p.key);
    last = `${r.status()} ${(await r.text()).slice(0, 200)}`;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  throw new Error(`/pending: ${last}`);
}

test("návrhy: otevře se na skupině k posouzení, Projít je hlavní akce; jeden řádek ovládání", async ({ page }) => {
  await login(page);
  await openIdeas(page, false);
  const cards = page.locator("button.idea-card");
  // the review group (open ideas with own captions) is chosen by the data, not by its name
  await expect(page.getByLabel("Skupina")).toHaveValue("Hotovo k posouzení");
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({ hasText: "První termín" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Projít" })).toHaveClass(/btn-p/);
  // no legend under the bar any more: the bar and one row of controls, then the first card
  await expect(page.locator(".isb-legend, .isb-key")).toHaveCount(0);
  const tools = page.locator(".idea-tools");
  const pick = (await page.locator(".grp-pick").boundingBox())!, go = (await page.getByRole("button", { name: "Projít" }).boundingBox())!;
  expect(Math.abs(pick.y - go.y), "skupina a Projít v jednom řádku").toBeLessThan(12);
  const toolsBox = (await tools.boundingBox())!, first = (await cards.first().boundingBox())!;
  expect(first.y).toBeGreaterThan(toolsBox.y + toolsBox.height - 1);
  if (isPhone(page)) expect(first.y, "první návrh vysoko na telefonu").toBeLessThan(260);
  await noOverflow(page, "návrhy k posouzení");
  // a group where nothing awaits review: Projít is an ordinary button
  await page.getByLabel("Skupina").selectOption("Růst");
  await expect(page).toHaveURL(/\?skupina=R%C5%AFst$/);
  await expect(page.getByRole("button", { name: "Projít" })).not.toHaveClass(/btn-p/);
  await expect(cards.filter({ hasText: "Veřejná stránka výletu" })).toBeVisible();
  await expect(cards.filter({ hasText: "První termín" })).toHaveCount(0);
  // the address keeps the group across a reload
  await page.reload();
  await expect(page.getByLabel("Skupina")).toHaveValue("Růst");
  await expect(cards.filter({ hasText: "Veřejná stránka výletu" })).toBeVisible();
});

test("návrhy: pruh stavů je filtr i legenda; hotové a nedělat sbalené", async ({ page }) => {
  await login(page);
  await openIdeas(page);
  const cards = page.locator("button.idea-card");
  const bar = page.getByRole("group", { name: "Stav" });
  // six states with something in them (Vše), each a button with its name and count; no zero states
  await expect(bar.getByRole("button")).toHaveCount(6);
  await expect(seg(page, "Návrh")).toHaveAttribute("aria-pressed", "false");
  await expect(seg(page, "Návrh")).toHaveAccessibleName("Návrh · 9");
  for (const b of await bar.getByRole("button").all()) {
    const box = (await b.boundingBox())!;
    expect(box.height, "cíl na dotyk").toBeGreaterThanOrEqual(44);
    await expect(b.locator("b")).toBeVisible(); // the count is in the segment
  }
  // default: done and "no" are folded away
  await expect(cards.filter({ hasText: "Hvězdičky" })).toBeHidden();
  await expect(cards.filter({ hasText: "pozvat kolegy" })).toBeHidden();
  const fold = page.locator("details.fold").filter({ hasText: "Hotovo a nedělat" });
  await expect(fold).toContainText("(2)");
  // cards sorted by score: the first two are 10s
  await expect(cards.nth(0).locator(".score b")).toHaveText("10");
  await expect(cards.nth(1).locator(".score b")).toHaveText("10");
  await noOverflow(page, "návrhy");
  // a segment shows only that state (in the address too); again = all
  await seg(page, "Později").click();
  await expect(seg(page, "Později")).toHaveAttribute("aria-pressed", "true");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Poslat účastníkům");
  await expect(page).toHaveURL(/\?skupina=vse&stav=pozdeji$/);
  await seg(page, "Později").click();
  await expect(seg(page, "Později")).toHaveAttribute("aria-pressed", "false");
  await expect(cards.filter({ hasText: "První termín" })).toBeVisible();
  await expect(page).toHaveURL(/\?skupina=vse$/);
  // a shared link opens on the group and state; a detail opened over it does not move the grid
  await page.goto("/p/vyletnik/navrhy?skupina=Rychl%C3%A9%20v%C3%BDhry&stav=navrh");
  await expect(page.getByLabel("Skupina")).toHaveValue("Rychlé výhry");
  await expect(seg(page, "Návrh")).toHaveAttribute("aria-pressed", "true");
  await expect(cards).toHaveCount(3);
  await cards.filter({ hasText: "První termín" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(cards).toHaveCount(3);
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL(/stav=navrh$/);
  await expect(cards).toHaveCount(3);
  // the matrix only where it is readable
  await page.getByLabel("Skupina").selectOption("vse");
  const matrixBtn = page.getByRole("button", { name: "Přínos × pracnost" });
  if (isPhone(page)) await expect(matrixBtn).toBeHidden();
  else {
    await matrixBtn.click();
    await expect(page.locator(".matrix .mx-chip", { hasText: "První termín" })).toBeVisible();
    await page.locator(".matrix .mx-chip", { hasText: "První termín" }).click();
    await expect(panel(page)).toContainText("První termín hned po registraci");
  }
});

test("projít jednu skupinu odkazem relace (?projit=…&skupina=…)", async ({ page }) => {
  await login(page);
  await page.goto("/p/vyletnik/navrhy?projit=p-uvod&skupina=Hotovo%20k%20posouzen%C3%AD");
  const b = page.locator("dialog.browse[open]");
  await expect(b).toBeVisible();
  await expect(b.locator(".br-tt b")).toContainText("Úvod s živými čísly");
  await expect(b.locator(".br-count")).toHaveText(/\/ 3$/);
  await expect(b.getByRole("button", { name: "Nasadit" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.browse")).toHaveCount(0);
  await expect(page.getByLabel("Skupina")).toHaveValue("Hotovo k posouzení");
});

test("návrh: obrázek přes celou obrazovku; Udělat → /pending, Později ne, Vzít zpět", async ({ page, request }) => {
  const token = await projectToken();
  const pending = () => pendingKeys(request, token);
  expect(await pending()).not.toContain("n-r1");
  await login(page);
  await openIdeas(page);
  await page.locator("button.idea-card", { hasText: "První termín" }).click();
  const p = panel(page);
  await expect(p).toContainText("První termín hned po registraci");
  await expect(page).toHaveURL(/[?&]d=/);
  await expect(p.locator(".idea-head .score b")).toHaveText("10");
  await expect(p.locator(".metric")).toContainText("13 %");
  await expect(p.locator(".metric")).toContainText("30 %");
  await expect(p.locator("details.idea-sec").first()).toHaveAttribute("open", "");
  await noOverflow(page, "detail návrhu");
  // image: loaded from the private route, full screen, click toggles zoom, close returns to the detail
  const img = p.locator(".strip-box img").first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(400);
  await p.locator(".strip-box").first().click();
  const lb = page.locator("dialog.lightbox[open]");
  await expect(lb).toBeVisible();
  // pinch zoom allowed (pan-x pan-y pinch-zoom computes to "manipulation")
  expect(await lb.locator(".lb-scroll").evaluate((e) => getComputedStyle(e).touchAction)).toMatch(/pinch-zoom|manipulation/);
  await lb.locator("img").click();
  await expect(lb.locator(".lb-scroll.big")).toHaveCount(1);
  await lb.getByRole("button", { name: "Zavřít obrázek" }).click();
  await expect(lb).toHaveCount(0);
  await expect(p).toBeVisible();
  // Udělat → the session sees it
  await p.getByRole("button", { name: "Udělat" }).click();
  await expect(p.locator(".dp-answer")).toContainText("Udělat");
  await expect.poll(pending).toContain("n-r1");
  // Vzít zpět → gone
  await p.locator(".dp-answer").getByRole("button", { name: "Vzít zpět" }).click();
  await expect(p.locator(".dp-answer")).toHaveCount(0);
  await expect.poll(pending).not.toContain("n-r1");
  // Později → answered, but the session is not woken
  await p.getByRole("button", { name: "Později" }).click();
  await expect(p.locator(".dp-answer")).toContainText("Později");
  await page.waitForTimeout(300);
  expect(await pending()).not.toContain("n-r1");
  // the card shows the new state after closing the detail
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator("button.idea-card.s-later", { hasText: "První termín" })).toBeVisible();
});

test("návrhy se neukazují v Přehledu ani v Teď", async ({ page }) => {
  await login(page);
  await expect(page.locator("#obsah")).toBeVisible();
  await expect(page.locator("#obsah")).not.toContainText("První termín hned po registraci");
  await page.goto("/p/vyletnik");
  await expect(page.locator("#obsah .row").first()).toBeVisible();
  await expect(page.locator("#obsah")).not.toContainText("První termín hned po registraci");
});

/** Swipe on an element by synthetic touch events (Playwright's touchscreen only taps). */
async function swipe(page: Page, selector: string, dx: number, dy = 0) {
  await page.locator(selector).evaluate((el, [dx, dy]) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const t = (cx: number, cy: number) => new Touch({ identifier: 1, target: el, clientX: cx, clientY: cy });
    el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [t(x, y)], changedTouches: [t(x, y)] }));
    for (const f of [0.25, 0.5, 0.75, 1]) el.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, touches: [t(x + dx * f, y + dy * f)], changedTouches: [t(x + dx * f, y + dy * f)] }));
    el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [t(x + dx, y + dy)] }));
  }, [dx, dy]);
}

test("detail se 4 vysokými obrázky: pás, plná velikost, volby vidět do jednoho posunu", async ({ page }) => {
  await login(page);
  await openIdeas(page);
  await page.locator("button.idea-card", { hasText: "celý první týden" }).click();
  const p = panel(page);
  await expect(p.locator(".strip-item")).toHaveCount(4);
  await expect(p.locator(".strip-count")).toHaveText("1 / 4");
  // sharp: every image is the full file (780 px wide), not the 480 px card thumbnail
  await expect.poll(() => p.locator(".strip-box img").first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(780);
  for (const src of await p.locator(".strip-box img").evaluateAll((a) => a.map((i) => i.getAttribute("src")))) expect(src).not.toContain("?t=");
  // the three answers are on screen at once, or after at most one screen of scrolling
  const btn = p.getByRole("button", { name: "Udělat" });
  const vh = page.viewportSize()!.height;
  const top = await btn.evaluate((b) => b.getBoundingClientRect().bottom);
  expect(top).toBeLessThanOrEqual(vh * 2);
  await btn.scrollIntoViewIfNeeded();
  await expect(btn).toBeInViewport();
  await noOverflow(page, "detail se 4 obrázky");
  // the strip moves sideways, the page does not
  if (isPhone(page)) await p.locator(".strip-track").evaluate((t) => t.scrollBy({ left: t.clientWidth }));
  else await p.getByRole("button", { name: "Další obrázek" }).click();
  await expect(p.locator(".strip-count")).toHaveText("2 / 4");
  await noOverflow(page, "posunutý pás");
});

test("projít: obrázky a návrhy šipkami i svajpem, odpověď → /pending, zpět, klávesy, adresa", async ({ page, request }) => {
  const token = await projectToken();
  const pending = () => pendingKeys(request, token);
  await login(page);
  await openIdeas(page);
  await page.getByRole("button", { name: "Projít" }).click();
  const b = page.locator("dialog.browse[open]");
  await expect(b).toBeVisible();
  await expect(page).toHaveURL(/\?projit=n-/);
  const count = b.locator(".br-count");
  const total = Number((await count.textContent())!.split("/")[1].trim());
  await expect(count).toHaveText(`1 / ${total}`);
  await expect(b.locator(".br-stage > img")).toBeVisible();
  expect(await b.locator(".br-stage > img").evaluate((i: HTMLImageElement) => i.src)).not.toContain("?t=");
  await noOverflow(page, "projít");
  // to the idea with four images: each step = next image, the segments follow; after the last image the next idea
  for (let i = 0; i < 20 && !(await b.locator(".br-tt b").textContent())!.includes("celý první týden"); i++) await page.keyboard.press("ArrowRight");
  await expect(b.locator(".br-tt b")).toContainText("celý první týden");
  await expect(page).toHaveURL(/\?projit=n-r5$/);
  await expect(b.locator(".br-segs span")).toHaveCount(4);
  const n5 = await count.textContent();
  if (isPhone(page)) await swipe(page, "dialog.browse .br-stage", -120);
  else await page.keyboard.press("ArrowRight");
  await expect(b.locator(".br-segs span.on")).toHaveCount(1);
  await expect(b.locator(".br-segs span.past")).toHaveCount(1);
  if (isPhone(page)) await swipe(page, "dialog.browse .br-stage", 120);
  else await b.locator(".br-edge.prev").click();
  await expect(b.locator(".br-segs span.past")).toHaveCount(0);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await expect(count).not.toHaveText(n5!);
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText(n5!);
  await expect(b.locator(".br-segs span.past")).toHaveCount(3);
  // answer with the button: confirmation, then the next idea by itself; Zpět returns
  await b.getByRole("button", { name: "Udělat" }).click();
  await expect(b.locator(".br-toast")).toContainText("Udělat");
  await expect(count).not.toHaveText(n5!); // moved on by itself
  await b.locator(".br-toast").getByRole("button", { name: "Zpět" }).click();
  await expect(b.locator(".br-tt b")).toContainText("celý první týden");
  await expect.poll(pending).toContain("n-r5");
  await expect(b.getByRole("button", { name: "Udělat" })).toHaveAttribute("aria-pressed", "true");
  // keys: 2 = Později (wakes nobody) and the mode moves on
  await page.keyboard.press("2");
  await expect(b.locator(".br-toast")).toContainText("Později");
  await expect.poll(pending).not.toContain("n-r5");
  await expect(count).not.toHaveText(n5!, { timeout: 3000 });
  // the details slide up without leaving the mode
  await page.keyboard.press("i");
  await expect(b.locator(".br-sheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(b.locator(".br-sheet")).toHaveCount(0);
  await expect(b).toBeVisible();
  // the address opens the mode directly; Back closes it
  const url = page.url();
  await page.goto(url);
  await expect(page.locator("dialog.browse[open]")).toBeVisible();
  await page.goBack();
  // Back from an address opened directly loads the page before it; the next address sometimes collides with that
  // load still settling (net::ERR_ABORTED about once in six runs, on either size): then it is asked once more
  await page.goto("/p/vyletnik/navrhy").catch(() => page.goto("/p/vyletnik/navrhy"));
  await page.getByRole("button", { name: "Projít" }).click();
  await expect(page.locator("dialog.browse[open]")).toBeVisible();
  await page.goBack();
  await expect(page.locator("dialog.browse")).toHaveCount(0);
  await expect(page).toHaveURL(/\/p\/vyletnik\/navrhy$/);
  // swipe down / Esc closes too
  await page.getByRole("button", { name: "Projít" }).click();
  await expect(page.locator("dialog.browse[open] .br-close")).toBeFocused();
  if (isPhone(page)) await swipe(page, "dialog.browse .br-stage", 0, 160);
  else await page.keyboard.press("Escape");
  await expect(page.locator("dialog.browse")).toHaveCount(0);
});

test("karta s víc obrázky: tečky a náhled dalších bez otevření", async ({ page }) => {
  await login(page);
  await openIdeas(page);
  const card = page.locator("button.idea-card", { hasText: "celý první týden" });
  await expect(card.locator(".ic-count span")).toHaveCount(4);
  const src0 = await card.locator(".ic-img img").getAttribute("src");
  if (isPhone(page)) await swipe(page, "button.idea-card:has-text('celý první týden') .ic-img", -90);
  else {
    const box = (await card.locator(".ic-img").boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2);
  }
  await expect(card.locator(".ic-img img")).not.toHaveAttribute("src", src0!);
  await expect(panel(page)).toHaveCount(0); // previewing does not open the detail
});
