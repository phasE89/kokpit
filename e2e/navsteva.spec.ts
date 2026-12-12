/**
 * "Od tvé poslední návštěvy" on Přehled (owner's approved idea, 9. 12. 2026): what came after the mark shows in three
 * sections (waits on you, Claude finished, new messages), a row opens the thing, "Mám přečteno" removes the block and
 * it stays removed after a reload (the mark is on the server); nothing wider than the screen, the button big enough.
 */
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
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
const block = (page: Page) => page.locator("section[data-ov=navsteva], section.kp-visit");
const noOverflow = async (page: Page, what: string) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(0);

test("od poslední návštěvy: nové věci po značce, řádek vede na věc, Mám přečteno blok schová i po obnovení", async ({ page }) => {
  test.setTimeout(90_000);
  const ids = await db(async (sql) => {
    // everything until now is seen; what follows is new
    await sql`update settings set visit_mark = now() - interval '1 second'`;
    await new Promise((r) => setTimeout(r, 1100));
    const [vy] = await sql`select id from projects where slug = 'vyletnik'`;
    const [uk] = await sql`select id from projects where slug = 'ukazka'`;
    const [d] = await sql`insert into items (project_id, kind, title, body, status, created_by) values
      (${vy.id}, 'decision', 'Nové rozhodnutí od poslední návštěvy', ${sql.json({ options: [{ id: "ano", label: "Ano", tone: "primary" }] })}, 'open', 'claude') returning id::text`;
    const [u] = await sql`insert into items (project_id, kind, title, owner, status, result, done_at, created_by) values
      (${uk.id}, 'todo', 'Claudův úkol od poslední návštěvy', 'claude', 'done', 'Nasazeno na web.', now(), 'claude') returning id::text`;
    const [m] = await sql`insert into items (project_id, kind, title, body, status, created_by) values
      (${uk.id}, 'msg', 'Zpráva od poslední návštěvy', ${sql.json({ text: "Zpráva od poslední návštěvy" })}, 'done', 'claude') returning id::text`;
    return [d.id as string, u.id as string, m.id as string];
  });
  try {
    await login(page);
    await page.goto("/?vyber=1");
    const b = block(page);
    await expect(b).toBeVisible();
    await expect(b).toContainText("Od tvé poslední návštěvy");
    await expect(b.locator("[data-vs=ceka]")).toContainText("Nové rozhodnutí od poslední návštěvy");
    await expect(b.locator("[data-vs=ceka] .vs-n.amber")).toBeVisible();
    await expect(b.locator("[data-vs=hotovo]")).toContainText("Claudův úkol od poslední návštěvy");
    await expect(b.locator("[data-vs=hotovo]")).toContainText("Nasazeno na web.");
    await expect(b.locator("[data-vs=hotovo] .vs-n.green")).toBeVisible();
    await expect(b.locator("[data-vs=zpravy]")).toContainText("Ukázkový projekt");
    await expect(b.locator("[data-vs=zpravy]")).toContainText("1 nová");
    await expect(b).toContainText(/od \d{1,2}:\d{2}|od včera/);
    await noOverflow(page, "blok návštěvy");
    const read = b.getByRole("button", { name: "Mám přečteno" });
    expect((await read.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    for (const row of await b.locator(".ov-row").all()) expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    // a row opens the thing; a message row the project's Zprávy
    await b.locator(".ov-row", { hasText: "Nové rozhodnutí od poslední návštěvy" }).click();
    await expect(page).toHaveURL(new RegExp(`/p/vyletnik\\?d=${ids[0]}$`));
    await expect(page.locator("dialog[open]")).toContainText("Nové rozhodnutí od poslední návštěvy");
    await page.goto("/?vyber=1");
    await block(page).locator("[data-vs=zpravy] .ov-row").first().click();
    await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);

    // Mám přečteno: gone at once, and after a reload too (the mark moved on the server)
    await page.goto("/?vyber=1");
    const before = await db(async (sql) => String((await sql`select visit_mark from settings`)[0].visit_mark));
    await block(page).getByRole("button", { name: "Mám přečteno" }).click();
    await expect(block(page)).toHaveCount(0);
    await expect.poll(async () => db(async (sql) => String((await sql`select visit_mark from settings`)[0].visit_mark))).not.toBe(before);
    await page.reload();
    await expect(page.locator(".phead")).toBeVisible();
    await page.waitForTimeout(1500); // the progress poll has answered: still nothing
    await expect(block(page)).toHaveCount(0);
  } finally {
    await db(async (sql) => {
      await sql`delete from items where id in ${sql(ids)}`;
      await sql`update settings set visit_mark = now()`;
    });
  }
});
