/**
 * Karta Příspěvky: posts for a social network from the session appear (the tab only once there is a post) in groups —
 * waiting for approval, scheduled, published; "Schválit…" opens the session's decision, a card opens the whole post,
 * a published one links out; a planned one whose day passed says so; a post never lands in Teď.
 * E2E_SHOTS=<folder> also saves screenshots. Leaves the project as it found it (no posts, default tabs).
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import sharp from "sharp";

const PW = process.env.E2E_PASSWORD as string;
const SHOTS = process.env.E2E_SHOTS;
const LOOK = process.env.E2E_LOOK ?? "klasicky";
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
const prague = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(d);
const day = (n: number) => prague(new Date(Date.now() + n * 86_400_000));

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
/** A poster-like picture: two colours and a word, so the screenshot shows what a thumbnail looks like. */
const poster = (a: string, b: string, word: string) => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>`
  + `<rect width="600" height="600" fill="url(#g)"/><circle cx="430" cy="170" r="120" fill="#fff" fill-opacity="0.18"/>`
  + `<text x="40" y="520" font-family="sans-serif" font-size="96" font-weight="700" fill="#fff">${word}</text></svg>`)).png().toBuffer();

test.afterAll(async () => {
  await db(async (sql) => { await sql`delete from items where kind = 'post' or key like 'fb-ok-%'`; await sql`update projects set tabs = null where slug = 'vyletnik'`; });
});

test("příspěvky: skupiny, schválení přes rozhodnutí, detail, odkaz ven, prošlý čas; do Teď nejdou", async ({ page, request }) => {
  test.setTimeout(90_000);
  await login(page);
  await page.goto("/p/vyletnik");
  await expect(page.locator("#obsah")).toBeVisible();
  await expect(page.locator("nav.tabs [role=tab]", { hasText: "Příspěvky" })).toHaveCount(0);

  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const up = async (a: string, b: string, w: string) => (await (await request.post("/api/v1/assets", { headers: auth, data: await poster(a, b, w) })).json()).asset as string;
  const [p1, p2, p3] = [await up("#1f6f4a", "#0b3d2a", "Turnaj"), await up("#b5541c", "#5a2207", "Výsledky"), await up("#2c4f8f", "#121f3d", "Přihlášky")];
  const text = "V sobotu hrajeme turnaj v hale na Lesné.\nPřijďte fandit, začínáme v 9:00 a vstup je zdarma.\n\nKdo nemůže, uvidí výsledky tady večer.";
  const r = await request.put("/api/v1/items", { headers: auth, data: [
    { key: "fb-ok-prihlasky", kind: "decision", title: "Zveřejnit příspěvek „Přihlášky na jaro“?", body: { druh: "odpověď", text: "Přihlášky na jarní sezónu jsou otevřené.",
      options: [{ id: "zverejnit", label: "Zveřejnit", tone: "primary" }, { id: "neposilat", label: "Neposílat" }] } },
    { key: "fb-prihlasky", kind: "post", title: "Přihlášky na jaro", due: day(2), body: { stav: "ceka", sit: "Facebook", cas: "18:00", schvaleni: "fb-ok-prihlasky",
      text: "Přihlášky na jarní sezónu jsou otevřené. Hlaste se do konce ledna.", obrazky: [{ popis: "plakát", asset: p3 }] } },
    { key: "fb-turnaj", kind: "post", title: "Sobotní turnaj", due: day(1), body: { stav: "naplanovano", sit: "Facebook", cas: "12:00", text, obrazky: [{ popis: "plakát", asset: p1 }, { popis: "hala", asset: p2 }] } },
    { key: "fb-vysledky", kind: "post", title: "Výsledky turnaje", due: day(3), body: { stav: "naplanovano", sit: "Facebook", cas: "19:30", text: "Jak to dopadlo? Výsledky a fotky z haly.", obrazky: [{ popis: "výsledky", asset: p2 }] } },
    { key: "fb-pozde", kind: "post", title: "Pozvánka na trénink", due: day(-2), body: { stav: "naplanovano", sit: "Facebook", cas: "10:00", text: "Trénink je ve čtvrtek." } },
    { key: "fb-uvod", kind: "post", title: "Ahoj, jsme tady!", due: day(-4), body: { stav: "zverejneno", sit: "Facebook", cas: "09:00", text: "Spouštíme stránku.",
      odkaz: "https://www.facebook.com/example/posts/1", cisla: [{ label: "dosah", value: 1240 }, { label: "reakcí", value: 37 }, { label: "prokliků", value: 12 }], zmereno: `${day(-1)}T08:00` } },
  ] });
  expect(r.status(), JSON.stringify(await r.json())).toBe(200);

  await page.goto("/p/vyletnik/prispevky");
  await expect(page).toHaveURL(/\/p\/vyletnik\/prispevky$/);
  if (!isPhone(page)) await expect(page.locator("nav.tabs [role=tab]", { hasText: "Příspěvky" }).locator(".count")).toHaveText("1");
  const groups = page.locator("section.posts-group");
  await expect(groups.locator("h2")).toHaveText(["Čeká na tvé schválení1", "Naplánované3", "Zveřejněné1"]);
  // scheduled: the late one first (its day passed), then soonest first
  await expect(groups.nth(1).locator(".post-title")).toHaveText(["Pozvánka na trénink", "Sobotní turnaj", "Výsledky turnaje"]);
  await expect(groups.nth(1).locator(".post.late")).toHaveCount(1);
  await expect(groups.nth(1).locator(".post.late")).toContainText("čas už prošel");
  await expect(groups.nth(1).locator(".post").nth(1).locator(".post-more")).toHaveText("+1");
  await expect(groups.nth(2)).toContainText(/1\s240/);
  const out = groups.nth(2).getByRole("link", { name: /Otevřít příspěvek/ });
  await expect(out).toHaveAttribute("href", "https://www.facebook.com/example/posts/1");
  await expect(out).toHaveAttribute("target", "_blank");
  await page.waitForLoadState("networkidle"); // hydrated: taps react
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/prispevky-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}.png` });

  // "Schválit…" opens the session's decision with its options
  await groups.nth(0).getByRole("button", { name: "Schválit…" }).click();
  const dlg = page.locator("dialog.detail-panel[open]");
  await expect(dlg.getByRole("heading", { name: /Přihlášky\sna\sjaro/ })).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Zveřejnit" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);

  // a card opens the whole post
  await groups.nth(1).locator(".post-main").nth(1).click();
  await expect(dlg.getByRole("heading", { name: "Sobotní turnaj" })).toBeVisible();
  await expect(dlg.locator(".dp-post-text")).toContainText("Kdo nemůže, uvidí výsledky tady večer.");
  await expect(dlg.locator("figure img")).toHaveCount(2);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/prispevky-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}-detail.png` });
  await page.keyboard.press("Escape");

  // a post never lands in Teď (the decision does; how Teď shows it depends on the look)
  await page.goto("/p/vyletnik");
  await expect(page.locator("#obsah")).toBeVisible();
  await expect(page.locator("#obsah")).not.toContainText("Sobotní turnaj");
  await expect(page.locator("#obsah")).not.toContainText("Pozvánka na trénink");
});
