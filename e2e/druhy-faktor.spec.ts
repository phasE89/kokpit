/**
 * Druhý faktor (Nastavení → Druhý faktor, docs/bezpecnost.md): turned on with a code from the app, ten recovery codes
 * shown once, every session opened with the password alone ends; from then on a login needs the password and a code
 * (or a recovery code, once); a wrong code, a wrong password and a code refused by the brake read the same; off
 * again with a code.
 * The codes are computed here by an implementation of its own (RFC 6238), not by the app's.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createHmac } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;

function appCode(secret: string, step: number): string {
  let bits = "";
  for (const c of secret.replace(/\s/g, "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const stepNow = () => Math.floor(Date.now() / 30_000);

async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try { return await fn(sql); } finally { await sql.end(); }
}
const reset = () => db(async (sql) => {
  await sql`update settings set totp_secret = null, totp_pending = null, totp_on_at = null, totp_last_step = 0 where id = 1`;
  await sql`delete from second_factor_codes`;
  await sql`delete from login_attempts`;
});
/** Addresses of this run's "other computers" (the brake of the password counts by address). */
const run = Math.floor(Math.random() * 200);

async function fill(page: Page, password: string, code?: string, recovery = false) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", password);
  if (code !== undefined) {
    if (recovery) await page.getByRole("button", { name: "Záložní kód" }).click();
    await page.fill("#kod", code);
  }
  await page.click("button[type=submit]");
}
const fresh = async (browser: Browser) => (await browser.newContext()).newPage();

test.beforeAll(reset);
test.afterAll(reset);

test("druhý faktor: zapnutí kódem z aplikace, přihlášení heslem a kódem, záložní kód jednou, brzda, vypnutí", async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  // another device, logged in with the password alone before the second factor exists
  const other = await fresh(browser);
  await fill(other, PW);
  await other.waitForURL(/\/$/);
  await expect(other.locator("#kod")).toHaveCount(0);

  await fill(page, PW);
  await page.waitForURL(/\/$/);
  await page.goto("/nastaveni");
  const sf = page.locator("section.second-factor");
  await expect(sf.getByRole("heading", { name: "Druhý faktor" })).toBeVisible();
  await sf.getByRole("button", { name: "Zapnout druhý faktor" }).click();
  // the secret once: a QR code, a link for the phone, the text
  await expect(sf.locator("svg.qr")).toBeVisible();
  const secret = ((await sf.locator(".sf-secret").textContent()) ?? "").replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  await expect(sf.getByRole("link", { name: "Přidat do aplikace" })).toHaveAttribute("href", new RegExp(`^otpauth://totp/Kokpit:localhost\\?secret=${secret}&issuer=Kokpit`));
  const qr = await sf.locator("svg.qr").boundingBox();
  expect(qr!.width, "QR kód se vejde na šířku").toBeLessThanOrEqual((page.viewportSize()?.width ?? 400) - 20);

  // a wrong code turns nothing on
  const right = appCode(secret, stepNow());
  await sf.locator("#sf-kod").fill(right === "000000" ? "000001" : "000000");
  await sf.getByRole("button", { name: "Zapnout", exact: true }).click();
  await expect(sf.getByRole("alert")).toContainText("Kód nesedí");
  await sf.locator("#sf-kod").fill(appCode(secret, stepNow()));
  await sf.getByRole("button", { name: "Zapnout", exact: true }).click();

  // ten recovery codes, once
  const list = sf.getByRole("list", { name: "Záložní kódy" }).locator("li code");
  await expect(list).toHaveCount(10);
  const recovery = await list.allTextContents();
  for (const c of recovery) expect(c).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  await sf.getByRole("button", { name: "Mám je uložené" }).click();
  await expect(sf).toContainText(/Zapnuto od dnes \d{1,2}:\d{2}\./);
  await expect(sf).toContainText("Záložních kódů zbývá: 10.");
  await expect(sf.getByRole("list", { name: "Záložní kódy" })).toHaveCount(0);

  // this browser stays in (a new session came with the answer); the one logged in with the password alone is out
  await page.reload();
  await expect(page).toHaveURL(/\/nastaveni$/);
  await expect(page.locator("section.second-factor")).toContainText("Záložních kódů zbývá: 10.");
  await other.goto("/");
  await expect(other).toHaveURL(/\/prihlaseni$/);

  // a login now needs the code: none, a wrong one and a wrong password with the right one all stay out
  await expect(other.locator("#kod")).toBeVisible();
  await fill(other, PW);
  await expect(other.locator("#login-err")).toContainText("Zadej i kód z aplikace");
  const next = () => appCode(secret, stepNow() + 1); // the step after: the code that turned it on is spent
  await fill(other, PW, next() === "000000" ? "000001" : "000000");
  await expect(other.locator("#login-err")).toHaveText("Heslo nebo kód nesedí.");
  await fill(other, "spatne-heslo", next());
  await expect(other.locator("#login-err")).toHaveText("Heslo nebo kód nesedí.");
  await expect(other.locator(".login-hint")).toContainText("Záložní kód funguje vždy.");
  await expect(other).toHaveURL(/\/prihlaseni$/);
  await fill(other, PW, next());
  await other.waitForURL(/\/$/);

  // the owner sees that the right password came with a wrong code
  await other.goto("/nastaveni");
  const sf2 = other.locator("section.second-factor");
  await expect(sf2).toContainText(/Naposledy přišlo správné heslo se špatným kódem dnes \d{1,2}:\d{2}\./);

  // a recovery code gets in once
  const third = await fresh(browser);
  await fill(third, PW, recovery[0].toLowerCase(), true);
  await third.waitForURL(/\/$/);
  const fourth = await fresh(browser);
  await fill(fourth, PW, recovery[0], true);
  await expect(fourth.locator("#login-err")).toHaveText("Heslo nebo kód nesedí.");
  await other.reload();
  await expect(sf2).toContainText("Záložních kódů zbývá: 9.");

  // the brake of the second factor: five wrong codes with the right password, each from another address (one address
  // would be stopped by the brake of the password first) — codes of the app now wait, and the right one reads exactly
  // as a wrong one; a recovery code gets in, and with that login the app's codes are taken again
  const from = async (n: number) => (await browser.newContext({ baseURL, extraHTTPHeaders: { "x-real-ip": `10.78.${run}.${n}` } })).newPage();
  const notRight = () => ([-1, 0, 1].some((d) => appCode(secret, stepNow() + d) === "000000") ? "000001" : "000000");
  for (let n = 1; n <= 5; n++) {
    const p = await from(n);
    await fill(p, PW, notRight());
    await expect(p.locator("#login-err")).toHaveText("Heslo nebo kód nesedí.");
    await p.context().close();
  }
  await db((sql) => sql`update settings set totp_last_step = 0 where id = 1`); // no step accepted yet stands in the right code's way
  const sixth = await from(6);
  await fill(sixth, PW, appCode(secret, stepNow()));
  await expect(sixth.locator("#login-err")).toHaveText("Heslo nebo kód nesedí.");
  await expect(sixth.locator(".login-hint")).toContainText("Záložní kód funguje vždy.");
  await expect(sixth).toHaveURL(/\/prihlaseni$/);
  await fill(sixth, PW, recovery[2], true);
  await sixth.waitForURL(/\/$/);
  const seventh = await from(7);
  await fill(seventh, PW, appCode(secret, stepNow()));
  await seventh.waitForURL(/\/$/);
  await other.reload();
  await expect(sf2).toContainText("Záložních kódů zbývá: 8.");

  // new recovery codes and off both ask for a code
  await sf2.getByRole("button", { name: "Nové záložní kódy" }).click();
  await sf2.locator("#sf-over").fill("000000");
  await sf2.getByRole("button", { name: "Vytvořit nové kódy" }).click();
  await expect(sf2.getByRole("alert")).toContainText("Kód nesedí");
  await sf2.locator("#sf-over").fill(recovery[1]);
  await sf2.getByRole("button", { name: "Vytvořit nové kódy" }).click();
  const list2 = sf2.getByRole("list", { name: "Záložní kódy" }).locator("li code");
  await expect(list2).toHaveCount(10);
  const recovery2 = await list2.allTextContents();
  expect(recovery2.some((c) => recovery.includes(c))).toBe(false);
  await sf2.getByRole("button", { name: "Mám je uložené" }).click();
  await sf2.getByRole("button", { name: "Vypnout", exact: true }).click();
  await sf2.locator("#sf-over").fill(recovery2[0]);
  await sf2.getByRole("button", { name: "Vypnout druhý faktor" }).click();
  await expect(sf2.getByRole("button", { name: "Zapnout druhý faktor" })).toBeVisible();

  // off: the login asks for the password alone again
  await fourth.goto("/prihlaseni");
  await expect(fourth.locator("#kod")).toHaveCount(0);
  await fill(fourth, PW);
  await fourth.waitForURL(/\/$/);
});
