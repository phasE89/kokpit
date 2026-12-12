/**
 * A project's mark (migration 027): the logo, else the emoji icon its session chose (`PATCH /api/v1/project {icon}`)
 * centred on the project's colour, else the letter. Left menu and header on a computer and a phone (drawer and header
 * band); the first setup's hourglass still wins; the owner changes or clears the icon in Nastavení → Upravit projekt.
 * With E2E_SHOTS=<dir> it also saves screenshots of the menu, the header and the Settings field (and a 3× crop of the
 * 20 px menu marks on a computer).
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { DESK_RUN } from "./look";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import sharp from "sharp";

const PW = process.env.E2E_PASSWORD as string;
const SHOTS = process.env.E2E_SHOTS;
const LOOK = process.env.E2E_LOOK ?? "klasicky";
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;

type P = { slug: string; name: string; color: string; icon?: string; logo?: boolean; setup?: boolean; token?: string };
const PROJECTS: P[] = [
  { slug: "ik-vykopavky", name: "Vykopávky", color: "#8A4B2A", icon: "🏺" },
  { slug: "ik-fc-lipa", name: "FC Lípa", color: "#1F7A3A", icon: "⚽" },
  { slug: "ik-burza", name: "Burza", color: "#1E4FA8", icon: "📈" },
  { slug: "ik-faktury", name: "Faktury", color: "#6B3FA0", icon: "🧾", logo: true },
  { slug: "ik-sklad", name: "Sklad", color: "#B4552E" },
  { slug: "ik-hodiny", name: "Hodiny", color: "#2F6E73", icon: "🏺", setup: true },
];

async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try { return await fn(sql); } finally { await sql.end(); }
}

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
}

/** A small round logo (a ring and a dot), so the logo is clearly not an emoji or a letter. */
const logoPng = () => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#f4efe6"/><circle cx="128" cy="128" r="92" fill="none" stroke="#6B3FA0" stroke-width="28"/><circle cx="128" cy="128" r="34" fill="#E79D20"/></svg>`)).png().toBuffer();

test.beforeAll(async ({ request }) => {
  await db(async (sql) => {
    await sql`delete from projects where slug like 'ik-%'`;
    for (const [i, p] of PROJECTS.entries()) {
      p.token = `kk_${randomBytes(32).toString("base64url")}`;
      await sql`insert into projects (slug, name, color, sort, token_hash, token_hint, token_created_at, setup_done_at)
        values (${p.slug}, ${p.name}, ${p.color}, ${1000 + i}, ${createHash("sha256").update(p.token).digest("hex")}, ${p.token.slice(-4)}, now(),
                ${p.setup ? null : new Date(Date.now() - 60_000).toISOString()})`;
    }
  });
  // the sessions set their look through the API, as `kokpit.py icon` / `kokpit.py logo` do
  for (const p of PROJECTS) {
    const auth = { authorization: `Bearer ${p.token}` };
    if (p.icon) expect((await request.patch("/api/v1/project", { headers: auth, data: { icon: p.icon } })).status()).toBe(200);
    if (p.logo) expect((await request.post("/api/v1/project/logo", { headers: { ...auth, "content-type": "application/octet-stream" }, data: await logoPng() })).status()).toBe(201);
  }
});
test.afterAll(async () => { await db((sql) => sql`delete from projects where slug like 'ik-%'`); });

/** The left menu: on a phone the drawer behind the header button. */
async function openMenu(page: Page): Promise<Locator> {
  if (!isPhone(page)) return page.locator("aside.rail[aria-label=Navigace]");
  await page.waitForLoadState("networkidle"); // hydrated: the header button opens the panel
  await page.locator(".topbar .switcher, .phead .proj-switch").filter({ visible: true }).first().click();
  const sheet = page.locator("html[data-drawer] aside.rail[aria-label=Navigace]");
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(350); // the drawer's slide
  return sheet;
}
/** The menu row of exactly this project (other specs leave projects such as "Hodiny telefon" behind). */
const row = (menu: Locator, name: string) =>
  menu.locator(".proj-row").filter({ has: menu.page().locator(".proj-name", { hasText: new RegExp(`^${name}(?: —|$)`) }) });

/** The emoji lies inside its square, centred, and is not cut off. */
async function centred(mark: Locator, size: number) {
  await expect(mark).toBeVisible(); // the streamed page is revealed a frame after it arrives
  const box = (await mark.boundingBox())!;
  const em = (await mark.locator(".pmark-emoji").boundingBox())!;
  expect(Math.round(box.width)).toBe(size);
  expect(Math.round(box.height)).toBe(size);
  expect(em.width, "emoji fits the square").toBeLessThanOrEqual(box.width + 0.5);
  expect(em.height, "emoji fits the square").toBeLessThanOrEqual(box.height + 0.5);
  expect(Math.abs(em.x + em.width / 2 - (box.x + box.width / 2)), "centred horizontally").toBeLessThanOrEqual(1.5);
  expect(Math.abs(em.y + em.height / 2 - (box.y + box.height / 2)), "centred vertically").toBeLessThanOrEqual(2);
  // ≈ 62 % of the square
  const fs = await mark.locator(".pmark-emoji").evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(fs / size).toBeGreaterThan(0.55);
  expect(fs / size).toBeLessThan(0.68);
  // the glyph is painted (an emoji font, not an empty box): the emoji's own width is close to its font size
  expect(em.width).toBeGreaterThan(fs * 0.6);
}

test("menu a hlavička: emoji na barvě projektu, logo, písmeno; přesýpací hodiny mají přednost", async ({ page }) => {
  await login(page);
  await page.goto("/?vyber=1");
  const menu = await openMenu(page);
  for (const p of PROJECTS.filter((x) => x.icon && !x.logo && !x.setup)) {
    const mark = row(menu, p.name).locator(".pmark-mono.pmark-icon");
    await expect(mark).toHaveCount(1);
    await expect(mark.locator(".pmark-emoji")).toHaveText(p.icon!);
    await expect(mark).toHaveAttribute("aria-hidden", "true");
    await expect(mark).toHaveCSS("background-color", await page.evaluate((c) => { const d = document.createElement("div"); d.style.color = c; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; }, p.color));
    await centred(mark, 24); // the menu's mark: 24 px, the waiting count is a badge on its corner
    // the name is the label, never the emoji
    await expect(menu.getByRole("link", { name: new RegExp(`^${p.name} — Zprávy`) })).toHaveCount(1);
  }
  // the logo wins over the icon; no icon → the letter
  await expect(row(menu, "Faktury").locator("img.pmark-img")).toBeVisible();
  await expect(row(menu, "Faktury").locator(".pmark-emoji")).toHaveCount(0);
  await expect(row(menu, "Sklad").locator(".pmark-mono")).toHaveText("S");
  await expect(row(menu, "Sklad").locator(".pmark-emoji")).toHaveCount(0);
  // a project in its first setup shows the hourglass even with an icon
  await expect(row(menu, "Hodiny").locator(".pmark-setup")).toBeVisible();
  await expect(row(menu, "Hodiny").locator(".pmark-emoji")).toHaveCount(0);
  if (SHOTS) {
    if (isPhone(page)) await page.screenshot({ path: `${SHOTS}/menu-telefon-${LOOK}.png` });
    else await menu.screenshot({ path: `${SHOTS}/menu-pocitac-${LOOK}.png` });
  }

  // the header: computer the slim bar (and Klubovna's big band), phone the header band
  await page.goto("/p/ik-vykopavky");
  await expect(page.locator("h1")).toContainText("Vykopávky");
  const head = page.locator(".phead .pmark-icon, .tabs-proj .pmark-icon").filter({ visible: true });
  await expect(head.first()).toBeVisible();
  for (const m of await head.all()) {
    await expect(m.locator(".pmark-emoji")).toHaveText("🏺");
    const size = Math.round((await m.boundingBox())!.width);
    await centred(m, size);
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hlavicka-${isPhone(page) ? "telefon" : "pocitac"}-${LOOK}.png` });
  await page.goto("/p/ik-hodiny");
  await expect(page.locator(".phead .pmark-setup, .tabs-proj .pmark-setup").filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator(".phead .pmark-emoji, .tabs-proj .pmark-emoji")).toHaveCount(0);
  // Přehled shows the icon on the project's card too (Klubovna on a phone folds its panels: there it is only in the page)
  await page.goto("/?vyber=1");
  const card = page.locator(".pmark-icon .pmark-emoji", { hasText: "⚽" });
  if (DESK_RUN && isPhone(page)) await expect(card.first()).toBeAttached();
  else await expect(card.filter({ visible: true }).first()).toBeVisible();
});

test("nastavení: majitel ikonu změní, špatnou odmítne, smaže (pak písmeno)", async ({ page }) => {
  await login(page);
  await page.goto("/nastaveni");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Upravit Burza" }).click();
  const field = page.getByLabel("Ikona", { exact: true });
  await expect(field).toHaveValue("📈");
  const box = page.locator(".icon-field");
  await expect(box).toContainText("Jeden emoji, který řekne, o čem projekt je");
  const setRow = page.locator("li.panel", { has: page.getByRole("button", { name: "Upravit Burza" }) }).locator(".set-row");
  await expect(setRow.locator(".pmark-emoji")).toHaveText("📈");
  if (SHOTS) {
    await field.scrollIntoViewIfNeeded();
    const b = (await page.locator(".logo-row").first().boundingBox())!;
    const vw = page.viewportSize()!.width;
    await page.screenshot({ path: `${SHOTS}/nastaveni-${isPhone(page) ? "telefon" : "pocitac"}-${LOOK}.png`,
      clip: { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: Math.min(vw - Math.max(0, b.x - 16), b.width + 32), height: b.height + 32 } });
  }
  // change it
  await field.fill("🧾");
  await box.getByRole("button", { name: "Uložit" }).click();
  await expect(setRow.locator(".pmark-emoji")).toHaveText("🧾");
  await expect.poll(() => db(async (sql) => (await sql`select icon from projects where slug = 'ik-burza'`)[0].icon)).toBe("🧾");
  // text is refused, nothing changes
  await field.fill("AB");
  await field.press("Enter");
  await expect(box.locator(".err")).toContainText("jeden emoji");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  expect(await db(async (sql) => (await sql`select icon from projects where slug = 'ik-burza'`)[0].icon)).toBe("🧾");
  // clear it: the letter again
  await box.getByRole("button", { name: "Smazat" }).click();
  await expect(setRow.locator(".pmark-emoji")).toHaveCount(0);
  await expect(setRow.locator(".pmark-mono")).toHaveText("B");
  await expect(field).toHaveValue("");
  await expect.poll(() => db(async (sql) => (await sql`select icon from projects where slug = 'ik-burza'`)[0].icon)).toBe(null);
  const au = await db((sql) => sql`select actor from audit_log a join projects p on p.id = a.project_id where p.slug = 'ik-burza' and a.action = 'project.icon' order by a.id`);
  expect(au.map((x) => x.actor)).toEqual(["project:ik-burza", "martin", "martin"]);
  await db((sql) => sql`update projects set icon = '📈' where slug = 'ik-burza'`);
});

/** 3× crop of the 20 px menu marks (computer). */
async function zoomShot(browser: Browser, baseURL: string) {
  const ctx = await browser.newContext({
    baseURL, viewport: { width: 1280, height: 900 }, deviceScaleFactor: 3, locale: "cs-CZ", timezoneId: "Europe/Prague",
    storageState: LOOK !== "klasicky" ? { cookies: [{ name: "kokpit-look", value: LOOK, domain: new URL(baseURL).hostname, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] } : undefined,
  });
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/?vyber=1");
  const menu = page.locator("aside.rail[aria-label=Navigace]");
  const rows = PROJECTS.map((p) => row(menu, p.name));
  for (const r of rows) await expect(r).toBeVisible();
  await page.waitForLoadState("networkidle"); // the logo image is in
  const boxes = await Promise.all(rows.map(async (r) => (await r.boundingBox())!));
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  await page.screenshot({ path: `${SHOTS}/menu-zoom-3x-${LOOK}.png`, clip: { x, y, width: 150, height: bottom - y } });
  await ctx.close();
}

test("snímky ve 3× (jen s E2E_SHOTS, počítač)", async ({ page, browser, baseURL }) => {
  test.skip(!SHOTS || isPhone(page), "jen snímky na počítači");
  await zoomShot(browser, baseURL as string);
});
