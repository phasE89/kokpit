/**
 * How the work goes: nothing in the thread itself, a small ring button by the field; a tap opens the tracker (running
 * ones with sentence, message, steps, %; then "Nedávno hotovo"); a row goes to its message; an update moves nothing.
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

test("průběh práce: jen kolečko u pole a panel po klepnutí, ve vlákně nic", async ({ page, request }) => {
  test.setTimeout(150_000);
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  const msgId = await db(async (sql) => {
    await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`;
    const [p] = await sql`select id from projects where slug = 'vyletnik'`;
    const [m] = await sql`insert into items (project_id, kind, title, body, created_by, status)
      values (${p.id}, 'msg', 'Tři věci', ${sql.json({ text: "Oprav kalendář, přidej odznak a nasaď to." })}, 'martin', 'done') returning id::text`;
    return m.id as string;
  });
  const prubeh = async (body: Record<string, unknown>) =>
    expect((await request.post("/api/v1/progress", { headers: { authorization: `Bearer ${token}` }, data: { item: msgId, ...body } })).status()).toBe(200);
  await prubeh({ veta: "Opravuji kalendář", nazev: "Kalendář v Termínech", stav: "dela", pct: 40, krok: ["Kalendář", "Odznak", "Nasazení"], krok_hotovo: "Kalendář" });
  await prubeh({ prace: "2", veta: "Nasazení čeká na tvé ano", stav: "ceka-na-tebe" });
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const msg = page.locator(`#m-${msgId}`);
  await expect(msg).toBeVisible();
  // the thread itself shows no progress (zakladatel 5. 12. 2026) — only the ring button by the field
  await expect(page.locator(".msgs .wk-line, .msgs .wk-lines")).toHaveCount(0);
  const btn = page.locator(".msg-compose .wk-now-btn");
  // only what runs is counted; waiting on Martin is apart (7. 12. 2026)
  await expect(btn).toHaveAttribute("aria-label", /Právě se dělá: 1, čeká na tebe 1/);
  expect((await btn.boundingBox())!.width).toBeLessThanOrEqual(48);
  await btn.click();
  const pop = page.locator(".wk-now-pop");
  await expect(pop.locator(".wk-now-head").first()).toHaveText("Právě se dělá · 1");
  await expect(pop.locator(".wk-now-list.wait li")).toHaveCount(1);
  await expect(pop.locator(".wk-now-list.wait .wk-ring.s-ceka-na-tebe")).toHaveCount(1);
  // the waiting one has no name of its own: the message is long enough to name it
  await expect(pop.locator(".wk-now-list.wait .wk-name")).toHaveText(/^Oprav kalendář, přidej odznak/);
  await expect(pop.locator(".wk-now-list.wait .wk-sub")).toHaveText("Nasazení čeká na tvé ano");
  // the running one: its name bold, the sentence under it, the percentage; a tap unfolds steps and the source message
  const run = pop.locator(".wk-now-list.run li").first();
  await expect(run.locator(".wk-name")).toHaveText("Kalendář v Termínech");
  await expect(run.locator(".wk-sub")).toHaveText("Opravuji kalendář");
  await expect(run).toContainText("40 %");
  await expect(run.locator(".wk-steps-row")).toHaveCount(0);
  await run.locator(".wk-row").click();
  await expect(run.locator(".wk-row")).toHaveAttribute("aria-expanded", "true");
  await expect(run.locator(".wk-steps-row .done")).toHaveText("✓Kalendář");
  await expect(run.locator(".wk-steps-row .now")).toHaveText("◐Odznak");
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  // the source message under the unfolded row goes to the message
  await page.evaluate(() => window.scrollTo(0, 0));
  await btn.click();
  await run.locator(".wk-row").click();
  await run.locator(".wk-src").click();
  await expect(msg).toBeInViewport();
  // the name stays when a later report does not send it
  await prubeh({ veta: "Odznak", pct: 50 });
  await btn.click();
  await expect(pop.locator(".wk-now-list.run .wk-name")).toHaveText("Kalendář v Termínech", { timeout: 25_000 });
  await page.keyboard.press("Escape");
  // an update comes with the next poll and does not move the page
  await page.waitForTimeout(800);
  const y0 = await page.evaluate(() => window.scrollY);
  await prubeh({ veta: "Kalendář hotový, dělám odznak", pct: 70, krok_hotovo: "Odznak" });
  await btn.click();
  await expect(pop).toContainText("70 %", { timeout: 25_000 });
  await page.keyboard.press("Escape");
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y0)).toBeLessThanOrEqual(2);
  // done: the button stays a while and the panel shows it under "Nedávno hotovo"
  await prubeh({ stav: "hotovo", veta: "Hotovo a nasazeno" });
  await prubeh({ prace: "2", stav: "hotovo", veta: "Nasazeno" });
  await expect(btn).toHaveAttribute("aria-label", /Právě se dělá: 0, nedávno hotovo 2/, { timeout: 25_000 });
  await btn.click();
  await expect(pop).toContainText("Nic neběží.");
  await expect(pop.locator(".wk-now-list.done li")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // put aside (owner 15. 12. 2026: "chceme mít na ty dlouhodobý úkoly věčně v Kokpitu to mínus?"): in the panel it has
  // a group of its own, not "Nedávno hotovo" — it is not done
  await prubeh({ prace: "2", stav: "odlozeno", veta: "Čeká na lednový mail", pct: 70 });
  await expect(btn).toHaveAttribute("aria-label", /Právě se dělá: 0, nedávno hotovo 1, odloženo 1/, { timeout: 25_000 });
  await expect(pop.locator(".wk-now-list.done li")).toHaveCount(1);
  await expect(pop.locator(".wk-now-head").last()).toHaveText("Odloženo");
  const aside = pop.locator(".wk-now-list.aside li");
  await expect(aside).toHaveCount(1);
  await expect(aside.locator(".wk-ring.s-odlozeno")).toHaveCount(1);
  await expect(aside).toContainText("Čeká na lednový mail");
  await expect(aside).toContainText("70 %");
  // the button shows what finished (the tick), never the dash of the one put aside
  await expect(btn.locator(".wk-ring.s-hotovo")).toHaveCount(1);
  // and with nothing else recent, work put aside brings no button at all
  await page.keyboard.press("Escape");
  await prubeh({ stav: "odlozeno", veta: "Odloženo na leden" });
  await expect(btn).toHaveCount(0, { timeout: 25_000 });
});

test("čeká na tebe: Vyřízeno zavře jeden řádek, zpráva v projektu zavře zbytek", async ({ page }) => {
  test.setTimeout(90_000);
  const ids = await db(async (sql) => {
    const [p] = await sql`select id from projects where slug = 'ukazka'`;
    const [m] = await sql`insert into items (project_id, kind, title, body, created_by, status)
      values (${p.id}, 'msg', 'Nasaď a ukliď', ${sql.json({ text: "Nasaď novou verzi a smaž stará data." })}, 'martin', 'done') returning id::text`;
    const rows = await sql`insert into progress (project_id, item_id, slot, stav, veta, nazev) values
      (${p.id}, ${m.id}, '1', 'ceka-na-tebe', 'Čekám na tvé ano k nasazení', 'Nasazení na produkci'),
      (${p.id}, ${m.id}, '2', 'ceka-na-tebe', 'Mám smazat i zálohy?', 'Smazání starých dat'),
      (${p.id}, ${m.id}, '3', 'dela', 'Píšu poznámky k vydání', 'Poznámky k vydání') returning id::text, slot`;
    return Object.fromEntries(rows.map((r) => [r.slot as string, r.id as string]));
  });
  const stav = (slot: string) => db(async (sql) => (await sql`select stav from progress where id = ${ids[slot]}`)[0].stav as string);
  await login(page);
  await page.goto("/p/ukazka/zpravy");
  const btn = page.locator(".msg-compose .wk-now-btn");
  await expect(btn).toHaveAttribute("aria-label", /čeká na tebe 2/);
  await btn.click();
  const pop = page.locator(".wk-now-pop");
  const wait = pop.locator(".wk-now-list.wait > li");
  await expect(pop.locator(".wk-now-head.wait")).toHaveText("Čeká na tebe · 2");
  await expect(wait).toHaveCount(2);
  await expect(pop.locator(".wk-now-list.run .wk-close")).toHaveCount(0); // only what waits on you
  const first = wait.filter({ hasText: "Nasazení na produkci" });
  const close = first.getByRole("button", { name: /^Vyřízeno/ });
  // comfortable on a phone, inside the panel
  const box = (await close.boundingBox())!, popBox = (await pop.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(40);
  expect(box.width).toBeGreaterThanOrEqual(40);
  expect(box.x + box.width).toBeLessThanOrEqual(popBox.x + popBox.width);
  // the row still unfolds by its own button
  await first.locator(".wk-row").click();
  await expect(first.locator(".wk-row")).toHaveAttribute("aria-expanded", "true");
  await expect(first.locator(".wk-row-more")).toBeVisible();
  await first.locator(".wk-row").click();
  await expect(first.locator(".wk-row")).toHaveAttribute("aria-expanded", "false");
  // Vyřízeno: that one row only, at once; it goes under "Nedávno hotovo"
  await close.click();
  await expect(wait).toHaveCount(1);
  await expect(pop.locator(".wk-now-head.wait")).toHaveText("Čeká na tebe · 1");
  await expect(pop.locator(".wk-now-list.done")).toContainText("Nasazení na produkci");
  await expect(btn).toHaveAttribute("aria-label", /čeká na tebe 1/);
  await expect.poll(() => stav("1")).toBe("hotovo");
  expect(await stav("2")).toBe("ceka-na-tebe");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  // kept on the server
  await page.reload();
  await expect(btn).toHaveAttribute("aria-label", /čeká na tebe 1/);
  // writing in the project settles the rest: he has seen it
  await page.getByLabel("Zpráva pro Clauda").fill("Zálohy nech, zbytek smaž.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(btn).not.toHaveAttribute("aria-label", /čeká na tebe/);
  expect(await stav("2")).toBe("hotovo");
  expect(await stav("3")).toBe("dela");
});
