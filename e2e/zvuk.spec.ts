/**
 * The sound of a new message (migration 035): switched on and tried in Nastavení, or by the loudspeaker
 * button of the menu / the phone's header, then played for a message from any
 * project — with the page in front of him and with the tab in the background — and not for what was there before.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const LOOK = process.env.E2E_LOOK ?? "klasicky";
const SHOTS = process.env.E2E_SHOTS;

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
/** The page goes to the background or comes back (as in verze.spec.ts). */
async function setVisibility(page: Page, state: "hidden" | "visible") {
  await page.evaluate((st) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => st });
    document.dispatchEvent(new Event("visibilitychange"));
    if (st === "visible") window.dispatchEvent(new Event("focus"));
  }, state);
}
const say = async (request: APIRequestContext, token: string, text: string) =>
  expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);
/** Counts what starts to sound: "chime" (the built-in notes) and "file" (the owner's). */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __played: string[] };
    w.__played = [];
    for (const [proto, what] of [[OscillatorNode.prototype, "chime"], [AudioBufferSourceNode.prototype, "file"]] as const) {
      const p = proto as unknown as { start: (...a: number[]) => void };
      const real = p.start;
      p.start = function (...a: number[]) { w.__played.push(what); return real.apply(this, a); };
    }
  });
}
const played = (page: Page) => page.evaluate(() => (window as unknown as { __played: string[] }).__played);
/** 0.1 s of a tone as a WAV file. */
function wav(): Buffer {
  const n = 800;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + n * 2, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(8000, 24); h.writeUInt32LE(16000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(n * 2, 40);
  const d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(8000 * Math.sin(i / 3)), i * 2);
  return Buffer.concat([h, d]);
}
const reset = () => db(async (sql) => { await sql`update settings set sound = null, sound_type = null, sound_hash = null`; });

test.beforeEach(reset);
test.afterAll(reset);

test("zvuk: zapnout, vyzkoušet, vlastní soubor; zpráva zahraje na stránce i na pozadí", async ({ page, request }, info) => {
  test.setTimeout(150_000);
  const token = await tokenFor("vyletnik");
  await say(request, token, "Na úvod.");
  await listen(page);
  await login(page);
  await page.goto("/nastaveni");
  await page.waitForLoadState("networkidle");
  const box = page.locator("section", { has: page.locator("#zvuk-h") });
  const sw = box.getByRole("switch");
  await expect(sw).not.toBeChecked();
  expect(await played(page)).toEqual([]);

  // switching it on plays the built-in chime (two notes) at once
  await sw.click();
  await expect(sw).toBeChecked();
  await expect.poll(() => played(page)).toEqual(["chime", "chime"]);
  // his own file: heard right after the upload, and by "Vyzkoušet"; a file that is no sound is refused
  await page.locator("#zvuk-soubor").setInputFiles({ name: "x.wav", mimeType: "audio/wav", buffer: Buffer.from("<svg>") });
  await expect(box.getByRole("alert")).toContainText("WAV, MP3 nebo OGG");
  await page.locator("#zvuk-soubor").setInputFiles({ name: "hotovo.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(box.getByRole("button", { name: "Vrátit výchozí" })).toBeVisible();
  await expect(box.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => played(page)).toEqual(["chime", "chime", "file"]);
  await box.getByRole("button", { name: "Vyzkoušet" }).click();
  await expect.poll(async () => (await played(page)).length).toBe(4);
  await box.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/zvuk-${LOOK}-${info.project.name}.png` });

  // a message while he looks at the page (the 15 s poll)
  await say(request, token, "Hotovo.");
  await expect.poll(async () => (await played(page)).length, { timeout: 25_000 }).toBe(5);
  // and with the tab in the background; a push tells the window to ask at once
  await setVisibility(page, "hidden");
  await page.waitForTimeout(1500);
  await say(request, token, "A ještě jedna.");
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "kokpit-push" } })));
  await expect.poll(async () => (await played(page)).length, { timeout: 8_000 }).toBe(6);
  expect((await played(page)).slice(2)).toEqual(["file", "file", "file", "file"]);
});

test("zvuk: tlačítko s reproduktorem — vypnuté mlčí a vydrží obnovení stránky, zapnuté hraje", async ({ page, request }, info) => {
  test.setTimeout(120_000);
  const token = await tokenFor("vyletnik");
  // the owner has a file of his own: a device that has not chosen sounds
  await db(async (sql) => { await sql`update settings set sound = ${wav()}, sound_type = 'audio/wav', sound_hash = '0123456789abcdef'`; });
  await listen(page);
  await login(page);
  await page.goto("/p/vyletnik/ukoly");
  await page.waitForLoadState("networkidle");
  const btn = page.getByRole("button", { name: "Zvuk zpráv" }).filter({ visible: true }).first();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/zvuk-tlacitko-${LOOK}-${info.project.name}.png` });
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/zvuk-tlacitko-vyp-${LOOK}-${info.project.name}.png` });
  await page.keyboard.press("Shift"); // the page has been touched: only the switch keeps it silent
  await say(request, token, "Potichu.");
  await page.waitForTimeout(17_000);
  expect(await played(page)).toEqual([]);
  await btn.click();
  await expect.poll(() => played(page)).toEqual(["file"]);
  await say(request, token, "Nahlas.");
  await expect.poll(async () => (await played(page)).length, { timeout: 25_000 }).toBe(2);
});
