/**
 * The social desk beside Příspěvky (22. 12. 2026): Zprávy ze sítí, Skupiny, Komentáře, Poptávky — a list and the opened
 * thing (computer: side by side; phone: the list, a tap opens it, "back" returns) — and Růst. A card's tab shows by
 * itself once the project has something for it, with a number of what came since he last opened it; opening the card
 * clears it. Kokpit's own colours: the panel takes the look's own surface (dark in Klubovna).
 * E2E_SHOTS=<folder> also saves screenshots. Leaves the project as it found it.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const SHOTS = process.env.E2E_SHOTS;
const LOOK = process.env.E2E_LOOK ?? "klasicky";
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;
const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/site-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}-${name}.png` }); };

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
const clean = () => db(async (sql) => {
  await sql`delete from items where kind in ('thread', 'group', 'comment', 'lead') or key like 'sd-%' or (kind = 'msg' and body->>'souvisi' like 'sd-%')`;
  await sql`delete from metric_points where key like 'sd.%'`;
  await sql`delete from metrics where key like 'sd.%'`;
  await sql`update projects set tabs = null where slug = 'vyletnik'`;
});
test.afterAll(clean);

test("sociální sítě: karty se seznamem a detailem, číslo na záložce, zpráva relaci", async ({ page, request }) => {
  await clean();
  await login(page);
  const auth = { authorization: `Bearer ${await projectToken()}` };
  const r = await request.put("/api/v1/items", { headers: auth, data: [
    { key: "sd-t1", kind: "thread", title: "Trenér z klubu SK Lesná", body: { stav: "ceka", sit: "Facebook", zpravy: [
      { kdo: "oni", kdy: at(1), text: "Dobrý den, pořádáme v lednu halový turnaj." },
      { kdo: "oni", kdy: at(0.5), text: "Jde přidat turnaj i pro U9? V nabídce vidím jen U10 a starší." }] } },
    { key: "sd-t2", kind: "thread", title: "Trenér z klubu TJ Sokol", body: { stav: "odpovezeno", sit: "Facebook", zpravy: [
      { kdo: "oni", kdy: at(30), text: "Ahoj, hledáme soupeře pro U11 na sobotu, umíte poradit?" },
      { kdo: "my", kdy: at(29.8), text: "Dobrý den, jasně. V sekci Hledám soupeře zadejte kategorii a termín." },
      { kdo: "oni", kdy: at(29), text: "Super, díky!" }] } },
    { key: "sd-t3", kind: "thread", title: "Soukromá osoba", body: { stav: "uzavreno", zpravy: [{ kdo: "oni", kdy: at(80), text: "Kolik stojí zápis turnaje?" }, { kdo: "my", kdy: at(79), text: "Zápis je zdarma." }] } },
    { key: "sd-g1", kind: "group", title: "Fotbalové turnaje mládeže", body: { odkaz: "https://example.com/g/1", zeme: "cz", clenu: 18400, prispevky: [
      { kdy: at(-20), text: "Pořádáte turnaj? Zápis je zdarma a zabere dvě minuty.", stav: "plan" },
      { kdy: at(26), text: "Hledáte turnaj na leden? Je jich už 140, filtr podle kategorie a kraje.", stav: "vyslo", odkaz: "https://example.com/g/1/p/2", reakce: 23, komentare: 6 },
      { kdy: at(90), text: "Zimní halové turnaje U8–U13 na jednom místě.", stav: "vyslo", odkaz: "https://example.com/g/1/p/1", reakce: 18, komentare: 3 },
      { kdy: at(70), text: "Jarní přípravné zápasy hledejte u nás.", stav: "smazano", poznamka: "smazal správce" }] } },
    { key: "sd-g2", kind: "group", title: "Prípravné zápasy SK", body: { zeme: "sk", clenu: 6200, prispevky: [{ kdy: at(50), text: "Hľadáte súpera? Skúste to u nás.", stav: "vyslo", reakce: 12, komentare: 2 }] } },
    { key: "sd-c1", kind: "comment", title: "Krajský fotbalový svaz", body: { kdy: at(3), odkaz: "https://example.com/p/9", text: "Gratulujeme vítězům! Termíny jarních turnajů v kraji najdete přehledně u nás.", reakce: 7, odpovedi: 1, odpoved: "Díky, mrkneme na to." } },
    { key: "sd-c2", kind: "comment", title: "FK Kometa – mládež", body: { kdy: at(28), text: "Pěkný turnaj. Příští ročník si klidně zapište k nám.", reakce: 2 } },
    { key: "sd-l1", kind: "lead", title: "U11 · soupeř · so 10. 1. · Brno", body: { stav: "nove", u_nas: false, kdy: at(2), skupina: "Fotbalové turnaje mládeže", text: "Hledáme soupeře pro U11 na sobotu 10. 1., hala v Brně, hrací doba 2 × 20.", odkaz: "https://example.com/g/1/p/7" } },
    { key: "sd-l2", kind: "lead", title: "U9 · turnaj · leden · Olomoucko", body: { stav: "predano", u_nas: true, kdy: at(27), skupina: "Trenéři mládeže" } },
    { key: "sd-l3", kind: "lead", title: "U13 · soupeř · únor · Zlín", body: { stav: "vyrizeno", u_nas: false, kdy: at(100) } },
  ] });
  expect(r.status(), await r.text()).toBe(200);

  await page.goto("/p/vyletnik");
  await page.waitForLoadState("networkidle");
  const phone = isPhone(page);
  // computer: the bar of tabs; phone: the bottom bar and the rest under "Víc" (the sheet)
  const bar = page.locator(phone ? ".bottombar .bb-item" : ".tabs-list .tab");
  const sheet = page.locator("dialog.sheet");
  /** The tab's link and its number, wherever the tab is (opens "Víc" on a phone when it is there). */
  const tabOf = async (name: string) => {
    const inBar = bar.filter({ hasText: name });
    if (!phone || await inBar.count()) return { link: inBar, count: inBar.locator(phone ? ".bb-badge" : ".count") };
    if (!(await sheet.isVisible())) await bar.last().click();
    const link = sheet.locator("a", { hasText: name });
    return { link, count: link.locator(".count") };
  };
  const closeSheet = async () => { if (await sheet.isVisible()) await sheet.locator(".icon-btn").click(); };
  const open = async (name: string) => { await (await tabOf(name)).link.click(); await expect(sheet).toBeHidden(); };
  // the four cards came by themselves, each with what is new on this device; a conversation without an answer and a new lead are red
  for (const [name, n] of [["Zprávy ze sítí", "3"], ["Skupiny", "2"], ["Komentáře", "2"], ["Poptávky", "3"]] as const)
    await expect((await tabOf(name)).count).toHaveText(n);
  await expect((await tabOf("Zprávy ze sítí")).count).toHaveClass(/hot/);
  await expect((await tabOf("Skupiny")).count).not.toHaveClass(/hot/);
  await closeSheet();
  if (phone) await expect(bar.last().locator(".bb-badge")).toHaveClass(/hot/); // "Víc" carries what waits under it
  if (phone) await shot(page, "zalozky");

  // Zprávy ze sítí: the one that waits is first; the list and the conversation
  await open("Zprávy ze sítí");
  const sd = page.locator(".sd");
  await expect(sd.locator(".sd-row .sd-t1")).toHaveText(["Trenér z klubu SK Lesná", "Trenér z klubu TJ Sokol", "Soukromá osoba"]);
  await expect((await tabOf("Zprávy ze sítí")).count).toHaveCount(0); // opened = seen
  await closeSheet();
  if (isPhone(page)) {
    await expect(sd.locator(".sd-detail")).toBeHidden();
    await shot(page, "zpravy-seznam");
    await sd.locator(".sd-row").nth(1).click();
    await expect(sd.locator(".sd-list")).toBeHidden();
    await expect(sd.locator(".sd-bubble")).toHaveCount(3);
    await shot(page, "zpravy-detail");
    await sd.locator(".sd-back").click();
    await expect(sd.locator(".sd-list")).toBeVisible();
    await sd.locator(".sd-row").first().click();
  } else {
    // computer: side by side, the first one open; never a white panel in a dark look
    await expect(sd.locator(".sd-detail .sd-h1")).toHaveText("Trenér z klubu SK Lesná");
    const [lb, dbox] = [(await sd.locator(".sd-list").boundingBox())!, (await sd.locator(".sd-detail").boundingBox())!];
    expect(dbox.x).toBeGreaterThanOrEqual(lb.x + lb.width - 1);
    expect(dbox.y + dbox.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    if (LOOK === "klubovna") {
      const bg = await sd.evaluate((el) => getComputedStyle(el).backgroundColor);
      const light = await page.evaluate((c) => { const x = document.createElement("canvas").getContext("2d")!; x.fillStyle = c; x.fillRect(0, 0, 1, 1); const [r, g, b] = x.getImageData(0, 0, 1, 1).data; return (r + g + b) / 3; }, bg);
      expect(light).toBeLessThan(90);
    }
    await shot(page, "zpravy");
    await sd.locator(".sd-row").nth(1).click();
    await expect(sd.locator(".sd-bubble")).toHaveCount(3);
    await expect(sd.locator(".sd-msg.sd-ours")).toHaveCount(1);
    await sd.locator(".sd-row").first().click();
  }
  await expect(sd.locator(".sd-pill")).toHaveText("čeká na odpověď");
  // a line to the session about this conversation lands in Zprávy, tied to it
  await sd.locator(".sd-say textarea").fill("Odpověz, že U9 přidáme do konce týdne.");
  await sd.locator(".sd-send").click();
  await expect(sd.locator(".sd-sent")).toContainText("Odesláno relaci.");
  const [m] = await db((sql) => sql`select title, body->>'souvisi' as s from items where kind = 'msg' and body->>'souvisi' = 'sd-t1'`);
  expect(m?.title).toContain("U9 přidáme");

  // Skupiny: the group we wrote into last first; its posts with their state
  await open("Skupiny");
  await expect(sd.locator(".sd-row .sd-t1")).toHaveText(["Fotbalové turnaje mládeže", "Prípravné zápasy SK"]);
  await expect(sd.locator(".sd-row").first()).toContainText("18 400 členů");
  if (isPhone(page)) await sd.locator(".sd-row").first().click();
  await expect(sd.locator(".sd-post")).toHaveCount(4);
  await expect(sd.locator(".sd-post.sd-gone")).toContainText("smazal správce");
  await expect(sd.locator(".sd-head .sd-out")).toHaveAttribute("href", "https://example.com/g/1");
  await shot(page, "skupiny");

  // Komentáře: ours and the answer
  await open("Komentáře");
  await expect(sd.locator(".sd-row .sd-t1")).toHaveText(["Krajský fotbalový svaz", "FK Kometa – mládež"]);
  if (isPhone(page)) await sd.locator(".sd-row").first().click();
  await expect(sd.locator(".sd-bubble")).toHaveText([/Gratulujeme vítězům/, "Díky, mrkneme na to."]);
  await shot(page, "komentare");

  // Poptávky: new first; the filter
  await open("Poptávky");
  await expect(sd.locator(".sd-row .sd-t1")).toHaveText(["U11 · soupeř · so 10. 1. · Brno", "U9 · turnaj · leden · Olomoucko", "U13 · soupeř · únor · Zlín"]);
  await expect(sd.locator(".sd-row").first().locator(".sd-pill")).toHaveText("u nás není");
  await shot(page, "poptavky");
  await sd.locator(".sd-filter button", { hasText: "Předáno" }).click();
  await expect(sd.locator(".sd-row")).toHaveCount(1);

  // Růst: followers by day from the project's numbers and how the published posts did (the tab comes with a post)
  const d = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date(Date.now() - n * 86_400_000));
  const followers = [412, 415, 419, 426, 431, 440, 452, 467, 489, 503];
  const rm = await request.put("/api/v1/metrics", { headers: auth, data: { metrics: [{ key: "sd.sledujici", label: "Sledující", grp: "Facebook", value: 503 }],
    points: followers.map((value, i) => ({ key: "sd.sledujici", day: d(followers.length - 1 - i), value })) } });
  expect(rm.status(), await rm.text()).toBe(200);
  const rp = await request.put("/api/v1/items", { headers: auth, data: [
    { key: "sd-p1", kind: "post", title: "Zimní halové turnaje", due: d(3), body: { stav: "zverejneno", sit: "Facebook", text: "Zimní halové turnaje na jednom místě.", cisla: [{ label: "dosah", value: 4820 }, { label: "reakce", value: 61 }, { label: "komentáře", value: 9 }, { label: "sdílení", value: 12 }] } },
    { key: "sd-p2", kind: "post", title: "Přihlášky na jaro", due: d(1), body: { stav: "zverejneno", sit: "Facebook", text: "Přihlášky jsou otevřené.", cisla: [{ label: "dosah", value: 1930 }, { label: "reakce", value: 24 }] } },
  ] });
  expect(rp.status(), await rp.text()).toBe(200);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await open("Růst");
  const growth = page.locator(".sd-growth");
  await expect(growth.locator(".sd-big")).toContainText("503");
  await expect(growth.locator(".sd-delta")).toContainText("84"); // 503 against 419 seven days before
  await expect(growth.locator(".sd-chart")).toBeVisible();
  await expect(growth.locator(".sd-table tbody tr .sd-ptitle")).toHaveText(["Zimní halové turnaje", "Přihlášky na jaro"]);
  await shot(page, "rust");

  // a second network comes (Instagram): no new cards, a switch Vše · Facebook · Instagram in the cards that have a network
  await expect(page.locator(".sd-net")).toHaveCount(0);
  const ri = await request.put("/api/v1/items", { headers: auth, data: [
    { key: "sd-t-ig", kind: "thread", title: "Rodič hráče", body: { stav: "odpovezeno", sit: "Instagram", zpravy: [{ kdo: "oni", kdy: at(5), text: "Kde najdu turnaje pro U8?" }, { kdo: "my", kdy: at(4), text: "V nabídce zvolte kategorii U8." }] } },
    { key: "sd-p-ig", kind: "post", title: "První příspěvek na Instagramu", due: d(0), body: { stav: "zverejneno", sit: "Instagram", text: "Jsme i tady.", cisla: [{ label: "dosah", value: 310 }, { label: "reakce", value: 18 }] } },
  ] });
  expect(ri.status(), await ri.text()).toBe(200);
  const rmi = await request.put("/api/v1/metrics", { headers: auth, data: { metrics: [{ key: "sd.ig.sledujici", label: "Sledující", grp: "Instagram", value: 37 }],
    points: [3, 9, 21, 37].map((value, i) => ({ key: "sd.ig.sledujici", day: d(3 - i), value })) } });
  expect(rmi.status(), await rmi.text()).toBe(200);
  await page.reload();
  await page.waitForLoadState("networkidle");
  const net = page.locator(".sd-net button");
  await expect(net).toHaveText(["Vše", "Facebook", "Instagram"]);
  await expect(net.first()).toHaveAttribute("aria-pressed", "true"); // both by default
  await expect(growth.locator(".sd-panel .sd-big")).toHaveCount(2); // followers of each network
  await expect(growth.locator(".sd-table tbody tr")).toHaveCount(3);
  await shot(page, "rust-site");
  await net.filter({ hasText: "Instagram" }).click();
  await expect(growth.locator(".sd-panel .sd-big")).toHaveText(/37/);
  await expect(growth.locator(".sd-table tbody tr .sd-ptitle")).toHaveText(["První příspěvek na Instagramu"]);
  // the choice holds across the cards
  await open("Zprávy ze sítí");
  await expect(page.locator(".sd-net button", { hasText: "Instagram" })).toHaveAttribute("aria-pressed", "true");
  await expect(sd.locator(".sd-row .sd-t1")).toHaveText(["Rodič hráče"]);
  await shot(page, "zpravy-instagram");
  if (!phone) expect((await sd.boundingBox())!.y + (await sd.boundingBox())!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.locator(".sd-net button", { hasText: "Facebook" }).click();
  await expect(sd.locator(".sd-row")).toHaveCount(3);
  await open("Skupiny");
  await expect(page.locator(".sd-net")).toHaveCount(0); // groups are Facebook only: no switch
  await open("Příspěvky");
  await expect(page.locator(".sd-net button", { hasText: "Facebook" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".posts-list > li")).toHaveCount(2);
  await page.locator(".sd-net button", { hasText: "Vše" }).click();
  await expect(page.locator(".posts-list > li")).toHaveCount(3);

  // something new comes while he is elsewhere: the number is back on the tab
  await open("Teď");
  const r2 = await request.put("/api/v1/items", { headers: auth, data: [{ key: "sd-c3", kind: "comment", title: "Trenéři mládeže", body: { kdy: at(0), text: "Na U10 v lednu je volno v Blansku." } }] });
  expect(r2.status()).toBe(200);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect((await tabOf("Komentáře")).count).toHaveText("1");
  await expect((await tabOf("Poptávky")).count).toHaveCount(0);
});
