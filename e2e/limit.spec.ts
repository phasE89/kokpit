/** A Claude limit that ran out: a quiet line in Zprávy (not a bubble), "vyčerpáno" with "do 22:00" in the usage meter. */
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
async function projectToken() {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`;
  await sql`delete from limit_events`;
  await sql.end();
  return token;
}

test("limit vyčerpán → řádek ve Zprávách a ukazatel spotřeby; obnoven → druhý řádek", async ({ page, request }) => {
  test.setTimeout(90_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const reset = new Date(Date.now() + 2 * 3600_000).toISOString();
  expect((await request.post("/api/v1/usage", { headers: auth, data: { five_hour: { used_pct: 100, resets_at: reset }, week: { used_pct: 61, resets_at: new Date(Date.now() + 4 * 86_400_000).toISOString() }, account: "1234abcd", measured_at: new Date().toISOString(), source: "usage" } })).status()).toBe(200);
  expect((await (await request.post("/api/v1/limit", { headers: auth, data: { kind: "exhausted", window: "five_hour", resets_at: reset } })).json()).stored).toBe(true);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const line = page.locator("li.msg-sys.k-exhausted");
  await expect(line).toContainText(/Limit Claude vyčerpán \(5 h\) · obnoví se (zítra )?v/); // an hour ahead can be tomorrow near midnight
  await expect(line.locator(".bubble")).toHaveCount(0);
  if ((page.viewportSize()?.width ?? 0) >= 1024) await expect(page.locator("aside.rail .usage-line[data-k=five_hour]")).toContainText(/5 h · vyčerpáno\s*do\s(zítra\s)?\d{1,2}:\d\d/);
  // back: a second line, the first one marked resolved (the open tab picks it up with its next question)
  expect((await (await request.post("/api/v1/limit", { headers: auth, data: { kind: "restored", window: "five_hour" } })).json()).stored).toBe(true);
  await expect(page.locator("li.msg-sys.k-restored")).toContainText("Limit Claude obnoven (5 h)", { timeout: 30_000 });
  await expect(page.locator("li.msg-sys.k-exhausted")).toContainText("už obnoven");
});
