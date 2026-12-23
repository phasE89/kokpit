/**
 * The left menu's project rows have two targets (owner, 9. 12. 2026): anywhere in the row → Zprávy, the name's text →
 * Teď; both chosen in Nastavení → Vzhled → Levé menu (settings.appearance menuName / menuRow). A tab the project does
 * not show falls back to its first (Teď). On a phone (touch) the whole row is one target, the row's.
 * Uses Ukázkový projekt (its messages are read in the seed, so opening its Zprávy changes nothing for other specs).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
const NAME = "Ukázkový projekt";

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try { return await fn(sql); } finally { await sql.end(); }
}

const resetMenu = () => db((sql) => sql`update settings set appearance = appearance - 'menuName' - 'menuRow' where id = 1`);
test.afterEach(async () => {
  await resetMenu();
  await db((sql) => sql`update projects set tabs = null where slug = 'ukazka'`);
});

/** A click into the row's free space: right of the name, left of the unread badge when there is one (the waiting count sits on the mark). */
async function clickRowSpace(row: Locator) {
  const r = (await row.boundingBox())!;
  const n = (await row.locator(".proj-name").boundingBox())!;
  const badges = await row.locator(".msg-unread").evaluateAll((es, end) => Math.min(end, ...es.map((e) => e.getBoundingClientRect().left)), r.x + r.width - 4);
  const x = n.x + n.width + Math.max(6, (badges - (n.x + n.width)) / 2);
  expect(x, "volné místo mezi názvem a odznaky").toBeLessThan(badges - 2);
  await row.click({ position: { x: x - r.x, y: r.height / 2 } });
}

test("počítač: řádek projektu → Zprávy, název → Teď; podtržení při najetí; pořadí fokusu", async ({ page }) => {
  test.skip(isPhone(page), "počítač");
  await login(page);
  await page.goto("/?vyber=1");
  const rail = page.locator("aside.rail[aria-label=Navigace]");
  const row = rail.locator(".proj-row", { hasText: NAME });
  const rowLink = rail.getByRole("link", { name: new RegExp(`^${NAME} — Zprávy`) });
  const nameLink = rail.getByRole("link", { name: `${NAME} — Teď`, exact: true });
  await expect(rowLink).toHaveAttribute("href", "/p/ukazka/zpravy");
  await expect(nameLink).toHaveAttribute("href", "/p/ukazka");
  // no nested interactive elements
  expect(await row.locator("a a, a button, button a").count()).toBe(0);

  // the free space of the row
  await clickRowSpace(row);
  await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);
  await expect(row).toHaveClass(/is-current/);
  // the mark (left edge) belongs to the row too
  await page.goto("/?vyber=1");
  await row.locator(".pmark-mono, .pmark-img").click();
  await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);
  // no count of what waits on Teď at a project (17. 12. 2026: "tyhle čísla v kolečkách odstraň"); the session's state
  // is not drawn in the menu either (it is in the project's head)
  await page.goto("/?vyber=1");
  await expect(row.locator(".live-dot")).toHaveCount(0);
  await expect(rail.locator(".proj-row .rail-count")).toHaveCount(0);
  if (await row.locator(".proj-ask").count()) {
    // a waiting question: the amber dot on the mark's corner, inside the row link (no target of its own) — a click
    // where it is seen opens what the row opens
    expect(await row.locator(".proj-mark .proj-ask").count(), "tečka čekající otázky je na ikoně projektu").toBe(1);
    const b = (await row.locator(".proj-ask").boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);
    await page.goto("/?vyber=1");
  }

  // the name: hover underlines it (the two targets can be found), a click opens Teď
  const name = row.locator("a.proj-name");
  await expect(name).toHaveCSS("text-decoration-line", "none");
  await name.hover();
  await expect(name).toHaveCSS("text-decoration-line", "underline");
  await expect(name).toHaveCSS("cursor", "pointer");
  const nb = (await name.boundingBox())!;
  expect(nb.height, "název není hon na pixel").toBeGreaterThanOrEqual(22);
  await name.click();
  await expect(page).toHaveURL(/\/p\/ukazka$/);
  await expect(page.locator("nav.tabs").getByRole("tab", { name: /^Teď/ })).toHaveAttribute("aria-selected", "true");
  await expect(row).toHaveClass(/is-current/);

  // keyboard: Přehled → row (Zprávy) → name (Teď) → … ; Enter on the name opens Teď
  await page.goto("/p/ukazka/zpravy");
  const order: string[] = [];
  await rail.getByRole("link", { name: /^Přehled/ }).focus();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    order.push(await page.evaluate(() => { const a = document.activeElement as HTMLAnchorElement; return `${a.className.split(" ")[0]}|${a.getAttribute("href")}`; }));
  }
  const at = order.indexOf("proj-link|/p/ukazka/zpravy");
  expect(at, order.join(", ")).toBeGreaterThanOrEqual(0);
  expect(order[at + 1]).toBe("proj-name|/p/ukazka");
  // the previous project's targets come before, as a pair too
  expect(order[at - 1]?.startsWith("proj-name|") || order[at - 1]?.startsWith("msg-unread|"), order.join(", ")).toBe(true);
  await rail.getByRole("link", { name: `${NAME} — Teď`, exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/p\/ukazka$/);

  // folded to a strip: one target per project (the name is not a link of its own), the row's
  await rail.getByRole("button", { name: "Sbalit levý panel" }).click();
  await expect(row.locator("a.proj-name")).toHaveCount(0);
  await row.click();
  await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);
  await rail.getByRole("button", { name: "Rozbalit levý panel" }).click();
});

test("nastavení: kam vede název a kam řádek; platí hned i po obnovení; projekt bez karty spadne na Teď", async ({ page }) => {
  test.skip(isPhone(page), "počítač");
  await login(page);
  await page.goto("/nastaveni");
  await page.waitForLoadState("networkidle"); // hydrated: a choice made before would be reset by React
  const nameSel = page.getByLabel("Klepnutí na název projektu v menu otevře:");
  const rowSel = page.getByLabel("Klepnutí jinam do řádku projektu otevře:");
  await expect(nameSel).toHaveValue("ted");
  await expect(rowSel).toHaveValue("zpravy");
  // the tab bar's labels, in its order
  expect(await nameSel.locator("option").allTextContents()).toEqual(["Teď", "Zprávy", "Úkoly", "Jira", "Příspěvky", "Zprávy ze sítí", "Skupiny", "Komentáře", "Poptávky", "Růst", "Plán", "Návrhy", "Čísla", "Termíny", "Stav", "Záznam"]);
  await nameSel.selectOption({ label: "Úkoly" });
  await rowSel.selectOption({ label: "Čísla" });
  // kept with the account (phone and computer agree)
  await expect.poll(() => db(async (sql) => (await sql`select appearance->>'menuName' as n, appearance->>'menuRow' as r from settings where id = 1`)[0])).toEqual({ n: "ukoly", r: "cisla" });
  const rail = page.locator("aside.rail[aria-label=Navigace]");
  const row = rail.locator(".proj-row", { hasText: NAME });
  // at once, without a reload
  await row.locator("a.proj-name").click();
  await expect(page).toHaveURL(/\/p\/ukazka\/ukoly$/);
  await clickRowSpace(row);
  await expect(page).toHaveURL(/\/p\/ukazka\/cisla$/);
  await expect(rail.getByRole("link", { name: `${NAME} — Úkoly`, exact: true })).toBeVisible();
  // after a reload too
  await page.goto("/nastaveni");
  await expect(nameSel).toHaveValue("ukoly");
  await expect(rowSel).toHaveValue("cisla");

  // a project that does not show the chosen tabs (here: Teď and Zprávy only — no Úkoly, no Čísla) falls back to Teď
  await db((sql) => sql`update projects set tabs = ${["ted", "zpravy"]} where slug = 'ukazka'`);
  await page.goto("/?vyber=1");
  await expect(row.locator("a.proj-link")).toHaveAttribute("href", "/p/ukazka");
  await expect(row.locator("a.proj-name")).toHaveAttribute("href", "/p/ukazka");
  // Zprávy hidden: with the defaults the row falls back to Teď, the name stays Teď
  await resetMenu();
  await db((sql) => sql`update projects set tabs = ${["ted", "ukoly"]} where slug = 'ukazka'`);
  await page.goto("/?vyber=1");
  await expect(rail.getByRole("link", { name: new RegExp(`^${NAME} — Teď`) })).toHaveCount(2);
  await clickRowSpace(row);
  await expect(page).toHaveURL(/\/p\/ukazka$/);
  // other projects keep Zprávy
  await expect(rail.locator(".proj-row", { hasText: "Výletník" }).locator("a.proj-link")).toHaveAttribute("href", "/p/vyletnik/zpravy");
});

test("telefon: celý řádek je jeden cíl (Zprávy), i klepnutí na název; řádek ≥ 44 px", async ({ page }) => {
  test.skip(!isPhone(page), "telefon");
  await login(page);
  await page.goto("/?vyber=1");
  await page.waitForLoadState("networkidle"); // hydrated: the header button opens the panel
  await page.locator(".topbar .switcher").click();
  const sheet = page.locator("html[data-drawer] aside.rail[aria-label=Navigace]");
  const row = sheet.locator(".proj-row", { hasText: NAME });
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // the name is plain text here, not a second (small) target
  await expect(row.locator("a.proj-name")).toHaveCount(0);
  await expect(sheet.getByRole("link", { name: new RegExp(NAME) })).toHaveCount(1);
  await row.locator(".proj-name").tap({ force: true });
  await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);
  await expect(page.locator("html[data-drawer]")).toHaveCount(0);
});

test("telefon: tah prstem od levého okraje otevře levé menu a systému ho nenechá; klepnutí na okraji projde dál", async ({ page }) => {
  test.skip(!isPhone(page), "telefon");
  await login(page);
  await page.goto("/?vyber=1");
  await page.waitForLoadState("networkidle");
  // a synthetic touch: start on the edge, go right, lift; tells whether touchstart's default was prevented
  const swipe = (x0: number, x1: number, y: number) => page.evaluate(([a, b, yy]) => {
    const el = document.elementFromPoint(a, yy) ?? document.body;
    const ev = (type: string, x: number) => {
      const touch = new Touch({ identifier: 1, target: el, clientX: x, clientY: yy, pageX: x, pageY: yy });
      const list = type === "touchend" ? [] : [touch];
      return new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: [touch] });
    };
    const first = ev("touchstart", a);
    el.dispatchEvent(first);
    for (let i = 1; i <= 6; i++) el.dispatchEvent(ev("touchmove", a + ((b - a) * i) / 6));
    el.dispatchEvent(ev("touchend", b));
    return first.defaultPrevented;
  }, [x0, x1, y]);
  // from the middle of the screen: not ours
  expect(await swipe(150, 300, 400)).toBe(false);
  await expect(page.locator("html[data-drawer]")).toHaveCount(0);
  // from the edge: taken from the system, the panel opens
  expect(await swipe(6, 140, 400)).toBe(true);
  await expect(page.locator("html[data-drawer] aside.rail[aria-label=Navigace]")).toBeVisible();
});
