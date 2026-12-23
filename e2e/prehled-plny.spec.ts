/**
 * Přehled fills the screen with what matters (owner's approved idea, 8. 12. 2026): Pozor, Od Clauda, Nápady k posouzení,
 * Právě se dělá and Co se stalo appear from the seeded data, in both looks; a panel with nothing in it is not drawn; a
 * project's hidden tab keeps its things out; a row goes to the project; nothing is wider than the screen.
 */
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
async function db<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try { return await fn(sql); } finally { await sql.end(); }
}
async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
}
/** The panel in either look (Klubovna `section.kp-ov-<id>`, Klasický `section[data-ov=<id>]`), unfolded on a phone. */
async function panel(page: Page, id: string) {
  const box = page.locator(`section.kp-ov-${id}, section[data-ov="${id}"]`);
  await expect(box).toBeVisible();
  const fold = box.locator("button.kp-toggle[aria-expanded=false]");
  if (await fold.count()) await fold.click();
  return box;
}
const noOverflow = async (page: Page, what: string) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(0);

test("přehled: panely z dat projektů, prázdný se nekreslí, skrytá karta platí, řádek vede do projektu", async ({ page }) => {
  test.setTimeout(90_000);
  // fresh things of our own (other scenarios may have added newer ones before this one runs)
  const ids = await db(async (sql) => {
    const [uk] = await sql`select id from projects where slug = 'ukazka'`;
    const [vy] = await sql`select id from projects where slug = 'vyletnik'`;
    const [m] = await sql`insert into items (project_id, kind, title, body, status, created_by) values
      (${uk.id}, 'msg', 'Zpráva pro přehled', ${sql.json({ text: "Zpráva pro přehled: **nový** web je venku.\n\n- rychlejší\n- lehčí" })}, 'done', 'claude') returning id::text`;
    await sql`update projects set messages_seen_at = now() where id = ${uk.id}`; // read: no bubble for later scenarios
    const [mine] = await sql`insert into items (project_id, kind, title, body, status, created_by) values
      (${vy.id}, 'msg', 'Moje zpráva pro přehled', ${sql.json({ text: "Moje zpráva pro přehled" })}, 'done', 'martin') returning id::text`;
    const [l] = await sql`insert into items (project_id, kind, title, result, status) values (${vy.id}, 'log', 'Záznam pro přehled', 'Vše v pořádku.', 'done') returning id::text`;
    const [i] = await sql`insert into items (project_id, kind, key, grp, title, body, status) values (${vy.id}, 'idea', 'e2e-prehled', 'Hotovo k posouzení',
      'Nápad pro přehled', ${sql.json({ skore: 8, prinos: "Ověří panel nápadů.", volby: { udelat: "Nasadit", nedelat: "Zahodit" } })}, 'open') returning id::text`;
    // all of it is "seen": the block "Od tvé poslední návštěvy" (navsteva.spec.ts) would otherwise stand first
    await sql`update settings set visit_mark = now() where id = 1`;
    return { m: m.id as string, mine: mine.id as string, l: l.id as string, i: i.id as string };
  });
  try {
    await login(page);
    await page.goto("/?vyber=1");
    // what waits on Martin stays first (Klubovna: the first panel; Klasický: the new sections come after the rest)
    if (await page.locator(".desk").count()) await expect(page.locator(".desk-cell:not(.desk-lead)").first()).toContainText("Všechny projekty");
    const pozor = await panel(page, "pozor");
    await expect(pozor).toContainText("Zálohy databáze");
    await expect(pozor.locator(".tag.red")).toHaveText("hoří");
    await expect(pozor).toContainText("Android");
    const od = await panel(page, "od-clauda");
    await expect(od.locator(".ov-row").first()).toContainText("Zpráva pro přehled: nový web je venku. rychlejší · lehčí");
    await expect(od).not.toContainText("Moje zpráva pro přehled");
    const napady = await panel(page, "napady");
    await expect(napady.locator(".ov-row").first()).toContainText("Nápad pro přehled");
    const prave = await panel(page, "prave");
    await expect(prave).toContainText("Poznámky k vydání 2.0");
    await expect(prave).toContainText("60 %");
    const zaznam = await panel(page, "zaznam");
    await expect(zaznam.locator(".ov-row").first()).toContainText("Záznam pro přehled");
    await noOverflow(page, "přehled");

    // nothing in it → not drawn; a project hiding Stav keeps its tiles out of Pozor
    const saved = await db(async (sql) => {
      const rows = await sql`select id, stav from progress`;
      await sql`update progress set stav = 'hotovo'`;
      await sql`update projects set tabs = ${["zpravy", "ukoly"]} where slug = 'ukazka'`;
      return rows.map((r) => [String(r.id), String(r.stav)] as const);
    });
    try {
      await page.reload();
      await expect(page.locator("section.kp-ov-pozor, section[data-ov=pozor]")).toBeVisible();
      await expect(page.locator("section.kp-ov-prave, section[data-ov=prave]")).toHaveCount(0);
      await page.waitForTimeout(1500); // the progress poll has answered: still nothing
      await expect(page.locator("section.kp-ov-prave, section[data-ov=prave]")).toHaveCount(0);
      const pozor2 = await panel(page, "pozor");
      await expect(pozor2).not.toContainText("Zálohy databáze");
      await expect(pozor2).toContainText("Android");
    } finally {
      await db(async (sql) => {
        for (const [id, stav] of saved) await sql`update progress set stav = ${stav} where id = ${id}`;
        await sql`update projects set tabs = null where slug = 'ukazka'`;
      });
    }

    // a row goes to the project: a message → Zprávy, an idea → its detail on Návrhy
    await page.reload();
    await (await panel(page, "od-clauda")).locator(".ov-row", { hasText: "Zpráva pro přehled" }).click();
    await expect(page).toHaveURL(/\/p\/ukazka\/zpravy$/);
    await page.goto("/?vyber=1");
    await (await panel(page, "napady")).locator(".ov-row", { hasText: "Nápad pro přehled" }).click();
    await expect(page).toHaveURL(/\/p\/vyletnik\/navrhy\?d=/);
    await expect(page.locator("dialog[open]")).toContainText("Nápad pro přehled");
  } finally {
    await db(async (sql) => { await sql`delete from items where id in ${sql([ids.m, ids.mine, ids.l, ids.i])}`; });
  }
});

test("přehled na širokých obrazovkách: nic nepřečnívá a panely zaplní sloupce", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 720, "jen počítač");
  await login(page);
  for (const w of [1280, 1600, 2200]) {
    await page.setViewportSize({ width: w, height: 1000 });
    await page.goto("/?vyber=1");
    await expect(page.locator("section.kp-ov-zaznam, section[data-ov=zaznam]")).toBeVisible();
    await page.waitForTimeout(800);
    await noOverflow(page, `přehled ${w}`);
    // Klubovna: panels never overlap (the desk packs them by their measured heights)
    const boxes = await page.locator(".desk-cell > .kp").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const [l1, t1, r1, b1] = boxes[a], [l2, t2, r2, b2] = boxes[b];
      expect(l1 < r2 - 1 && l2 < r1 - 1 && t1 < b2 - 1 && t2 < b1 - 1, `panely ${a} a ${b} se překrývají (${w} px)`).toBe(false);
    }
  }
});
