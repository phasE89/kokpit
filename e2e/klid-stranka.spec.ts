/**
 * The owner's page on screen does not keep the database awake (src/lib/newsGate.ts): while nothing is written its polls
 * ask only `/novinky` (the quiet polls' cache) and send no server action; an agent's message is on the page within a
 * poll. Neon's free plan ran out on 21. 12. 2026 with a page left open.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}
async function tokenFor(slug: string) {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try {
    await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = ${slug}`;
    await sql`delete from permit_requests`;
    await sql`update settings set remote_permits = true`;
    await sql`delete from rate_buckets`;
  } finally { await sql.end(); }
  return token;
}
const say = async (request: APIRequestContext, token: string, text: string) =>
  expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);

test("klid: otevřená stránka bez novinek se databáze neptá; zpráva agenta přijde do jednoho kola", async ({ page, request }) => {
  test.setTimeout(120_000);
  const token = await tokenFor("vyletnik");
  await login(page);
  await page.waitForLoadState("networkidle");
  // the Zprávy of one project open: its own 20 s poll runs too
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle");
  // the first reads after loading, and the one round after them: opening Zprávy marks them read — the owner's own
  // write moves the news string, and each poll reads once more (15 s, 20 s)
  await page.waitForTimeout(23_000);

  const actions: string[] = [];
  const news: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) actions.push(r.url());
    if (new URL(r.url()).pathname === "/novinky") news.push(r.url());
  });
  await page.waitForTimeout(25_000); // the work poll (15 s), Zprávy (20 s), the permits poll (3 s)
  expect(news.length, "the polls asked the news string").toBeGreaterThan(0);
  expect(actions, "nothing written: no server action, no database").toEqual([]);

  // an agent writes: the next poll reads, the message is on the page
  const text = `Klid ${randomBytes(3).toString("hex")}`;
  await say(request, token, text);
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 25_000 });
  expect(actions.length, "the write was read").toBeGreaterThan(0);
});
