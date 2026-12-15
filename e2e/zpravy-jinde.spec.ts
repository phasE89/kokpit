/**
 * Zprávy across projects (owner 15. 12. 2026: "napíšu ti do projektu, jdu do jiného a neupozorní mě to na novou zprávu
 * v předchozím — jako by se ty nové zprávy hned přečetly"): a message that comes to a project he has left shows on
 * that project within seconds (the 15 s poll, not the page data two minutes later), the Zprávy tab of another project
 * is that project's own (nothing comes along from the one before), and back in the first project the message is
 * still new — the line "Nové" stands above it, and it is read only once it has been on the screen.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;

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
/** Unread messages of Výletník as the database counts them. */
const unreadDb = () => db(async (sql) => Number((await sql`select count(*)::int as n from items m join projects p on p.id = m.project_id
  where p.slug = 'vyletnik' and m.kind = 'msg' and m.created_by = 'claude' and m.created_at > coalesce(p.messages_seen_at, '-infinity'::timestamptz)`)[0].n));

/** The menu with the projects: the left panel on a computer, the switcher's sheet on a phone (opened when closed). */
async function menu(page: Page) {
  if (!isPhone(page)) return page.locator("aside.rail[aria-label=Navigace]");
  const sheet = page.locator("html[data-drawer] aside.rail[aria-label=Navigace]");
  if (!(await sheet.count())) {
    // a tap right after the page changes can come before it reacts to taps: tap until the sheet is there
    await expect(async () => {
      await page.locator(".topbar .switcher, .phead .proj-switch").click();
      await expect(sheet).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 20_000 });
  }
  return sheet;
}
/** Into another project's Zprávy the way the owner goes: a tap on its row in the menu (no reload of the page). */
async function openZpravy(page: Page, slug: string) {
  await (await menu(page)).locator(`a.proj-link[href="/p/${slug}/zpravy"]`).click();
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/zpravy$`));
}

test("zprávy: zpráva v projektu, ze kterého odešel — upozornění během pár vteřin, po návratu čára „Nové“, sama se nepřečte", async ({ page, request }) => {
  test.setTimeout(150_000);
  const token = await projectToken();
  const say = async (text: string) => expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle"); // hydrated: a tap before that is lost
  // everything in Výletník is seen
  await page.locator(".msgs-end").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect.poll(unreadDb).toBe(0);

  // he writes there and moves on to another project
  await page.getByLabel("Zpráva pro Clauda").fill("Udělej to prosím ještě dnes.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(page.locator("li.msg.me").last()).toContainText("Udělej to prosím ještě dnes.");
  await openZpravy(page, "ukazka");
  // the tab is the other project's own: nothing of the thread he came from is in it, not even for a moment
  expect(await page.locator("li.msg", { hasText: "Udělej to prosím ještě dnes." }).count()).toBe(0);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("li.msg", { hasText: "Udělej to prosím ještě dnes." })).toHaveCount(0);

  // the session answers in the project he left: its bubble is on that project within seconds, and nothing has read it
  await say("Hotovo, je to nasazené.");
  const bubble = (await menu(page)).locator('a.msg-unread[href="/p/vyletnik/zpravy"]');
  await expect(bubble).toBeVisible({ timeout: 25_000 });
  await expect(bubble).toHaveText("1");
  expect(await unreadDb()).toBe(1);

  // back through the bubble: the message is new there (the line above it); read once it has been on the screen
  await bubble.click();
  await expect(page).toHaveURL(/\/p\/vyletnik\/zpravy$/);
  const line = page.locator(".msgs .msg-new");
  await expect(line).toBeVisible();
  expect(await line.evaluate((el) => el.nextElementSibling?.textContent ?? "")).toContain("Hotovo, je to nasazené.");
  await page.locator(".msgs-end").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect.poll(unreadDb).toBe(0);

  // once more, and he comes back before any bubble could tell him: the message is still new, not silently read
  await openZpravy(page, "ukazka");
  await page.waitForLoadState("networkidle");
  await say("Ještě jsem přidal test.");
  await openZpravy(page, "vyletnik");
  await expect(page.locator("li.msg").last()).toContainText("Ještě jsem přidal test.");
  await expect(line).toBeVisible();
  expect(await line.evaluate((el) => el.nextElementSibling?.textContent ?? "")).toContain("Ještě jsem přidal test.");
});
