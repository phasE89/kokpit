/**
 * Spotřeba Claude in the left panel: nothing until a figure comes; two meters "5 h · 42 %" and "týden · 83 %" (amber
 * from 80 %); a click opens the detail (one row per limit, "Týden · Fable", when each resets, the account's e-mail) —
 * a popover above the meter, beside the folded strip; folded = two small bars with a tooltip; older than 20 minutes
 * greyed with "před N min"; on a phone the same panel is the drawer and the detail unfolds in place. The e-mail stands
 * where "účet 2" stood. The rail has no Obnovit and no light/dark switch any more.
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
async function noOverflow(page: Page, what: string) {
  const vw = page.viewportSize()?.width ?? 0;
  const over = await page.evaluate((w) => Math.max(document.documentElement.scrollWidth, window.innerWidth) - w, vw);
  expect(over, `vodorovné přetečení: ${what}`).toBeLessThanOrEqual(0);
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
const minAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const usage = (measured: string, more: Record<string, unknown> = {}) => ({
  five_hour: { used_pct: 42.4, resets_at: new Date(Date.now() + 90 * 60_000).toISOString() },
  week: { used_pct: 83, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
  account: "aaaa1111", measured_at: measured, source: "usage", ...more,
});
const EMAIL = "velmi.dlouha.adresa.uctu.claude@priklad-firmy-s-dlouhym-jmenem.cz";
const limits = () => [
  { group: "weekly", label: null, used_pct: 83, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), active: false },
  { group: "weekly", label: "Fable", used_pct: 9, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), active: true },
];

/** The Night desk look draws the meter as dials (src/app/looks/stul.css); a few checks of bars and the note do not apply there. */
const DIALS = process.env.E2E_LOOK === "stul";

test("spotřeba Claude: v panelu dole (počítač) / v „Kam“ (telefon), barvy, obnovení, zastaralý údaj", async ({ page, request }) => {
  // the page first: a figure an earlier scenario left in the server's cache (quiet polls, src/lib/quiet.ts) is
  // written down by a page load — only then is the database's figure cleared
  await login(page);
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
  await page.goto("/?vyber=1");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Čeká na tebe");
  await expect(page.locator(".usage")).toHaveCount(0); // nothing came yet: nothing shown

  const token = await projectToken();
  const sent = await request.post("/api/v1/usage", { headers: { authorization: `Bearer ${token}` }, data: usage(minAgo(1)) });
  expect(sent.status()).toBe(200);
  await page.reload();

  if (!isPhone(page)) {
    const rail = page.locator("aside.rail[aria-label=Navigace]");
    // the bottom of the panel: usage, Nastavení, Odhlásit — no Obnovit, no light/dark
    await expect(rail.getByRole("button", { name: /Obnovit/ })).toHaveCount(0);
    await expect(rail.getByRole("button", { name: /Vzhled/ })).toHaveCount(0);
    const u = rail.locator(".usage");
    await expect(u.locator(".usage-line[data-k=five_hour] .usage-txt")).toHaveText("5 h · 42 %");
    await expect(u.locator(".usage-line[data-k=week] .usage-txt")).toHaveText("týden · 83 %");
    await expect(u.locator(".usage-line[data-k=week]")).toHaveClass(/t-warn/);
    await expect(u.locator(".usage-line[data-k=five_hour]")).toHaveClass(/t-ok/);
    // above Nastavení (with many projects the menu scrolls: bring the meter into view first, the click below would
    // do it anyway and the "nothing moved" check would then measure the scroll, not the panel)
    await expect(u).toBeVisible();
    await u.scrollIntoViewIfNeeded();
    const uBox = (await u.boundingBox())!;
    const setBox = (await rail.getByRole("link", { name: "Nastavení" }).boundingBox())!;
    expect(uBox.y + uBox.height).toBeLessThanOrEqual(setBox.y + 1);
    // a click opens the detail above the meter, without moving the panel; Esc closes it and gives focus back
    const detail = page.locator(".usage-detail");
    await expect(detail).toBeHidden();
    await u.locator(".usage-btn").click();
    await expect(detail).toBeVisible();
    await expect(u.locator(".usage-btn")).toHaveAttribute("aria-expanded", "true");
    await expect(detail.locator(".ud-row")).toHaveCount(2);
    await expect(detail.locator(".ud-row").first()).toContainText(/5 h\s*42\s%\s*obnoví se/);
    expect((await u.boundingBox())!.y).toBeCloseTo(uBox.y, 0);
    const dBox = (await detail.boundingBox())!;
    expect(dBox.y + dBox.height).toBeLessThanOrEqual(uBox.y + 1);
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(u.locator(".usage-btn")).toBeFocused();
    // the keyboard opens it too; a click outside closes it
    await page.keyboard.press("Enter");
    await expect(detail).toBeVisible();
    await page.getByRole("heading", { level: 1 }).click();
    await expect(detail).toBeHidden();

    // folded: two small vertical bars, the words in the tooltip
    await rail.getByRole("button", { name: "Sbalit levý panel" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-rail", "sbaleny");
    const bar = u.locator(".usage-line[data-k=week] .usage-bar");
    const b = (await bar.boundingBox())!;
    if (!DIALS) expect(b.height).toBeGreaterThan(b.width); // Night desk draws a round dial, not a bar
    await expect(u.locator(".usage-btn")).toHaveAttribute("title", /5hodinový limit: 42\s%/);
    // the detail opens beside the strip (the top layer: the strip does not clip it)
    await u.locator(".usage-btn").click();
    await expect(page.locator(".usage-detail")).toBeVisible();
    const railBox = (await rail.boundingBox())!;
    expect((await page.locator(".usage-detail").boundingBox())!.x).toBeGreaterThanOrEqual(railBox.x + railBox.width);
    await page.keyboard.press("Escape");
    await expect(page.locator(".usage-detail")).toBeHidden();
    await rail.getByRole("button", { name: "Rozbalit levý panel" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-rail", /./);
  } else {
    await page.locator(".topbar .switcher").click();
    const sheet = page.locator("html[data-drawer] aside.rail[aria-label=Navigace]");
    const u = sheet.locator(".usage");
    await expect(u.locator(".usage-line[data-k=five_hour] .usage-txt")).toHaveText("5 h · 42 %");
    await expect(u.locator(".usage-line[data-k=week] .usage-txt")).toHaveText("týden · 83 %");
    expect((await u.locator(".usage-btn").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(u.locator(".usage-detail")).toBeHidden();
    await u.locator(".usage-btn").click();
    await expect(u.locator(".usage-detail")).toBeVisible();
    await expect(u.locator(".usage-detail .ud-row").nth(1)).toContainText(/Týden · všechny modely\s*83\s%\s*obnoví se/);
    await noOverflow(page, "spotřeba v Kam");
    await u.locator(".usage-btn").click();
    await expect(u.locator(".usage-detail")).toBeHidden();
    await sheet.getByRole("button", { name: "Zavřít panel" }).click();
  }

  // older than 20 minutes: greyed, "před 35 min"
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
  expect((await request.post("/api/v1/usage", { headers: { authorization: `Bearer ${token}` }, data: usage(minAgo(35)) })).status()).toBe(200);
  await page.reload();
  // a click right after the reload can land before the page is alive: click again until the drawer is open
  if (isPhone(page)) await expect(async () => {
    await page.locator(".topbar .switcher").click();
    await expect(page.locator("html[data-drawer]")).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 15000 });
  const u = isPhone(page) ? page.locator("html[data-drawer] aside.rail[aria-label=Navigace] .usage") : page.locator("aside.rail[aria-label=Navigace] .usage");
  await expect(u).toHaveClass(/stale/);
  await expect(u.locator(".usage-note")).toHaveText(/před\s35\smin/);
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
});

test("spotřeba Claude: po přepnutí účtu e-mail místo „účet 2“, podrobnosti s limitem Fable", async ({ page, request }) => {
  await login(page); // first, as above
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  expect((await request.post("/api/v1/usage", { headers: auth, data: usage(minAgo(3)) })).status()).toBe(200);
  // the second account, with its e-mail and the per-model limits (the second figure of a token waits in the cache
  // until the page is loaded)
  expect((await request.post("/api/v1/usage", { headers: auth, data: usage(minAgo(1), { account: "bbbb2222", email: EMAIL, limits: limits() }) })).status()).toBe(200);
  await page.goto("/?vyber=1");
  if (isPhone(page)) await page.locator(".topbar .switcher").click();
  const rail = isPhone(page) ? page.locator("html[data-drawer] aside.rail[aria-label=Navigace]") : page.locator("aside.rail[aria-label=Navigace]");
  const u = rail.locator(".usage");
  // Fable's limit is only in the detail; a small arrow says the meter opens
  await expect(u.locator(".usage-btn")).not.toContainText("Fable");
  await expect(u.locator(".usage-open svg")).toBeVisible();
  // the meter names the account by its e-mail, cut with … inside the panel; not twice, no "účet 2"
  await expect(u.locator(".usage-note")).toHaveText(EMAIL);
  await expect(page.getByText("účet 2")).toHaveCount(0);
  if (DIALS && !isPhone(page)) {
    // Night desk on a computer: two dials and no note under them — the account is in the detail only
    await expect(page.getByText(EMAIL).filter({ visible: true })).toHaveCount(0);
  } else {
    await expect(page.getByText(EMAIL).filter({ visible: true })).toHaveCount(1);
    const note = (await u.locator(".usage-note").boundingBox())!;
    const rb = (await rail.boundingBox())!;
    expect(note.x + note.width).toBeLessThanOrEqual(rb.x + rb.width);
    expect(await u.locator(".usage-acct").evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  }
  // still two lines in the collapsed meter
  await expect(u.locator(".usage-line")).toHaveCount(2);

  await u.locator(".usage-btn").click();
  const detail = page.locator(".usage-detail");
  await expect(detail).toBeVisible();
  await expect(detail.locator(".ud-row")).toHaveCount(3);
  await expect(detail.locator(".ud-row").nth(2)).toContainText(/Týden · Fable\s*9\s%\s*obnoví se/);
  await expect(detail.locator(".ud-foot")).toContainText(/Změřeno před\s1\smin/);
  await expect(detail.locator(".ud-acct")).toContainText(EMAIL);
  const db0 = (await detail.boundingBox())!;
  expect(db0.x).toBeGreaterThanOrEqual(0);
  expect(db0.x + db0.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (isPhone(page)) {
    // unfolded in place: the e-mail moves from the note into the detail's footer (never twice in a row)
    await expect(u.locator(".usage-note")).toBeHidden();
    await noOverflow(page, "podrobnosti spotřeby v panelu");
  } else {
    // the folded strip: the e-mail is in the tooltip and in the detail beside the strip
    await page.keyboard.press("Escape");
    await rail.getByRole("button", { name: "Sbalit levý panel" }).click();
    await expect(u.locator(".usage-btn")).toHaveAttribute("title", new RegExp(`Týden · Fable: 9\\s%[\\s\\S]*${EMAIL.replace(/\./g, "\\.")}`));
    await u.locator(".usage-btn").click();
    await expect(detail.locator(".ud-row")).toHaveCount(3);
    await expect(detail.locator(".ud-acct")).toBeVisible(); // in the strip the note is only for screen readers
    await rail.getByRole("button", { name: "Rozbalit levý panel" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-rail", /./);
  }
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
});

test("spotřeba Codex a Antigravity: tři lišty Claude / Codex / Gemini za týden, podrobnosti po nástrojích; sbalený proužek má pruh na nástroj", async ({ page, request }) => {
  await login(page);
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
  const token = await projectToken();
  const week = new Date(Date.now() + 6 * 86_400_000).toISOString();
  const codex = { tool: "codex", plan: "prolite", windows: [{ minutes: 10080, used_pct: 12, resets_at: week }], resets_free: 1, measured_at: minAgo(2) };
  const agy = { tool: "antigravity", plan: null, measured_at: minAgo(1), windows: [
    { group: "Gemini", minutes: 300, used_pct: 28, resets_at: new Date(Date.now() + 2 * 3_600_000).toISOString() },
    { group: "Gemini", minutes: 10080, used_pct: 61, resets_at: week },
    { group: "Claude/GPT", minutes: 300, used_pct: 100, resets_at: new Date(Date.now() + 3_600_000).toISOString() },
    { group: "Claude/GPT", minutes: 10080, used_pct: 74, resets_at: week },
  ] };
  expect((await request.post("/api/v1/usage", { headers: { authorization: `Bearer ${token}` }, data: usage(minAgo(1), { email: EMAIL, others: [codex, agy] }) })).status()).toBe(200);
  await page.goto("/?vyber=1");
  if (isPhone(page)) await page.locator(".topbar .switcher").click();
  const rail = isPhone(page) ? page.locator("html[data-drawer] aside.rail[aria-label=Navigace]") : page.locator("aside.rail[aria-label=Navigace]");
  const u = rail.locator(".usage");
  await expect(u).toHaveClass(/named/);
  // a bar per tool for its week; Antigravity is "Gemini", 5 h and its other group only in the detail
  await expect(u.locator(".usage-txt")).toHaveText(["Claude", "Codex", "Gemini"]);
  await expect(u.locator(".usage-pct")).toHaveText([/83\s%/, /12\s%/, /61\s%/]);
  await expect(u.locator(".usage-line").first()).toHaveClass(/t-warn/);
  await expect(u.locator(".usage-btn .usage-bar")).toHaveCount(3);
  await expect(u.locator(".usage-note, .usage-more")).toHaveCount(0); // no caption under the bars
  await expect(u.locator(".usage-btn")).not.toContainText(EMAIL);
  await expect(u.locator(".usage-btn")).not.toContainText("Antigravity");
  if (process.env.E2E_SHOTS) await u.screenshot({ path: `${process.env.E2E_SHOTS}/spotreba-codex-${isPhone(page) ? "telefon" : "pocitac"}-${process.env.E2E_LOOK ?? "vychozi"}.png` });
  const rb = (await rail.boundingBox())!;
  const tb = (await u.locator(".usage-btn").boundingBox())!;
  expect(tb.x + tb.width).toBeLessThanOrEqual(rb.x + rb.width);
  expect(tb.height).toBeLessThan(isPhone(page) ? 160 : 150);

  await u.locator(".usage-btn").click();
  const detail = page.locator(".usage-detail");
  await expect(detail).toBeVisible();
  await expect(detail.locator(".ud-tool .ud-head")).toHaveText(["Claude", /Codex\s*Pro Lite/, "Gemini"]);
  await expect(detail.locator(".ud-acct")).toContainText(EMAIL);
  await expect(detail.locator('.ud-tool[data-tool="codex"] .ud-row')).toHaveText(/Týdenní limit\s*12\s%\s*obnoví se/);
  await expect(detail.locator('.ud-tool[data-tool="antigravity"] .ud-label')).toHaveText(["5hodinový limit", "Týdenní limit"]);
  await expect(detail).not.toContainText("Claude/GPT");
  await expect(detail.locator(".ud-free")).toContainText("1× obnovení limitu zdarma");
  const d0 = (await detail.boundingBox())!;
  expect(d0.x + d0.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(d0.y).toBeGreaterThanOrEqual(0);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/spotreba-codex-detail-${isPhone(page) ? "telefon" : "pocitac"}-${process.env.E2E_LOOK ?? "vychozi"}.png` });
  if (isPhone(page)) {
    await noOverflow(page, "spotřeba více nástrojů v panelu");
  } else {
    await page.keyboard.press("Escape");
    await rail.getByRole("button", { name: "Sbalit levý panel" }).click();
    await expect(u.locator(".usage-btn .usage-bar")).toHaveCount(3);
    await expect(u.locator(".usage-btn .usage-bar").first()).toBeVisible();
    await expect(u.locator(".usage-btn")).toHaveAttribute("title", /Codex · Týdenní limit: 12\s%/);
    await rail.getByRole("button", { name: "Rozbalit levý panel" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-rail", /./);
  }
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
});

test("spotřeba bez Claude: počítač jen s Codexem ukáže tabulku jen s Codexem", async ({ page, request }) => {
  await login(page);
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
  const token = await projectToken();
  const codex = { tool: "codex", plan: "plus", windows: [{ minutes: 300, used_pct: 81, resets_at: null }, { minutes: 10080, used_pct: 30, resets_at: null }], measured_at: minAgo(1) };
  expect((await request.post("/api/v1/usage", { headers: { authorization: `Bearer ${token}` }, data: { measured_at: minAgo(1), others: [codex] } })).status()).toBe(200);
  await page.goto("/?vyber=1");
  if (isPhone(page)) await page.locator(".topbar .switcher").click();
  const rail = isPhone(page) ? page.locator("html[data-drawer] aside.rail[aria-label=Navigace]") : page.locator("aside.rail[aria-label=Navigace]");
  const u = rail.locator(".usage");
  await expect(u.locator(".usage-txt")).toHaveText(["Codex"]);
  await expect(u.locator(".usage-pct")).toHaveText([/30\s%/]);
  await u.locator(".usage-btn").click();
  await expect(page.locator(".usage-detail .ud-tool")).toHaveCount(1);
  await expect(page.locator(".usage-detail .ud-head")).toHaveText(/Codex\s*Plus/);
  await db((sql) => sql`update settings set claude_usage = null where id = 1`);
});
