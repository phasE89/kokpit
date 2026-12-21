/**
 * Karta Příspěvky: posts for a social network from the session appear (the tab only once there is a post) by day —
 * waiting for approval, scheduled, published; "Schválit…" opens the session's decision, a card opens the whole post,
 * a published one links out; a planned one whose day passed says so; a post never lands in Teď. As a feed (20. 12. 2026):
 * the pictures in their shape and as a grid with "+N", a tap enlarges them, a long text "Zobrazit víc" loads whole, a
 * post of his own profile has "Tvůj profil" in its head; then "přesně jak na FB": the page's name (`autor`), blue links,
 * like · comment · share with the numbers, a video as its still that opens the video.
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
const poster = (a: string, b: string, word: string, w = 600, h = 600) => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 600 600" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>`
  + `<rect width="600" height="600" fill="url(#g)"/><circle cx="430" cy="170" r="120" fill="#fff" fill-opacity="0.18"/>`
  + `<text x="40" y="520" font-family="sans-serif" font-size="96" font-weight="700" fill="#fff">${word}</text></svg>`)).png().toBuffer();

test.afterAll(async () => {
  await db(async (sql) => { await sql`delete from items where kind = 'post' or key like 'fb-ok-%' or (kind = 'msg' and body->>'souvisi' like 'fb-%')`; await sql`update projects set tabs = null where slug = 'vyletnik'`; });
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
  const up2 = async (a: string, b: string, w: string, x: number, y: number) => (await (await request.post("/api/v1/assets", { headers: auth, data: await poster(a, b, w, x, y) })).json()).asset as string;
  const [p1, p2, p3] = [await up("#1f6f4a", "#0b3d2a", "Turnaj"), await up("#b5541c", "#5a2207", "Výsledky"), await up("#2c4f8f", "#121f3d", "Přihlášky")];
  const phone = await up2("#6b2c8f", "#1d0b3d", "Mobil", 739, 1600);
  const wide = await up2("#0f5f7a", "#06283d", "Hala", 1600, 1000);
  const long = `Sezóna začíná. ${"Kdo chce hrát, napíše nám a my mu najdeme tým i halu blízko domova. ".repeat(12)}Konec textu.`;
  const text = "V sobotu hrajeme turnaj v hale na Lesné.\nPřijďte fandit, začínáme v 9:00 a vstup je zdarma.\n\nKdo nemůže, uvidí výsledky tady večer.";
  const r = await request.put("/api/v1/items", { headers: auth, data: [
    { key: "fb-ok-prihlasky", kind: "decision", title: "Zveřejnit příspěvek „Přihlášky na jaro“?", body: { druh: "odpověď", text: "Přihlášky na jarní sezónu jsou otevřené.",
      options: [{ id: "zverejnit", label: "Zveřejnit", tone: "primary" }, { id: "neposilat", label: "Neposílat" }] } },
    { key: "fb-prihlasky", kind: "post", title: "Přihlášky na jaro", due: day(2), body: { stav: "ceka", sit: "Facebook", cas: "18:00", schvaleni: "fb-ok-prihlasky",
      text: "Přihlášky na jarní sezónu jsou otevřené. Hlaste se do konce ledna.", obrazky: [{ popis: "plakát", asset: p3 }] } },
    { key: "fb-turnaj", kind: "post", title: "Sobotní turnaj", due: day(1), body: { stav: "naplanovano", sit: "Facebook", cas: "12:00", text, obrazky: [{ popis: "plakát", asset: p1 }, { popis: "hala", asset: p2 }] } },
    { key: "fb-vysledky", kind: "post", title: "Výsledky turnaje", due: day(3), body: { stav: "naplanovano", sit: "Facebook", cas: "19:30", text: "Jak to dopadlo? Výsledky a fotky z haly.",
      obrazky: [{ popis: "výsledky", asset: p2 }, { popis: "a", asset: p1 }, { popis: "b", asset: p3 }, { popis: "c", asset: wide }, { popis: "d", asset: p2 }, { popis: "e", asset: p1 }] } },
    { key: "fb-sezona", kind: "post", title: "Sdílení do skupiny Hokej Brno — tvůj profil", due: day(4), body: { stav: "naplanovano", sit: "Facebook", cas: "08:00", text: long,
      obrazky: [{ popis: "snímek telefonu", asset: phone }], poznamka: `Skupina dovoluje jen jeden příspěvek týdně.${" Dlouhá poznámka relace bez konce řádku.".repeat(8)}` } },
    { key: "fb-hala", kind: "post", title: "Nová hala", due: day(5), body: { stav: "navrh", sit: "Facebook", autor: "Výletník Brno", text: "Hrajeme v nové hale, víc na example.com/hala #turnaj",
      obrazky: [{ popis: "hala", asset: wide }], video: "https://video.example/hala" } },
    { key: "fb-pozde", kind: "post", title: "Pozvánka na trénink", due: day(-2), body: { stav: "naplanovano", sit: "Facebook", cas: "10:00", text: "Trénink je ve čtvrtek." } },
    { key: "fb-uvod", kind: "post", title: "Ahoj, jsme tady!", due: day(-4), body: { stav: "zverejneno", sit: "Facebook", cas: "09:00", text: "Spouštíme stránku.",
      odkaz: "https://www.facebook.com/example/posts/1", cisla: [{ label: "dosah", value: 1240 }, { label: "reakcí", value: 37 }, { label: "komentářů", value: 4 }, { label: "prokliků", value: 12 }], zmereno: `${day(-1)}T08:00` } },
  ] });
  expect(r.status(), JSON.stringify(await r.json())).toBe(200);

  await page.goto("/p/vyletnik/prispevky");
  await expect(page).toHaveURL(/\/p\/vyletnik\/prispevky$/);
  if (!isPhone(page)) await expect(page.locator("nav.tabs [role=tab]", { hasText: "Příspěvky" }).locator(".count")).toHaveText("1");
  const groups = page.locator("section.posts-group");
  // by day: what passed, tomorrow, then each day (the one waiting for approval on its own day); the published last
  await expect(groups.locator("h2")).toHaveCount(7);
  await expect(groups.locator("h2").nth(0)).toHaveText("Čas už prošel1");
  await expect(groups.locator("h2").nth(1)).toHaveText("Zítra1");
  await expect(groups.locator("h2").nth(6)).toHaveText("Zveřejněné1");
  await expect(page.locator(".fb-item .post-title")).toHaveText(["Pozvánka na trénink", "Sobotní turnaj", "Přihlášky na jaro", "Výsledky turnaje", "Sdílení do skupiny Hokej Brno — tvůj profil", "Nová hala", "Ahoj, jsme tady!"]);
  await expect(page.locator(".fb-item.late")).toHaveCount(1);
  await expect(page.locator(".fb-item.late")).toContainText("čas už prošel");
  // pictures: two side by side; six as 2 + 3 with "+1"; one in its own shape (a phone's tall one held at 4 : 5)
  const post = (k: string) => page.locator(`.fb-item[data-post="${k}"]`);
  const posts = { nth: (i: number) => post(["fb-pozde", "fb-turnaj", "fb-vysledky", "fb-sezona", "fb-hala"][i]) };
  await expect(posts.nth(1).locator(".fb-pic")).toHaveCount(2);
  await expect(posts.nth(2).locator(".fb-pic")).toHaveCount(5);
  await expect(posts.nth(2).locator(".fb-plus")).toHaveText("+1");
  const shape = async (i: number) => posts.nth(i).locator(".fb-pics").evaluate((e) => Math.round((e.clientWidth / e.clientHeight) * 100) / 100);
  await expect.poll(() => shape(3)).toBeCloseTo(0.8, 1);
  await expect.poll(() => shape(4)).toBeCloseTo(1.6, 1);
  // his own profile, and the page's name with its logo elsewhere
  await expect(posts.nth(3).locator(".fb-name")).toHaveText("Tvůj profil");
  await expect(posts.nth(1).locator(".fb-name")).toHaveText("Výletník");
  await expect(posts.nth(3).locator(".fb-note")).toContainText("Skupina dovoluje jen jeden příspěvek týdně.");
  // the feed stays a column as wide as a Facebook post, in the middle; a long note never widens it
  const feed = await page.locator(".feed").boundingBox();
  expect(feed?.width).toBeLessThanOrEqual(590);
  for (const b of await page.locator(".fb-item, .post.fb, .fb-text").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect)))
    expect(Math.round(b.left) >= Math.round(feed!.x) && Math.round(b.right) <= Math.round(feed!.x + feed!.width), JSON.stringify(b)).toBe(true);
  // the page's name from the session, a blue link and hashtag, a video that opens
  await expect(posts.nth(4).locator(".fb-name")).toHaveText("Výletník Brno");
  await expect(posts.nth(4).locator(".fb-text a")).toHaveAttribute("href", "https://example.com/hala");
  await expect(posts.nth(4).locator(".fb-tag")).toHaveText("#turnaj");
  await expect(posts.nth(4).getByRole("link", { name: "Přehrát video" })).toHaveAttribute("href", "https://video.example/hala");
  // numbers as Facebook shows them: reactions and comments under the post, the rest aside
  await expect(post("fb-uvod").locator(".fb-act")).toHaveText(["37", "4", ""]);
  await expect(post("fb-uvod").locator(".fb-stats")).toContainText("prokliků");
  await expect(post("fb-uvod").locator(".fb-stats")).toContainText(/1\s240/);
  const out = post("fb-uvod").getByRole("link", { name: /Otevřít příspěvek/ });
  await expect(out).toHaveAttribute("href", "https://www.facebook.com/example/posts/1");
  await expect(out).toHaveAttribute("target", "_blank");
  await page.waitForLoadState("networkidle"); // hydrated: taps react
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/prispevky-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}.png` });

  // "Schválit…" opens the session's decision with its options
  await post("fb-prihlasky").getByRole("button", { name: "Schválit…" }).click();
  const dlg = page.locator("dialog.detail-panel[open]");
  await expect(dlg.getByRole("heading", { name: /Přihlášky\sna\sjaro/ })).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Zveřejnit" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);

  // every picture is there (they load lazily, as the feed scrolls)
  for (const img of await page.locator(".feed .fb-pic img").all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  if (SHOTS) await page.locator(".feed").screenshot({ path: `${SHOTS}/prispevky-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}-feed.png`,
    style: ".topbar, .tabs, .phead-wrap { position: static !important; } .bottombar { visibility: hidden !important; }" });
  // the owner's window on the computer (about 1600 × 790)
  if (!isPhone(page)) {
    await page.setViewportSize({ width: 1600, height: 790 });
    await page.locator(".fb-item").nth(2).evaluate((e) => window.scrollBy(0, e.getBoundingClientRect().top - 60));
    const wide = await page.locator(".feed").boundingBox();
    const main = await page.locator("#obsah").boundingBox();
    expect(wide?.width).toBeLessThanOrEqual(590);
    expect(Math.abs(wide!.x + wide!.width / 2 - (main!.x + main!.width / 2))).toBeLessThan(60);
    for (const w of await page.locator(".post.fb").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))) expect(w).toBeLessThanOrEqual(590);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/prispevky-${LOOK}-okno.png` });
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  // a long text: "Zobrazit víc" loads the whole of it
  await expect(posts.nth(3).locator(".fb-text")).not.toContainText("Konec textu.");
  await posts.nth(3).getByRole("button", { name: "Zobrazit víc" }).click();
  await expect(posts.nth(3).locator(".fb-text")).toContainText("Konec textu.");
  await expect(posts.nth(3).getByRole("button", { name: "Zobrazit víc" })).toHaveCount(0);

  // a tap on a picture enlarges it; arrows go through all six
  await posts.nth(2).locator(".fb-pic").nth(4).click();
  const lb = page.locator("dialog.lightbox[open]");
  await expect(lb.locator("img")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(lb).toHaveAttribute("aria-label", "e");
  await page.keyboard.press("Escape");
  await expect(lb).toHaveCount(0);

  // "•••" opens the whole post
  await posts.nth(1).locator(".fb-dots").click();
  await expect(dlg.getByRole("heading", { name: "Sobotní turnaj" })).toBeVisible();
  await expect(dlg.locator(".dp-post-text")).toContainText("Kdo nemůže, uvidí výsledky tady večer.");
  await expect(dlg.locator("figure img")).toHaveCount(2);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/prispevky-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}-detail.png` });
  await page.keyboard.press("Escape");

  // a comment under a post goes to the session as a message tied to the post, and the talk goes on in Zprávy
  const box = posts.nth(1).getByRole("textbox", { name: /Komentář k příspěvku „Sobotní turnaj“/ });
  await box.fill("Dej tam radši fotku z loňska.");
  await posts.nth(1).getByRole("button", { name: "Odeslat komentář" }).click();
  await expect(posts.nth(1).getByRole("status")).toContainText("Odesláno relaci.");
  await expect(box).toHaveValue("");
  await expect.poll(() => db(async (sql) => (await sql`select body->>'souvisi' as k from items where kind = 'msg' and body->>'text' = 'Dej tam radši fotku z loňska.'`).map((r) => r.k))).toEqual(["fb-turnaj"]);

  // the filter: only the planned (with what waits for approval), only the published; kept after a reload
  const filter = page.getByRole("group", { name: "Které příspěvky" });
  await expect(filter.getByRole("button")).toHaveText(["Vše 7", "Naplánované 6", "Dnes 1", "Zítra 1", "Později 4", "Zveřejněné 1"]);
  await filter.getByRole("button", { name: /Zveřejněné/ }).click();
  await expect(groups.locator("h2")).toHaveText(["Zveřejněné1"]);
  await filter.getByRole("button", { name: /Dnes/ }).click();
  await expect(groups.locator("h2")).toHaveText(["Čas už prošel1"]);
  await filter.getByRole("button", { name: /Zítra/ }).click();
  await expect(page.locator(".fb-item .post-title")).toHaveText(["Sobotní turnaj"]);
  await filter.getByRole("button", { name: /Později/ }).click();
  await expect(groups).toHaveCount(4);
  await filter.getByRole("button", { name: /Naplánované/ }).click();
  await expect(groups).toHaveCount(6);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/prispevky-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}-filtr.png` });
  await page.reload();
  await expect(filter.getByRole("button", { name: /Naplánované/ })).toHaveAttribute("aria-pressed", "true");
  await expect(groups).toHaveCount(6);
  await filter.getByRole("button", { name: /Vše/ }).click();
  await expect(groups).toHaveCount(7);

  // a post never lands in Teď (the decision does; how Teď shows it depends on the look)
  await page.goto("/p/vyletnik");
  await expect(page.locator("#obsah")).toBeVisible();
  await expect(page.locator("#obsah")).not.toContainText("Sobotní turnaj");
  await expect(page.locator("#obsah")).not.toContainText("Pozvánka na trénink");
});
