/**
 * The browser tab calls for the owner (`src/lib/tabcall.ts`): a message from an agent, or a permission prompt, that
 * comes while the tab is in the background makes its title blink with "● Nová zpráva" / "● Čeká na povolení" and puts
 * a red dot on its icon; coming back ends it, and so does reading it elsewhere. In the background the page asks only
 * `/novinky` (no database while nothing was written): the polls of a visible page rest.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const LOOK = process.env.E2E_LOOK ?? "klasicky";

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
const iconHrefs = (page: Page) => page.evaluate(() => [...document.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute("href") ?? ""));
const say = async (request: APIRequestContext, token: string, text: string) =>
  expect((await request.post("/api/v1/messages", { headers: { authorization: `Bearer ${token}` }, data: { text } })).status()).toBe(201);
/** Every title the tab shows from now on (the blinking is faster than a test can ask). */
async function recordTitles(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __titles: string[] };
    w.__titles = [document.title];
    const el = document.querySelector("title");
    if (el) new MutationObserver(() => { if (w.__titles[w.__titles.length - 1] !== document.title) w.__titles.push(document.title); }).observe(el, { childList: true, characterData: true, subtree: true });
  });
}
const titles = (page: Page) => page.evaluate(() => (window as unknown as { __titles: string[] }).__titles);

test.skip(LOOK === "tabulka", "Tabulka: the tab pretends to be a document and never calls");

test("záložka: zpráva, která přijde na pozadí, rozbliká titulek a dá na ikonu tečku; návrat to ukončí", async ({ page, request }) => {
  test.setTimeout(120_000);
  const token = await tokenFor("vyletnik");
  await say(request, token, "Na úvod."); // something unread whatever ran before: the calm title carries a count
  await login(page);
  await page.waitForLoadState("networkidle"); // hydrated: the page hears that it went to the background
  await expect(page).toHaveTitle(/^\(\d+\) Kokpit$/);
  const calm = await page.title();
  const n = Number(/^\((\d+)\)/.exec(calm)?.[1] ?? 0);
  const plainIcons = await iconHrefs(page);
  expect(plainIcons.length).toBeGreaterThan(0);

  // to the background: the counts are read once, then only the stamp is asked — no server action any more
  const posts: string[] = [];
  const first = page.waitForResponse((r) => r.url().includes("/novinky?cist=1") && r.status() === 200);
  await setVisibility(page, "hidden");
  await first;
  page.on("request", (r) => { if (r.method() === "POST") posts.push(r.url()); });
  await recordTitles(page);
  await page.waitForTimeout(7_000); // two rounds of the permission poll, were it running
  expect(posts, "a hidden page asks by no server action").toEqual([]);
  expect(await titles(page), "nothing new: nothing calls").toEqual([calm]);

  // an agent writes: within the next question of the hidden page the tab starts to call
  const stamp = page.waitForResponse((r) => r.url().endsWith("/novinky") && r.status() === 200, { timeout: 45_000 });
  await say(request, token, "Hotovo, mrkni na to.");
  expect(typeof (await (await stamp).json()).stamp).toBe("string");
  await expect.poll(async () => (await titles(page)).includes("● Nová zpráva"), { timeout: 45_000 }).toBe(true);
  await expect.poll(async () => (await titles(page)).includes(`(${n + 1}) Kokpit`), { timeout: 10_000 }).toBe(true);
  // … and goes on: both titles keep coming
  const seen = (await titles(page)).length;
  await expect.poll(async () => (await titles(page)).length, { timeout: 10_000 }).toBeGreaterThan(seen + 1);
  await expect.poll(async () => (await iconHrefs(page)).every((h) => h.startsWith("data:image/png")), { timeout: 5_000 }).toBe(true);
  expect(posts).toEqual([]);

  // he is back: the calm title with the new count, the page's own icon
  await setVisibility(page, "visible");
  await expect.poll(() => page.title(), { timeout: 5_000 }).toBe(`(${n + 1}) Kokpit`);
  await recordTitles(page);
  await page.waitForTimeout(2_500);
  expect(await titles(page)).toEqual([`(${n + 1}) Kokpit`]);
  expect(await iconHrefs(page)).toEqual(plainIcons);

  // a message that comes while he looks at the page only moves the count
  await say(request, token, "A ještě jedna.");
  await expect.poll(() => page.title(), { timeout: 25_000 }).toBe(`(${n + 2}) Kokpit`);
  await page.waitForTimeout(2_500);
  expect((await titles(page)).filter((x) => x.startsWith("●"))).toEqual([]);
});

test("záložka: dotaz na povolení na pozadí volá „Čeká na povolení“; stažený dotaz volání ukončí", async ({ page, request }) => {
  test.setTimeout(150_000);
  const token = await tokenFor("vyletnik");
  await say(request, token, "Na úvod.");
  await login(page);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveTitle(/^\(\d+\) Kokpit$/);
  const calm = await page.title();
  const first = page.waitForResponse((r) => r.url().includes("/novinky?cist=1") && r.status() === 200);
  await setVisibility(page, "hidden");
  await first;
  await recordTitles(page);
  const nonce = randomBytes(24).toString("base64url");
  const r = await request.post("/api/v1/permits", { headers: { authorization: `Bearer ${token}` }, data: { nonce, tool: "Bash", kind: "command", summary: "npm run build" } });
  expect(r.status()).toBe(201);
  const id = (await r.json()).id as string;
  // its hook keeps asking (a request nobody asks about for 45 s is not shown)
  const alive = setInterval(() => { void request.get(`/api/v1/permits/${id}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => {}); }, 5_000);
  try {
    await expect.poll(async () => (await titles(page)).includes("● Čeká na povolení"), { timeout: 45_000 }).toBe(true);
    // answered in the terminal: the hook withdraws it, and the tab falls silent without anybody coming back
    expect((await request.delete(`/api/v1/permits/${id}`, { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);
  } finally { clearInterval(alive); }
  await expect.poll(async () => { await recordTitles(page); await page.waitForTimeout(2_500); return titles(page); }, { timeout: 60_000 }).toEqual([calm]);
});

test("záložka: /novinky je za přihlášením a nic z něj neprodlužuje přihlášení", async ({ page, request }) => {
  for (const path of ["/novinky", "/novinky?cist=1"]) {
    const anon = await request.get(path, { maxRedirects: 0 });
    expect(anon.status(), path).toBe(303);
    expect(anon.headers().location).toContain("/prihlaseni");
  }
  await login(page);
  const s = await page.request.get("/novinky");
  expect(s.status()).toBe(200);
  expect(Object.keys(await s.json())).toEqual(["stamp", "gate"]);
  expect(s.headers()["cache-control"]).toContain("no-store");
  expect(s.headers()["set-cookie"] ?? "").toBe("");
  const c = await page.request.get("/novinky?cist=1");
  expect(c.status()).toBe(200);
  expect(Object.keys(await c.json()).sort()).toEqual(["asks", "newest", "newestAsk", "now", "permits", "unread", "unreadAt"]);
  expect(c.headers()["set-cookie"] ?? "").toBe("");
});
