/**
 * Karta Jira and the project's tabs: tickets from the session appear by state (Jira tab only once there are tickets),
 * a row opens the detail, the link opens Jira in a new tab; a tab turned off in Nastavení disappears from the bar and
 * its address goes to Teď. Leaves the project as it found it (no tickets, default tabs).
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;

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
/** Tab links of the project: the top tabs on a computer; on a phone the bottom bar plus the „Víc“ sheet. */
async function tabNames(page: Page): Promise<string[]> {
  if (!isPhone(page)) return (await page.locator("nav.tabs [role=tab]").allTextContents()).map((t) => t.replace(/\d+$/, "").trim());
  const bar = (await page.locator("nav.bottombar .bb-item span:first-of-type").allTextContents()).map((t) => t.trim());
  const more = (await page.locator("dialog.sheet[aria-label='Další karty'] a").allTextContents()).map((t) => t.replace(/\d+$/, "").trim());
  return [...bar, ...more];
}

test.afterAll(async () => {
  await db(async (sql) => { await sql`delete from items where kind = 'ticket'`; await sql`update projects set tabs = null, now_tickets = false`; });
});

test("Jira: tickety podle stavu, detail, odkaz do Jiry; vypnutá karta zmizí a její adresa vede na Teď", async ({ page, request }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto("/p/vyletnik");
  expect(await tabNames(page)).not.toContain("Jira");

  const token = await projectToken();
  const t = (key: string, stav: string, priorita: string, title: string) =>
    ({ key: `j-${key}`, kind: "ticket", title, body: { jira: key, stav, priorita, odkaz: `https://jira.example/browse/${key}` } });
  const r = await request.put("/api/v1/items", { headers: { authorization: `Bearer ${token}` }, data: [
    t("WEB-1364", "rozdelane", "High", "Polsko naživo na mapě tras"),
    t("WEB-1447", "moje", "Medium", "Kde se má otevřít minulý den"),
    t("WEB-1446", "moje", "Highest", "Po půlnoci přepnout na nový den"),
    t("WEB-1500", "volne", "Low", "Úklid starých exportů"),
  ] });
  expect(r.status()).toBe(200);

  await page.goto("/p/vyletnik/jira");
  await expect(page).toHaveURL(/\/p\/vyletnik\/jira$/);
  expect(await tabNames(page)).toContain("Jira");
  const groups = page.locator("details.tk-group");
  await expect(groups).toHaveCount(3);
  await expect(groups.locator("summary .glabel")).toHaveText(["Rozdělané", "Moje k udělání", "Volné (Selected for Development)"]);
  await expect(groups.nth(1).locator("summary .count")).toHaveText("2");
  await expect(groups.nth(1).locator(".tk-key")).toHaveText(["WEB-1446", "WEB-1447"]); // Highest first
  const link = groups.nth(0).getByRole("link", { name: "Otevřít WEB-1364 v Jiře" });
  await expect(link).toHaveAttribute("href", "https://jira.example/browse/WEB-1364");
  await expect(link).toHaveAttribute("target", "_blank");
  // a group folds
  await groups.nth(2).locator("summary").click();
  await expect(groups.nth(2).locator(".tk-row")).toBeHidden();
  // a row opens the detail
  await groups.nth(0).locator(".tk-main").click();
  const dlg = page.locator("dialog.detail-panel[open]");
  await expect(dlg.getByRole("heading", { name: "Polsko naživo na mapě tras" })).toBeVisible();
  await expect(dlg.getByRole("link", { name: /Otevřít v Jiře/ })).toHaveAttribute("href", "https://jira.example/browse/WEB-1364");
  await page.keyboard.press("Escape");
  // a ticket does not land in Teď
  await page.goto("/p/vyletnik");
  await expect(page.locator("#obsah")).not.toContainText("Polsko naživo na mapě tras");

  // Nastavení: Čísla off, Jira stays
  await page.goto("/nastaveni");
  await page.waitForLoadState("networkidle"); // hydrated: the toggle reacts
  await page.getByRole("button", { name: "Upravit Výletník" }).click();
  const choice = page.locator("fieldset.tabs-choice");
  await expect(choice.getByRole("checkbox", { name: "Teď" })).toBeDisabled();
  await expect(choice.getByRole("checkbox", { name: "Jira" })).toBeChecked();
  await choice.getByRole("checkbox", { name: "Čísla" }).uncheck();
  await expect.poll(() => db(async (sql) => (await sql`select tabs from projects where slug = 'vyletnik'`)[0].tabs as string[])).not.toContain("cisla");
  await page.goto("/p/vyletnik");
  const names = await tabNames(page);
  expect(names).not.toContain("Čísla");
  expect(names).toContain("Jira");
  // the hidden tab's address goes to Teď
  await page.goto("/p/vyletnik/cisla");
  await expect(page).toHaveURL(/\/p\/vyletnik$/);
  await expect(page.locator("#obsah")).toBeVisible();
});

test("Tickety na kartě Teď: volba v Nastavení, samostatný panel Jira (ne v Čeká na tebe), detail, Všechny ›", async ({ page, request }) => {
  test.setTimeout(60_000);
  await db((sql) => sql`delete from items where kind = 'ticket'`);
  await login(page);
  const token = await projectToken();
  const t = (key: string, stav: string, priorita: string, title: string) =>
    ({ key: `j-${key}`, kind: "ticket", title, body: { jira: key, stav, priorita, odkaz: `https://jira.example/browse/${key}` } });
  const data = [t("WEB-2001", "rozdelane", "High", "Rozdělaný ticket"), t("WEB-2002", "moje", "Medium", "Můj ticket"),
    ...Array.from({ length: 9 }, (_, i) => t(`WEB-21${i + 10}`, "volne", i === 8 ? "Highest" : "Low", `Volný ticket ${i + 1}`))];
  expect((await request.put("/api/v1/items", { headers: { authorization: `Bearer ${token}` }, data })).status()).toBe(200);
  const panel = page.locator(".now-jira, section.kp-jira");
  await page.goto("/p/vyletnik");
  await expect(page.locator("#obsah h1, #obsah .kp-title, nav.tabs").filter({ visible: true }).first()).toBeVisible();
  await expect(panel).toHaveCount(0); // default off

  await page.goto("/nastaveni");
  await page.waitForLoadState("networkidle"); // hydrated: the toggle reacts
  await page.getByRole("button", { name: "Upravit Výletník" }).click();
  await page.getByRole("checkbox", { name: "Tickety na kartě Teď" }).check();
  await expect.poll(() => db(async (sql) => (await sql`select now_tickets from projects where slug = 'vyletnik'`)[0].now_tickets)).toBe(true);

  await page.goto("/p/vyletnik");
  await expect(panel).toBeVisible();
  const toggle = panel.locator(".kp-toggle");
  // Klubovna on a phone: panels are folded strips (the toggle appears after hydration)
  if (isPhone(page) && (await page.locator("html[data-look=klubovna]").count())) await expect(toggle).toBeVisible();
  if (await toggle.count() && (await toggle.getAttribute("aria-expanded")) === "false") {
    await expect(toggle).toContainText("11"); // folded, the count is there
    await toggle.click();
  }
  await expect(panel.locator(".now-jira-g")).toHaveText([/Rozdělané/, /Moje k udělání/, /Nezařazené ze Selected\s*9/]);
  await expect(panel.locator(".tk-row")).toHaveCount(8);
  await expect(panel.locator(".tk-key").nth(2)).toHaveText("WEB-2118"); // Highest first among the unassigned
  // when it came out: in the panel and in "Čeká na tebe"
  const when = /^(právě teď|před\s\d+\smin|dnes \d|včera \d|\S+\s\d+\.\s\d+\.)/;
  await expect(panel.locator(".posted").first()).toHaveText(when);
  await expect(page.locator("#obsah .rows .posted").first()).toHaveText(when);
  // never inside "Čeká na tebe"
  await expect(page.locator("#obsah .rows").first()).not.toContainText("Rozdělaný ticket");
  await panel.locator(".tk-main", { hasText: "Můj ticket" }).click();
  const dlg = page.locator("dialog.detail-panel[open]");
  await expect(dlg.getByRole("heading", { name: "Můj ticket" })).toBeVisible();
  await expect(dlg.getByRole("heading", { name: "Napsat Claudovi k tomuhle" })).toBeVisible();
  await page.keyboard.press("Escape");
  await panel.getByRole("link", { name: /Všechny \(11\)/ }).click();
  await expect(page).toHaveURL(/\/p\/vyletnik\/jira$/);
});
