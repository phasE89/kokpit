/**
 * Rozbor dne (src/components/app/Analysis.tsx): what the session sends by PUT /api/v1/rozbor is on top of Čísla — the
 * newest in full (headline, points, the recommendation, figures), older days folded under it and opening one by one.
 */
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const SHOTS = process.env.E2E_SHOTS;
const LOOK = process.env.E2E_LOOK ?? "klasicky";

test("rozbor dne: nahoře v Číslech, starší sbalené", async ({ page, request }, info) => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  try {
    await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")} where slug = 'vyletnik'`;
    await sql`delete from rate_buckets`;
    await sql`delete from number_analyses`;
  } finally { await sql.end(); }
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });
  const put = async (data: unknown) => expect((await request.put("/api/v1/rozbor", { headers: { authorization: `Bearer ${token}` }, data })).status()).toBe(200);
  await put({ den: day(2), nadpis: "Víkend byl tichý", body: ["Návštěvnost o třetinu nižší."] });
  await put({ den: day(1), nadpis: "Nová trasa táhne", body: ["Trasa Brdy: 40 zobrazení za den."], doporuceni: "Přidat k ní fotky." });
  await put({
    den: day(0), nadpis: "Skupina přivedla 35 registrací",
    body: ["Příspěvky stránky vidí z 80–90 % jen sledující.", "Osobní příspěvek do skupiny: 22 reakcí a 35 registrací do 4 hodin.", "Reklama zatím nic nepřinesla."],
    doporuceni: "Po Novém roce totéž do jedné české skupiny trenérů.",
    cisla: [{ label: "Sledující", value: "28", note: "+4 za den" }, { label: "Registrace", value: "35" }, { label: "Dosah", value: "1 240", note: "−12 % proti týdnu" }],
  });

  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
  await page.goto("/p/vyletnik/cisla");
  const panel = page.locator(".kp.an");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".an-head")).toHaveText("Skupina přivedla 35 registrací");
  await expect(panel.locator(".kp-body > .an-points > li")).toHaveCount(3);
  await expect(panel.locator(".kp-body > .an-rec")).toContainText("Po Novém roce");
  await expect(panel.locator(".kp-body > .an-figs .an-fig")).toHaveCount(3);
  // nothing older is open; it opens one day at a time
  const older = panel.locator(".an-older");
  await expect(older.locator("summary").first()).toHaveText("Starší rozbory (2)");
  await expect(panel.getByText("Přidat k ní fotky.")).toBeHidden();
  await older.locator("summary").first().click();
  await panel.locator(".an-day summary", { hasText: "Nová trasa táhne" }).click();
  await expect(panel.getByText("Přidat k ní fotky.")).toBeVisible();
  // the same day again replaces it
  await put({ den: day(0), nadpis: "Opraveno: 36 registrací", body: [] });
  await page.reload();
  await expect(panel.locator(".an-head")).toHaveText("Opraveno: 36 registrací");
  await expect(older.locator("summary").first()).toHaveText("Starší rozbory (2)");
  // the screenshot shows the full one
  await put({
    den: day(0), nadpis: "Skupina přivedla 35 registrací",
    body: ["Příspěvky stránky vidí z 80–90 % jen sledující.", "Osobní příspěvek do skupiny: 22 reakcí a 35 registrací do 4 hodin.", "Reklama zatím nic nepřinesla."],
    doporuceni: "Po Novém roce totéž do jedné české skupiny trenérů.",
    cisla: [{ label: "Sledující", value: "28", note: "+4 za den" }, { label: "Registrace", value: "35" }, { label: "Dosah", value: "1 240", note: "−12 % proti týdnu" }],
  });
  await page.reload();
  await expect(panel.locator(".kp-body > .an-figs .an-fig")).toHaveCount(3);
  const box = await page.locator("main").boundingBox();
  const vw = page.viewportSize()!.width;
  expect((await panel.boundingBox())!.x + (await panel.boundingBox())!.width).toBeLessThanOrEqual(vw + 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/rozbor-${LOOK}-${info.project.name}.png`, clip: box ? { x: 0, y: 0, width: vw, height: Math.min(900, page.viewportSize()!.height) } : undefined });
  await sql_cleanup();
});

async function sql_cleanup() {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try { await sql`delete from number_analyses`; } finally { await sql.end(); }
}
