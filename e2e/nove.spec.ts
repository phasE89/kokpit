/**
 * Unread messages: the number in the browser tab's title ("(3) Kokpit") and, in the thread, a thin "Nové" line above
 * the first message that was new on arrival — scrolled so the line is in sight at the top, read once the end is seen.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import sharp from "sharp";

const PW = process.env.E2E_PASSWORD as string;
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
const titleN = async (page: Page) => Number(/^\((\d+)\) Kokpit$/.exec(await page.title())?.[1] ?? 0);

test("nepřečtené: číslo v titulku záložky, linka „Nové“ nad první novou zprávou, přečteno až dole", async ({ page, request }) => {
  test.setTimeout(120_000);
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await db((sql) => sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`);
  const say = async (text: string) => expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);
  for (let i = 1; i <= 8; i++) await say(`Stará zpráva ${i}.\n\nDruhý odstavec, ať je bublina vyšší.\n\nA třetí.`);
  await db((sql) => sql`update projects set messages_seen_at = now() where slug = 'vyletnik'`);
  for (let i = 1; i <= 3; i++) await say(`Nová zpráva ${i}.\n\n${"Delší text, aby se všechny tři nevešly na jednu obrazovku. ".repeat(14)}`);
  await login(page);
  await expect.poll(() => titleN(page)).toBeGreaterThanOrEqual(3);
  const before = await titleN(page);
  await page.goto("/p/vyletnik/zpravy");
  const line = page.locator(".msgs .msg-new");
  await expect(line).toHaveText("3 nové");
  await expect(line).toHaveAttribute("role", "separator");
  // the line sits right above the first new message and is in sight near the top (not scrolled all the way down)
  await expect(line).toBeInViewport();
  expect(await line.evaluate((el) => el.nextElementSibling?.textContent ?? "")).toContain("Nová zpráva 1.");
  expect((await line.boundingBox())!.y).toBeLessThan((page.viewportSize()?.height ?? 800) / 2);
  await expect(page.locator("li.msg", { hasText: "Stará zpráva 8." })).toHaveCount(1);
  // not all of it seen yet → still unread; down to the end → read, the number leaves the title, the line stays
  const seen = () => db(async (sql) => (await sql`select p.messages_seen_at >= max(i.created_at) as ok from projects p
    join items i on i.project_id = p.id and i.kind = 'msg' and i.created_by = 'claude' where p.slug = 'vyletnik' group by p.messages_seen_at`)[0]?.ok === true);
  expect(await seen()).toBe(false);
  await page.locator(".msgs-end").scrollIntoViewIfNeeded();
  await expect.poll(seen).toBe(true);
  await expect.poll(() => titleN(page)).toBe(before - 3);
  await expect(line).toHaveCount(1);
  // opened again: nothing new, no line, at the bottom
  await page.goto("/p/vyletnik/zpravy");
  await expect(page.locator("li.msg").last()).toBeInViewport();
  await expect(page.locator(".msgs .msg-new")).toHaveCount(0);
});

test("telefon: při psaní spodní lišta ustoupí a pole sedí dole bez prázdného pruhu", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1000) >= 1024, "jen telefon");
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const bar = page.locator("nav.bottombar");
  await expect(bar).toBeVisible();
  const field = page.locator(".msgs-dock textarea").first();
  await field.tap();
  await expect(bar).toBeHidden();
  // the dock's own box (getBoundingClientRect: its ::after fill below does not count)
  const bottom = await page.locator(".msgs-dock").evaluate((e) => e.getBoundingClientRect().bottom);
  expect(Math.abs(bottom - (page.viewportSize()?.height ?? 844))).toBeLessThanOrEqual(2);
  await field.blur();
  await expect(bar).toBeVisible();
});

test("telefon: stisk na „Odeslat“, dokud má pole fokus — lišta se nevrátí pod stisknutým tlačítkem a zpráva odejde", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1000) >= 1024, "jen telefon");
  // A press with a mouse (a touch laptop; every `click()` of these scenarios) takes the focus from the field at once.
  // The bar used to come back with the next frame and move the dock up by its height, so a release a few frames later
  // missed the button: no click, nothing sent. The bar now waits for the release.
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle"); // hydrated: a text typed before would be lost to React and never sent
  const bar = page.locator("nav.bottombar");
  const send = page.getByRole("button", { name: "Odeslat" });
  await page.getByLabel("Zpráva pro Clauda").fill("Stisk a pomalé puštění.");
  await expect(bar).toBeHidden();
  const frames = (n: number) => page.evaluate((k) => new Promise<void>((ok) => { const step = (i: number) => (i ? requestAnimationFrame(() => step(i - 1)) : ok()); step(k); }), n);
  await frames(2);
  const b = (await send.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await frames(4); // a press that lasts a few frames, as a hand's does
  expect(Math.abs((await send.boundingBox())!.y - b.y)).toBeLessThanOrEqual(1); // nothing moved under the pointer
  await expect(bar).toBeHidden();
  await page.mouse.up();
  await expect(page.locator("li.msg.me", { hasText: "Stisk a pomalé puštění." })).toBeVisible();
  // a press that is never released (let go outside the window) does not hide the bar for good
  await page.getByLabel("Zpráva pro Clauda").fill("Koncept");
  await expect(bar).toBeHidden();
  const b2 = (await send.boundingBox())!;
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.mouse.down();
  await expect(bar).toBeVisible({ timeout: 3000 });
  await page.mouse.up();
});

test("telefon: pod polem nic neprosvítá — mezi tlačítky a spodní lištou je pozadí pole", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1000) >= 1024, "jen telefon");
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo(0, Math.max(0, document.documentElement.scrollHeight / 2 - 400))); // mid-thread: messages below the field
  await page.waitForTimeout(300);
  const bar = (await page.locator("nav.bottombar").boundingBox())!;
  const dock = await page.locator(".msgs > .msgs-dock").evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, bottom: r.bottom, width: r.width, bg: getComputedStyle(e).backgroundColor };
  });
  // the strip between the field's block and the bar has the field's colour, whatever lies behind it
  const h = Math.max(1, Math.floor(bar.y - dock.bottom));
  const shot = await page.screenshot({ clip: { x: dock.x + 2, y: dock.bottom, width: dock.width - 4, height: h }, animations: "disabled" });
  const { data, info } = await sharp(shot).raw().toBuffer({ resolveWithObject: true });
  const ref = [data[0], data[1], data[2]];
  for (let k = 0; k < data.length; k += info.channels * 7) {
    for (let c = 0; c < 3; c++) expect(Math.abs(data[k + c] - ref[c]), `pixel ${k / info.channels}`).toBeLessThanOrEqual(10);
  }
});

test("otevřené Zprávy: nová zpráva se objeví hned po návratu do okna a počet v liště sedí", async ({ page, request }) => {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await db((sql) => sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await expect(page.locator("li.msg").last()).toBeVisible();
  await page.locator(".msgs-end").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text: "Přišla, zatímco bylo okno vzadu." } })).status()).toBe(201);
  // back to the window: the list asks at once (not at its next 20 s tick)
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("li.msg", { hasText: "Přišla, zatímco bylo okno vzadu." })).toBeVisible({ timeout: 5000 });
  // at the bottom = read: this project's count in the panel goes away, and the tab title says the same as the panel
  const panelCount = () => page.evaluate(() => [...document.querySelectorAll("aside.rail[aria-label=Navigace] .msg-unread")]
    .reduce((n, e) => n + Number(e.textContent?.replace(/\D/g, "") || 0), 0));
  const titleCount = async () => Number(/^\((\d+)\)/.exec(await page.title())?.[1] ?? 0);
  await expect(page.locator("aside.rail[aria-label=Navigace] a.msg-unread[href='/p/vyletnik/zpravy']")).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await titleCount()) === (await panelCount())).toBe(true);
});
