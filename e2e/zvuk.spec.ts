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
const reset = () => db(async (sql) => { await sql`update settings set sound = null, sound_type = null, sound_hash = null, ask_tone = 'zvonek', ask_sound = null, ask_sound_type = null, ask_sound_hash = null`; });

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
  await page.locator("#zvuk-zprava").setInputFiles({ name: "x.wav", mimeType: "audio/wav", buffer: Buffer.from("<svg>") });
  await expect(box.getByRole("alert")).toContainText("WAV, MP3 nebo OGG");
  await page.locator("#zvuk-zprava").setInputFiles({ name: "hotovo.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(box.getByRole("button", { name: "Vrátit výchozí" })).toBeVisible();
  await expect(box.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => played(page)).toEqual(["chime", "chime", "file"]);
  await box.getByRole("button", { name: "Vyzkoušet" }).first().click();
  await expect.poll(async () => (await played(page)).length).toBe(4);
  await box.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/zvuk-${LOOK}-${info.project.name}.png` });

  // a message while he looks at the page (the 15 s poll)
  await say(request, token, "Hotovo.");
  await expect.poll(async () => (await played(page)).length, { timeout: 25_000 }).toBe(5);
  // and with the tab in the background; a push tells the window to ask at once
  await setVisibility(page, "hidden");
  await page.waitForTimeout(4_500); // past the gap after the sound before (SOUND_GAP_MS)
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

test("zvuk: když se čeká na něj — jiný zvuk u otázky, rozhodnutí a žádosti o povolení; výběr v Nastavení", async ({ page, request }, info) => {
  test.setTimeout(150_000);
  const token = await tokenFor("vyletnik");
  // a plain message sounds by his file, so that the built-in tones are told apart from it
  await db(async (sql) => { await sql`update settings set sound = ${wav()}, sound_type = 'audio/wav', sound_hash = '0123456789abcdef'`; });
  await listen(page);
  await login(page);
  await page.goto("/nastaveni");
  await page.waitForLoadState("networkidle");
  const ask = page.getByRole("group", { name: "Když se čeká na tebe" });
  const tone = (name: string) => ask.getByRole("button", { name });
  await expect(tone("Zvonek")).toHaveAttribute("aria-pressed", "true");
  const total = async () => (await played(page)).length;
  for (const [name, notes] of [["Zaťukání", 8], ["Naléhavé pípnutí", 6], ["Zvonek", 6]] as const) {
    const before = await total();
    await tone(name).click();
    await expect.poll(total, name).toBe(before + notes);
    await expect(tone(name)).toHaveAttribute("aria-pressed", "true");
  }
  await tone("Zaťukání").click();
  await expect.poll(() => db(async (sql) => (await sql`select ask_tone from settings`)[0].ask_tone)).toBe("tukani");
  await ask.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/zvuk-ceka-${LOOK}-${info.project.name}.png` });

  const auth = { authorization: `Bearer ${token}` };
  const heard = async (what: () => Promise<void>, expected: string[], ms: number) => {
    await page.waitForTimeout(4_500); // the gap after the sound before (SOUND_GAP_MS)
    const before = await total();
    await what();
    await expect.poll(async () => (await played(page)).slice(before), { timeout: ms }).toEqual(expected);
  };
  const knock = Array(8).fill("chime");
  await heard(async () => { expect((await request.post("/api/v1/messages", { headers: auth, data: { text: "Pustit to?", odpovedi: ["Ano", "Ne"] } })).status()).toBe(201); }, knock, 25_000);
  await heard(() => say(request, token, "Jen zpráva."), ["file"], 25_000);
  await heard(async () => { expect((await request.put("/api/v1/items", { headers: auth, data: [{ key: "zvuk-d", kind: "decision", title: "Co s tím?", body: { options: [{ id: "a", label: "A" }] } }] })).status()).toBe(200); }, knock, 25_000);
  await heard(async () => { expect((await request.post("/api/v1/permits", { headers: auth, data: { nonce: randomBytes(24).toString("base64url"), tool: "Bash", kind: "command", summary: "npm test" } })).status()).toBe(201); }, knock, 8_000);
  // two messages at the same moment: one sound, not two cutting into each other (owner 21. 12. 2026)
  await heard(async () => { await Promise.all([say(request, token, "První."), say(request, token, "Druhá.")]); }, ["file"], 25_000);
  await page.waitForTimeout(5_000);
  expect((await played(page)).slice(-2), "no second sound after the first").not.toEqual(["file", "file"]);
  await db(async (sql) => { await sql`delete from items where key = 'zvuk-d'`; await sql`delete from permit_requests`; });
});
