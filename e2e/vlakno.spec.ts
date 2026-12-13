/**
 * „Napsat Claudovi k tomuhle“ in an item's detail (a ticket, a task): the message goes to the session with the item,
 * the session's answer with `souvisi` shows in the thread, Zprávy show a chip that opens the item. And the computer's
 * left panel folds to a strip (button and `[`), remembered on the device.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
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

test.afterAll(async () => {
  await db(async (sql) => {
    await sql`delete from items where kind = 'msg' and body ? 'souvisi'`;
    await sql`delete from items where key in ('j-WEB-1144', 't-vlakno')`;
  });
});

test("napsat Claudovi z detailu ticketu i úkolu, odpověď ve vlákně, štítek ve Zprávách", async ({ page, request }) => {
  test.setTimeout(60_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  expect((await request.put("/api/v1/items", { headers: auth, data: [
    { key: "j-WEB-1144", kind: "ticket", title: "Export tras do GPX", body: { jira: "WEB-1144", stav: "moje", priorita: "High", odkaz: "https://jira.example/browse/WEB-1144" } },
    { key: "t-vlakno", kind: "todo", owner: "martin", title: "Zavolat Evě o exportu" },
  ] })).status()).toBe(200);
  await login(page);

  // a ticket's detail: write, the message shows in the thread
  await page.goto("/p/vyletnik/jira");
  await page.locator(".tk-main", { hasText: "Export tras do GPX" }).click();
  const dlg = page.locator("dialog.detail-panel[open]");
  const thread = dlg.locator(".dp-thread");
  await expect(thread.getByRole("heading", { name: "Napsat Claudovi k tomuhle" })).toBeVisible();
  await thread.getByPlaceholder("Napiš Claudovi k tomuhle…").fill("Je WEB-1144 hotové?");
  await thread.getByRole("button", { name: "Odeslat" }).click();
  await expect(thread.locator("li.msg.me")).toContainText("Je WEB-1144 hotové?");
  await expect(thread.locator(".msg-rel")).toHaveCount(0); // no chip inside its own thread

  // the session sees the item with the message and answers into the thread
  const pend = (await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; text?: string; souvisi?: { key: string; title: string } }[];
  const mine = pend.find((p) => p.type === "msg" && p.text === "Je WEB-1144 hotové?")!;
  expect(mine.souvisi).toMatchObject({ key: "j-WEB-1144", title: "Export tras do GPX" });
  expect((await request.post("/api/v1/messages", { headers: auth, data: { text: "Ano, je v review.", souvisi: "j-WEB-1144" } })).status()).toBe(201);
  await page.keyboard.press("Escape");
  await page.locator(".tk-main", { hasText: "Export tras do GPX" }).click();
  await expect(thread.locator("li.msg")).toHaveText([/Je WEB-1144 hotové\?/, /Ano, je v\sreview\./]);
  // a reply to one message of the thread: the quote bar in the thread, Escape drops it without closing the detail
  const answer = thread.locator("li.msg:not(.me)", { hasText: "Ano, je v" });
  await answer.locator(".bubble").hover();
  await answer.getByRole("button", { name: "Odpovědět" }).click();
  await expect(thread.locator(".msg-replyto")).toContainText("Ano, je v");
  await page.keyboard.press("Escape");
  await expect(thread.locator(".msg-replyto")).toHaveCount(0);
  await expect(dlg).toBeVisible();
  await answer.getByRole("button", { name: "Odpovědět" }).click({ force: true });
  await thread.getByPlaceholder("Napiš Claudovi k tomuhle…").fill("Díky, tak to zavřu.");
  await thread.getByRole("button", { name: "Odeslat" }).click();
  await expect(thread.locator("li.msg.me").last().locator(".msg-quote")).toContainText("Ano, je v");
  const thanks = ((await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; text?: string; souvisi?: { key: string }; odpoved_na?: { created_by: string } }[])
    .find((p) => p.type === "msg" && p.text === "Díky, tak to zavřu.");
  expect(thanks?.souvisi?.key).toBe("j-WEB-1144");
  expect(thanks?.odpoved_na?.created_by).toBe("claude");

  // a task's detail too
  await page.keyboard.press("Escape");
  await page.goto("/p/vyletnik/ukoly");
  await page.getByRole("button", { name: /Zavolat Evě o exportu/ }).click();
  await thread.getByPlaceholder("Napiš Claudovi k tomuhle…").fill("A kdy?");
  await thread.getByRole("button", { name: "Odeslat" }).click();
  await expect(thread.locator("li.msg.me")).toContainText("A kdy?");
  await page.keyboard.press("Escape");

  // Zprávy: chips with the item; a tap opens it
  await page.goto("/p/vyletnik/zpravy");
  const chip = page.locator("li.msg .msg-rel", { hasText: "WEB-1144" }).first();
  await expect(chip).toBeVisible();
  await expect(page.locator("li.msg .msg-rel", { hasText: "Zavolat Evě o exportu" })).toBeVisible();
  await chip.click();
  await expect(dlg.getByRole("heading", { name: "Export tras do GPX" })).toBeVisible();
});

test("levý panel jde sbalit tlačítkem i klávesou [, pamatuje si to; v textovém poli [ nepřepíná", async ({ page, context }) => {
  await login(page);
  await page.goto("/p/vyletnik/ukoly");
  const fold = page.locator("aside.rail[aria-label=Navigace]").getByRole("button", { name: "Sbalit levý panel" });
  if (isPhone(page)) { await expect(fold).toBeHidden(); return; }
  const railW = () => page.locator("aside.rail[aria-label=Navigace]").evaluate((e) => e.getBoundingClientRect().width);
  await expect(fold).toBeVisible();
  await expect.poll(railW).toBeGreaterThan(200);
  await fold.click();
  await expect(page.locator("html")).toHaveAttribute("data-rail", "sbaleny");
  await expect.poll(railW).toBeLessThan(80);
  expect((await context.cookies()).find((c) => c.name === "kokpit-panel")?.value).toBe("sbaleny");
  // project icons stay, with a tooltip
  await expect(page.locator("aside.rail[aria-label=Navigace]").getByRole("link", { name: /Výletník/ })).toBeVisible();
  // the server renders it folded (no flash)
  const html = await (await page.request.get("/p/vyletnik/ukoly")).text();
  expect(html).toContain('data-rail="sbaleny"');
  await page.reload();
  await expect(page.locator("aside.rail[aria-label=Navigace]").getByRole("button", { name: "Rozbalit levý panel" })).toBeVisible();
  // [ in a text field types; elsewhere it unfolds
  const field = page.locator("main input.field").first();
  await field.click();
  await page.keyboard.press("[");
  await expect(page.locator("html")).toHaveAttribute("data-rail", "sbaleny");
  await expect(field).toHaveValue("[");
  await field.fill("");
  await field.blur(); // focus out of the field (the desktop header with the h1 is only for screen readers now)
  await page.keyboard.press("[");
  await expect(page.locator("html")).not.toHaveAttribute("data-rail", /./);
  await expect.poll(railW).toBeGreaterThan(200);
  expect((await context.cookies()).find((c) => c.name === "kokpit-panel")?.value ?? "").toBe("");
});

/** Has the page's "read" reached the database: nothing of the project's messages is newer than `messages_seen_at`? */
const allRead = () => db(async (sql) => (await sql`select p.messages_seen_at >= max(i.created_at) as ok from projects p
  join items i on i.project_id = p.id and i.kind = 'msg' where p.slug = 'vyletnik' group by p.messages_seen_at`)[0]?.ok === true);

/**
 * A message from the session that is still unread a moment later. The "read" of a page that showed Zprávy just before
 * (the test before this one, the run before this one with --repeat-each) may still be on its way to the server: when
 * it lands after the message, it swallows its bubble — then the message is sent once more.
 */
async function postUnread(request: APIRequestContext, token: string, text: string) {
  for (let i = 0; i < 5; i++) {
    expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);
    await new Promise((r) => setTimeout(r, 500));
    if (!(await allRead())) return;
  }
  throw new Error("zpráva nezůstala nepřečtená");
}

test("bublina nepřečtených zpráv u projektu vede rovnou do Zpráv; název projektu otevře Teď", async ({ page, request }) => {
  const token = await projectToken();
  await postUnread(request, token, "Nová zpráva pro bublinu.");
  await login(page);
  await page.goto("/?vyber=1");
  const unread = /^Zprávy: \d+ nepřečten/;
  if (isPhone(page)) {
    const sheet = page.locator("html[data-drawer] aside.rail[aria-label=Navigace]");
    // a tap right after the page loads can come before the page reacts to taps (a busy computer): tap until the sheet is there
    await expect(async () => {
      await page.locator(".topbar .switcher").click();
      await expect(sheet).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 20_000 });
    await sheet.getByRole("link", { name: unread }).click();
    await expect(page).toHaveURL(/\/p\/vyletnik\/zpravy$/);
    await expect(page.locator("html[data-drawer] aside.rail[aria-label=Navigace]")).toHaveCount(0);
    await expect.poll(allRead).toBe(true); // the "read" has landed: it cannot swallow the next test's message
    return;
  }
  const rail = page.locator("aside.rail[aria-label=Navigace]");
  // the name opens the project's Teď (the rest of the row opens Zprávy — e2e/menu.spec.ts); the messages stay unread
  await rail.getByRole("link", { name: "Výletník — Teď", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/vyletnik$/);
  await page.goto("/?vyber=1");
  await rail.getByRole("link", { name: unread }).click();
  await expect(page).toHaveURL(/\/p\/vyletnik\/zpravy$/);
  await expect(page.locator("li.msg").last()).toContainText("Nová zpráva pro bublinu.");
  // Zprávy marked as read before the next message comes (networkidle alone raced under load: the read landed after
  // the next message and swallowed its bubble) — wait until the database says so
  await expect.poll(allRead).toBe(true);
  // folded strip: the bubble is a link too
  expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text: "Ještě jedna." } })).status()).toBe(201);
  await page.goto("/?vyber=1");
  await rail.getByRole("button", { name: "Sbalit levý panel" }).click();
  await rail.getByRole("link", { name: unread }).click();
  await expect(page).toHaveURL(/\/p\/vyletnik\/zpravy$/);
});
