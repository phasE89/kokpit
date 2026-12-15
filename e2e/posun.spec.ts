/**
 * Zprávy: reading older messages is never interrupted. Scrolled up, neither a new message nor the board's own
 * refreshing moves the position; a floating "↓ Nová zpráva" shows instead, a tap goes down, and only then the message
 * counts as read. At the bottom a new message shows and the view stays at the bottom.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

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
async function projectToken() {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await db((sql) => sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`);
  return token;
}
const read = () => db(async (sql) => (await sql`select p.messages_seen_at >= max(i.created_at) as ok from projects p
  join items i on i.project_id = p.id and i.kind = 'msg' and i.created_by = 'claude' where p.slug = 'vyletnik' group by p.messages_seen_at`)[0]?.ok === true);

test("zprávy: odscrollováno nahoru → nic neskočí, „↓ Nová zpráva“, klepnutí sjede dolů a teprve pak přečteno", async ({ page, request }) => {
  test.setTimeout(150_000);
  const token = await projectToken();
  const say = async (text: string) => expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);
  for (let i = 1; i <= 12; i++) await say(`Starší zpráva číslo ${i}, aby bylo co posouvat.\n\nDruhý odstavec, ať je bublina vyšší.`);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await expect(page.locator("li.msg").last()).toContainText("číslo 12");
  // twelve new ones: opened at the "Nové" line, read once the end has been seen
  await expect(page.locator(".msgs .msg-new")).toHaveText(/^\d+ nových$/);
  await page.locator(".msgs-end").scrollIntoViewIfNeeded();
  await expect.poll(read).toBe(true);
  // scroll up and read an older message
  await page.evaluate(() => window.scrollTo(0, 200));
  await page.waitForTimeout(500);
  // "nothing jumps" = the message he is reading stays where it is on the screen. (Not `scrollY`: the count of unread
  // messages now reaches the tab within seconds, and where its badge wraps the row of tabs — a narrow window, many
  // tabs — the page above grows and the browser moves the scroll offset by exactly that to hold the view.)
  const reading = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("li.msg")]
    .find((e) => { const r = e.getBoundingClientRect(); return r.top > 160 && r.bottom < window.innerHeight - 160; })!.dataset.mid as string);
  const where = () => page.locator(`li.msg[data-mid="${reading}"]`).evaluate((el) => el.getBoundingClientRect().top);
  const y0 = await where();
  // the board refreshes its clock every 30 s and messages every 20 s: neither may move the position
  await say("Nová zpráva, zatímco čteš starší.");
  await expect(page.locator(".msgs-new")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".msgs-new")).toHaveText(/Nová zpráva/);
  expect(Math.abs((await where()) - y0)).toBeLessThanOrEqual(2);
  // the field stays docked at the bottom while reading older messages; the pill sits right above it
  const field = page.locator(".msgs-dock textarea").first();
  await expect(field).toBeInViewport();
  const fb = (await field.boundingBox())!, pb = (await page.locator(".msgs-new").boundingBox())!;
  expect(pb.y + pb.height).toBeLessThanOrEqual(fb.y);
  const bar = await page.locator("nav.bottombar").boundingBox();
  if (bar) expect((await page.locator(".msgs-dock").boundingBox())!.y + (await page.locator(".msgs-dock").boundingBox())!.height).toBeLessThanOrEqual(bar.y + 1);
  // a long text: the field grows only to a sensible height
  await field.fill(Array.from({ length: 40 }, (_, i) => `řádek ${i + 1}`).join("\n"));
  expect((await field.boundingBox())!.height).toBeLessThanOrEqual(262);
  await field.fill("");
  expect(await read()).toBe(false); // arrived, but not seen yet
  await page.waitForTimeout(12_000); // past the next clock tick
  expect(Math.abs((await where()) - y0)).toBeLessThanOrEqual(2);
  await say("A ještě jedna.");
  await expect(page.locator(".msgs-new")).toHaveText(/2 nové/, { timeout: 30_000 });
  expect(Math.abs((await where()) - y0)).toBeLessThanOrEqual(2);
  // a tap goes down, the pill goes away, now read
  await page.locator(".msgs-new").click();
  await expect(page.locator("li.msg", { hasText: "A ještě jedna." })).toBeInViewport();
  await expect(page.locator(".msgs-new")).toHaveCount(0);
  await expect.poll(read).toBe(true);
  // replying while scrolled up: after sending, down to one's own message
  await page.evaluate(() => window.scrollTo(0, 200));
  await page.locator(".msgs-dock textarea").first().fill("Odpověď odshora.");
  await page.locator(".msgs-dock").getByRole("button", { name: "Odeslat" }).click();
  await expect(page.locator("li.msg.me", { hasText: "Odpověď odshora." })).toBeInViewport();
  // at the bottom: a new message shows, the view stays at the bottom, no pill
  await say("Ještě jsem tu.");
  await expect(page.locator("li.msg", { hasText: "Ještě jsem tu." })).toBeInViewport({ timeout: 30_000 });
  await expect(page.locator(".msgs-new")).toHaveCount(0);
  await expect.poll(read).toBe(true);
});
