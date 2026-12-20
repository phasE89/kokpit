/**
 * Claude Code's permission prompts answered from Kokpit: a request posted by the hook (`kokpit.py permit`) shows as a
 * red card at the top of Přehled and of the project's Teď, and in its Zprávy pinned right above the message field,
 * within seconds; no countdown, how long it waits; its text is literal (no HTML, no Markdown); "Povolit jednou" /
 * "Zamítnout" reach the hook exactly once; one whose hook stopped asking (45 s) shows nothing; the Zprávy badges turn
 * red; the switch in Nastavení off refuses new ones; a long command never makes the phone wider. A prompt the hook
 * keeps for the terminal (`terminal`) has a card too — why it cannot be allowed here, and "Zamítnout" alone.
 * E2E_SHOTS=<folder> also saves screenshots.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const SHOTS = process.env.E2E_SHOTS;
const LOOK = process.env.E2E_LOOK ?? "klasicky";
const HTML = `<img src=x onerror=alert(1)> **bold** [odkaz](https://example.com)`;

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
async function tokenFor(slug: string) {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await db(async (sql) => {
    await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = ${slug}`;
    await sql`delete from permit_requests`;
    await sql`update settings set remote_permits = true`;
    await sql`delete from rate_buckets`;
  });
  return token;
}
const nonce = () => randomBytes(24).toString("base64url");
async function ask(request: APIRequestContext, token: string, summary: string, tool = "Bash", kind = "command", terminal?: string) {
  const n = nonce();
  const r = await request.post("/api/v1/permits", { headers: { authorization: `Bearer ${token}` }, data: { nonce: n, tool, kind, summary, ...(terminal ? { terminal } : {}) } });
  expect(r.status(), await r.text()).toBe(201);
  return { id: (await r.json()).id as string, nonce: n };
}
const hookGet = async (request: APIRequestContext, token: string, id: string) =>
  (await request.get(`/api/v1/permits/${id}`, { headers: { authorization: `Bearer ${token}` } })).json();
const phone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 720;
/** The red count on the project's Zprávy (phone: the bottom bar; computer: the tab). */
const zpravyHot = (page: Page) => phone(page)
  ? page.locator(".bottombar .bb-item", { hasText: "Zprávy" }).locator(".bb-badge.hot")
  : page.locator(".tabs .tab", { hasText: "Zprávy" }).locator(".count.hot");

test("povolení: karta nahoře v Přehledu do pár sekund, text doslova, „Povolit jednou“ dojde hooku jednou", async ({ page, request }) => {
  test.setTimeout(60_000);
  const token = await tokenFor("vyletnik");
  page.on("dialog", () => { throw new Error("a dialog opened — the summary ran as HTML"); });
  await login(page);
  await expect(page.locator(".permit")).toHaveCount(0);
  const p = await ask(request, token, `${HTML}\nnpm run build && npm test`);
  const card = page.locator(`.permit[data-permit="${p.id}"]`);
  await expect(card).toBeVisible({ timeout: 8_000 }); // the 3 s poll, not the 2-minute refresh
  // the very first thing on the page
  expect(await page.locator(".permits").evaluate((e) => e.previousElementSibling === null)).toBe(true);
  await expect(card.locator(".permit-title")).toContainText("Claude čeká na povolení");
  await expect(card.locator(".permit-proj")).toHaveText("Výletník");
  await expect(card.locator(".permit-tool code")).toHaveText("Bash");
  // no countdown: how long it has been waiting
  await expect(card.locator(".permit-waited")).toHaveText("čeká < 1 min");
  const pre = card.locator("pre.permit-pre");
  await expect(pre).toHaveText(`${HTML}\nnpm run build && npm test`);
  await expect(pre.locator("img, a, strong, b")).toHaveCount(0);
  expect(await pre.evaluate((e) => e.innerHTML)).toContain("&lt;img src=x");
  // two different buttons, not side by side
  const deny = card.getByRole("button", { name: "Zamítnout" });
  const allow = card.getByRole("button", { name: "Povolit jednou" });
  const [db1, ab] = [(await deny.boundingBox())!, (await allow.boundingBox())!];
  expect(Math.max(ab.x - (db1.x + db1.width), db1.x - (ab.x + ab.width), ab.y - (db1.y + db1.height))).toBeGreaterThanOrEqual(24);
  expect(await deny.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(await allow.evaluate((e) => getComputedStyle(e).backgroundColor));
  if (SHOTS) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/permit-${LOOK}-${phone(page) ? "telefon" : "pocitac"}-prehled.png` });
  }
  expect(await hookGet(request, token, p.id)).toEqual({ id: p.id, status: "pending", nonce: p.nonce });
  await allow.click();
  await expect(card.locator(".permit-result")).toHaveText("Povoleno — předáno do terminálu");
  // answered: only a short confirmation is left — no command, no answer buttons, just a way to send it away
  await expect(card.locator("pre, .permit-actions, .permit-tool")).toHaveCount(0);
  await expect(card.getByRole("button")).toHaveCount(1);
  await expect(card.getByRole("button", { name: "Zavřít" })).toBeVisible();
  expect(await hookGet(request, token, p.id)).toEqual({ id: p.id, status: "answered", nonce: p.nonce, answer: "allow" });
  expect(await hookGet(request, token, p.id)).toEqual({ id: p.id, status: "consumed", nonce: p.nonce });
  // … and it leaves by itself in a few seconds (the owner, 17. 12. 2026: "povolil jsem a nemůžu to zmizet")
  await expect(card).toHaveCount(0, { timeout: 7_000 });
  await expect(page.locator(".permits")).toHaveCount(0);
  // the log has a line with the tool's name only
  const [log] = await db((sql) => sql`select title from items where kind = 'log' and project_id = (select id from projects where slug = 'vyletnik') order by created_at desc limit 1`);
  expect(log.title).toBe("Povoleno z Kokpitu: Bash");
});

test("povolení: v Teď projektu nahoře; „Zamítnout“; žádost, na kterou se hook přestal ptát, nemá kartu", async ({ page, request }) => {
  test.setTimeout(60_000);
  const token = await tokenFor("vyletnik");
  await login(page);
  await page.goto("/p/vyletnik");
  const p = await ask(request, token, "rm -rf build && npm run build");
  const card = page.locator(`.permit[data-permit="${p.id}"]`);
  await expect(card).toBeVisible({ timeout: 8_000 });
  await expect(card.locator(".permit-proj")).toHaveText("Výletník");
  expect(await page.locator(".permits").evaluate((e) => e.previousElementSibling === null)).toBe(true);
  await card.getByRole("button", { name: "Zamítnout" }).click();
  await expect(card.locator(".permit-result")).toHaveText("Zamítnuto");
  // a tap on the answered card sends it away at once
  await card.locator(".permit-result").click();
  await expect(card).toHaveCount(0, { timeout: 1_500 });
  expect((await hookGet(request, token, p.id)).answer).toBe("deny");

  // its hook has not asked for a minute (Claude exited, the computer sleeps): no card anywhere, the badge is not red
  const q = await ask(request, token, "npm run lint");
  await db((sql) => sql`update permit_requests set seen_at = now() - interval '1 minute' where id = ${q.id}`);
  await page.reload();
  await page.waitForTimeout(4_000);
  await expect(page.locator(`.permit[data-permit="${q.id}"]`)).toHaveCount(0);
  await expect(zpravyHot(page)).toHaveCount(0);
  for (const path of ["/", "/p/vyletnik/zpravy"]) {
    await page.goto(path);
    await page.waitForTimeout(4_000);
    await expect(page.locator(".permit")).toHaveCount(0);
  }
  await expect(page.locator(".msg-unread.hot")).toHaveCount(0);
  // the hook asks again (the computer woke up): the request is live, the card is back
  expect((await hookGet(request, token, q.id)).status).toBe("pending");
  await expect(page.locator(`.msgs-dock .permit[data-permit="${q.id}"]`)).toBeVisible({ timeout: 8_000 });
});

test("povolení: dotaz, který smí povolit jen terminál — karta řekne proč, má jen „Zamítnout“, a zamítnutí dojde hooku", async ({ page, request }) => {
  test.setTimeout(60_000);
  const token = await tokenFor("vyletnik");
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle"); // hydrated: the poll is running
  // a removal through a variable: the command is shown (it passed the hook's checks), allowing is not offered
  const cmd = "OUT=/home/u/vystup; rm -f $OUT/*; node snimky.mjs $OUT";
  const p = await ask(request, token, cmd, "Bash", "command", "rm");
  const card = page.locator(`.msgs-dock .permit[data-permit="${p.id}"]`);
  await expect(card).toBeVisible({ timeout: 8_000 });
  await expect(card.locator(".permit-title")).toContainText("Claude čeká v terminálu");
  await expect(card.locator(".permit-why")).toHaveText("Z Kokpitu to povolit nejde: maže mimo složku projektu nebo přes proměnnou. Povolit to můžeš jen u počítače; zamítnout i odsud.");
  await expect(card.locator("pre.permit-pre")).toHaveText(cmd);
  await expect(card.getByRole("button")).toHaveText(["Zamítnout"]);
  await expect(zpravyHot(page)).toBeVisible(); // it blocks the session like any other prompt: Zprávy are red
  // a command that looks like it holds a secret: nothing of it is here
  const q = await ask(request, token, "-", "Bash", "command", "secret");
  const card2 = page.locator(`.msgs-dock .permit[data-permit="${q.id}"]`);
  await expect(card2).toBeVisible({ timeout: 8_000 });
  await expect(card2.locator(".permit-why")).toContainText("vypadá, že obsahuje heslo nebo klíč");
  await expect(card2.locator("pre")).toHaveCount(0);
  await expect(card2.getByRole("button")).toHaveText(["Zamítnout"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/povoleni-terminal-${LOOK}-${phone(page) ? "telefon" : "pocitac"}.png` });
  // no page wider than the phone
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // the deny reaches the hook, once
  await card.getByRole("button", { name: "Zamítnout" }).click();
  await expect(card.locator(".permit-result")).toHaveText("Zamítnuto");
  expect((await hookGet(request, token, p.id)).answer).toBe("deny");
  expect((await hookGet(request, token, p.id)).status).toBe("consumed");
  // nobody can allow the other one: not the page (no button), not the server action behind it
  expect(await db(async (sql) => (await sql`update permit_requests set status = 'answered', answer = 'allow', answered_at = now() where id = ${q.id} returning id`.catch(() => [])).length)).toBe(0);
  expect((await hookGet(request, token, q.id)).status).toBe("pending");
});

test("povolení: ve Zprávách připíchnutá nad polem pro zprávu, Zprávy svítí červeně, odpověď odtud dojde hooku", async ({ page, request }) => {
  test.setTimeout(60_000);
  const token = await tokenFor("vyletnik");
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await expect(page.locator(".msg-compose textarea")).toBeVisible();
  const p = await ask(request, token, "npm run e2e -- povoleni.spec.ts\ngit status");
  const card = page.locator(`.msgs-dock .permit[data-permit="${p.id}"]`);
  await expect(card).toBeVisible({ timeout: 8_000 });
  await expect(card.locator(".permit-proj")).toHaveText("Výletník");
  await expect(card.locator(".permit-waited")).toHaveText("čeká < 1 min");
  await expect(card.locator("pre.permit-pre")).toHaveText("npm run e2e -- povoleni.spec.ts\ngit status");
  // in the field's dock, first, right above the field — and both in sight together
  expect(await page.locator(".msgs-dock").evaluate((d) => d.firstElementChild?.classList.contains("permits"))).toBe(true);
  const field = page.locator(".msgs-dock .msg-compose textarea");
  const [cb, fb] = [(await card.boundingBox())!, (await field.boundingBox())!];
  expect(cb.y + cb.height).toBeLessThanOrEqual(fb.y);
  const vh = page.viewportSize()!.height;
  expect(cb.y).toBeGreaterThanOrEqual(0);
  expect(fb.y + fb.height).toBeLessThanOrEqual(vh);
  // the Zprávy tab counts it, red (phone: the bottom bar; computer: the tab and the project's bubble in the left panel)
  await expect(zpravyHot(page)).toBeVisible();
  if (!phone(page)) await expect(page.locator(".rail .proj-row", { hasText: "Výletník" }).locator("a.msg-unread.hot")).toBeVisible();
  const tap = { deny: card.getByRole("button", { name: "Zamítnout" }), allow: card.getByRole("button", { name: "Povolit jednou" }) };
  for (const b of [tap.deny, tap.allow]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  if (SHOTS) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/permit-${LOOK}-${phone(page) ? "telefon" : "pocitac"}-zpravy.png` });
  }
  await tap.allow.click();
  await expect(card.locator(".permit-result")).toHaveText("Povoleno — předáno do terminálu");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/permit-${LOOK}-${phone(page) ? "telefon" : "pocitac"}-povoleno.png` });
  // the confirmation is one short strip over the thread, not the whole card any more
  expect((await card.boundingBox())!.height).toBeLessThan(110);
  expect(await hookGet(request, token, p.id)).toEqual({ id: p.id, status: "answered", nonce: p.nonce, answer: "allow" });
  // answered: nothing waits, the Zprávy badge is not red any more
  await expect(zpravyHot(page)).toHaveCount(0);
  await expect(page.locator(".msg-unread.hot")).toHaveCount(0);
});

test("povolení: přepínač v Nastavení vypnutý = žádost se nepřijme a čekající zmizí", async ({ page, request }) => {
  test.setTimeout(60_000);
  const token = await tokenFor("vyletnik");
  const waiting = await ask(request, token, "npm test");
  await login(page);
  await page.goto("/nastaveni");
  const sw = page.getByRole("switch", { name: "Povolovat příkazy z Kokpitu" });
  await sw.scrollIntoViewIfNeeded();
  await expect(sw).toBeChecked();
  await expect(page.getByText("Kdo zná heslo do Kokpitu, může na tvém počítači povolit příkaz, o který agent požádá.")).toBeVisible();
  if (SHOTS) {
    await page.locator("#povoleni-h").evaluate((e) => e.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/permit-${LOOK}-${phone(page) ? "telefon" : "pocitac"}-nastaveni.png` });
  }
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect.poll(async () => (await db((sql) => sql`select remote_permits from settings`))[0].remote_permits).toBe(false);
  const r = await request.post("/api/v1/permits", { headers: { authorization: `Bearer ${token}` }, data: { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" } });
  expect(r.status()).toBe(403);
  expect((await r.json()).error.code).toBe("permits_off");
  expect((await hookGet(request, token, waiting.id)).status).toBe("withdrawn");
  await page.goto("/");
  await page.waitForTimeout(4_000);
  await expect(page.locator(".permit")).toHaveCount(0);
  // back on
  await page.goto("/nastaveni");
  await page.getByRole("switch", { name: "Povolovat příkazy z Kokpitu" }).click();
  await expect.poll(async () => (await db((sql) => sql`select remote_permits from settings`))[0].remote_permits).toBe(true);
});

test("povolení: telefon — příkaz o 1500 znacích nerozšíří stránku", async ({ page, request }) => {
  test.skip(!phone(page), "jen telefon");
  test.setTimeout(60_000);
  const token = await tokenFor("vyletnik");
  const long = ("npx playwright test e2e/povoleni.spec.ts --project telefon --reporter=list " + "x".repeat(300) + " ").repeat(4).slice(0, 1500);
  const p = await ask(request, token, long);
  await login(page);
  for (const path of ["/", "/p/vyletnik", "/p/vyletnik/zpravy"]) {
    await hookGet(request, token, p.id); // the hook's poll keeps the request alive
    await page.goto(path);
    const card = page.locator(`.permit[data-permit="${p.id}"]`);
    await expect(card).toBeVisible({ timeout: 8_000 });
    await expect(card.locator("pre")).toHaveText(long);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, path).toBeLessThanOrEqual(0);
    const box = (await card.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // both buttons reachable on the phone
    for (const name of ["Zamítnout", "Povolit jednou"]) {
      const b = (await card.getByRole("button", { name }).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(390);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    // in Zprávy the long command scrolls inside its box; the field stays on the screen above the bottom bar
    if (path.endsWith("/zpravy")) {
      const pre = card.locator("pre");
      expect(await pre.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
      const fb = (await page.locator(".msgs-dock .msg-compose textarea").boundingBox())!;
      const bar = (await page.locator(".bottombar").boundingBox())!;
      expect(fb.y + fb.height).toBeLessThanOrEqual(bar.y);
      expect(box.y).toBeGreaterThanOrEqual(0);
    }
  }
});
