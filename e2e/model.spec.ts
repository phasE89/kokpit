/**
 * The project's work settings: two chips side by side next to every place Martin writes to the session — model
 * ("Kdo to udělá") and effort (Claude Code's words) — always showing what applies, Auto included. A lasting server
 * state: another device sees a switch within seconds; it stays until switched back (Fable and max too); every message /
 * answer / task carries the values valid when it went. Also once in the left panel (computer) and in "Kam" (phone).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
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
const menu = (page: Page) => page.locator(".ms-menu:popover-open");
/** One chip "Model" holds both (22. 12. 2026); `model` and `effort` are the same button, named "Model: X, effort: y". */
const chips = (scope: Locator) => { const b = scope.getByRole("button", { name: /^Model:/ }); return { model: b, effort: b }; };
/** Opens the chip's menu and picks a model ("Opus") or an effort ("high"); a pick applies and the menu stays, Esc closes it. */
async function pick(page: Page, chip: Locator, name: string) {
  await chip.click();
  await expect(menu(page)).toBeVisible();
  const item = menu(page).getByRole("menuitemradio", { name: new RegExp(`^${name}`) });
  await item.click();
  await expect(item).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
}

test("zprávy: štítek Model vedle Odeslat ukazuje, co platí; volba trvá (i Fable a max), jde s každou zprávou; žádná hláška", async ({ page, request }) => {
  test.setTimeout(90_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const pendingMsgs = async () => ((await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; text?: string; model?: string; effort?: string }[])
    .filter((p) => p.type === "msg");
  const settings = async () => (await (await request.get("/api/v1/settings", { headers: auth })).json()).settings as { model: string; effort: string; changed_at: string | null };

  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const compose = page.locator("form.msg-compose");
  const { model, effort } = chips(compose);
  const send = async (text: string) => {
    await compose.locator("textarea").fill(text);
    await compose.getByRole("button", { name: "Odeslat" }).click();
    await expect(page.locator("li.msg.me", { hasText: text })).toBeVisible();
  };
  // both always say what applies, Auto included
  await expect(model).toHaveAccessibleName(/^Model: Auto,/);
  await expect(model).toHaveText(/^Model$/); // at Auto the chip says its own name
  await expect(effort).toHaveAccessibleName(/effort: auto$/);
  await expect(compose.locator(".ms-btn")).toHaveCount(1); // one chip for both
  for (const c of [model]) {
    await expect(c).toHaveAttribute("aria-haspopup", "menu");
    const b = (await c.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
  }
  expect((await settings()).changed_at).toBeNull();

  // model menu: four items with short hints, the "i" sentence, no one-off wording; sheet on a phone, popover above on a computer
  await model.click();
  const items = menu(page).locator(".ms-item");
  await expect(items).toHaveCount(4);
  await expect(items.first()).toHaveAttribute("aria-checked", "true");
  await expect(menu(page)).toContainText("Nejtěžší věci");
  await expect(menu(page)).not.toContainText(/jen jednou|nejdražší/);
  const note = menu(page).locator(".ms-note");
  await expect(note).toBeHidden();
  await menu(page).getByRole("button", { name: "Co to znamená" }).click();
  await expect(note).toHaveText("Platí pro práci, kterou Claude zadává. Hlavní relaci přepneš v terminálu příkazem /model.");
  const vp = page.viewportSize()!;
  const mb = (await menu(page).boundingBox())!;
  if (vp.width <= 640) expect(Math.round(mb.y + mb.height)).toBeGreaterThanOrEqual(vp.height - 1);
  else expect(mb.y + mb.height).toBeLessThanOrEqual((await model.boundingBox())!.y);
  // effort in the same menu: Claude Code's six words, English, nothing else
  await expect(menu(page).locator(".ms-efforts [role=menuitemradio] b")).toHaveText(["auto", "low", "medium", "high", "xhigh", "max"]);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/model-menu-${process.env.E2E_LOOK ?? "klasicky"}-${vp.width <= 640 ? "telefon" : "pocitac"}.png` });
  // both set in one visit: a pick applies and the menu stays; "Hotovo" on the phone's sheet (Esc elsewhere) closes it
  await menu(page).getByRole("menuitemradio", { name: /^Sonnet/ }).click();
  await menu(page).getByRole("menuitemradio", { name: /^low/ }).click();
  await expect(menu(page)).toBeVisible();
  await expect(model).toHaveAccessibleName("Model: Sonnet, effort: low");
  await expect(model).toContainText("Sonnet");
  await expect(model).toContainText("low");
  if (vp.width <= 640) await menu(page).getByRole("button", { name: "Hotovo" }).click(); else await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  // Fable + max: lasting — stored on the server, sent with every message, still there after sending and reloading
  await pick(page, model, "Fable");
  await pick(page, effort, "max");
  await expect(model).toHaveAccessibleName(/^Model: Fable,/);
  await expect(effort).toHaveAccessibleName(/effort: max$/);
  await expect.poll(async () => { const s = await settings(); return `${s.model},${s.effort}`; }).toBe("fable,max");
  // 390 px: both chips and Odeslat on one row, nothing pushed out
  const odeslat = compose.getByRole("button", { name: "Odeslat" });
  const [mbx, ebx, sbx] = [(await model.boundingBox())!, (await effort.boundingBox())!, (await odeslat.boundingBox())!];
  expect(sbx.x + sbx.width).toBeLessThanOrEqual(vp.width);
  expect(Math.abs(mbx.y - sbx.y)).toBeLessThan(4);
  expect(Math.abs(ebx.y - sbx.y)).toBeLessThan(4);
  await send("Tohle je těžké.");
  await send("A ještě tohle.");
  await expect(model).toHaveAccessibleName(/^Model: Fable,/);
  await expect(effort).toHaveAccessibleName(/effort: max$/);
  await expect(page.locator("li.msg.me", { hasText: "A ještě tohle." }).locator(".ms-tag")).toContainText(/Fable.*max/);
  await expect(page.getByText(/Odesláno · Claude|Claude ji uvidí/)).toHaveCount(0);
  await expect.poll(async () => (await pendingMsgs()).filter((p) => p.model === "fable" && p.effort === "max").length).toBe(2);
  await page.reload();
  await expect(model).toHaveAccessibleName(/^Model: Fable,/);

  // keyboard: Enter opens with focus on the checked item, arrows move, Enter picks, focus back on the chip
  await model.focus();
  await page.keyboard.press("Enter");
  await expect(menu(page).getByRole("menuitemradio", { name: /^Fable/ })).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect(menu(page).getByRole("menuitemradio", { name: /^Auto/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu(page).getByRole("menuitemradio", { name: /^Opus/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(model).toBeFocused();
  await expect(model).toHaveAccessibleName(/^Model: Opus,/);

  // back to Auto · auto: messages carry nothing
  await pick(page, model, "Auto");
  await pick(page, effort, "auto");
  await expect(model).toHaveText(/^Model$/);
  await expect(model).toHaveAccessibleName(/^Model: Auto,/);
  await expect(effort).toHaveAccessibleName(/effort: auto$/);
  await send("Jen tak.");
  await expect(page.locator("li.msg.me", { hasText: "Jen tak." }).locator(".ms-tag")).toHaveCount(0);
  await expect.poll(async () => (await pendingMsgs()).find((p) => p.text === "Jen tak.")).toBeTruthy();
  const plain = (await pendingMsgs()).find((p) => p.text === "Jen tak.")!;
  expect(plain).not.toHaveProperty("model");
  expect(plain).not.toHaveProperty("effort");
});

test("jiné zařízení: změna se do pár vteřin ukáže i na druhém; v levém panelu ani v Kam štítky nejsou", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const here = chips(page.locator("form.msg-compose"));
  await expect(here.model).toHaveAccessibleName(/^Model: Auto,/);
  // the other device
  const ctx2 = await browser.newContext({ viewport: page.viewportSize()!, locale: "cs-CZ", timezoneId: "Europe/Prague", storageState: await page.context().storageState() });
  const other = await ctx2.newPage();
  await other.goto("/p/vyletnik/zpravy");
  const there = chips(other.locator("form.msg-compose"));
  await pick(other, there.model, "Opus");
  await pick(other, there.effort, "high");
  // the first device catches up without a reload (a light question every 15 s while visible)
  await expect(here.model).toHaveAccessibleName(/^Model: Opus,/, { timeout: 25_000 });
  await expect(here.effort).toHaveAccessibleName(/effort: high$/);
  // only next to the fields — not in the left panel or "Kam" (zakladatel 4. 12. 2026: "zbytečné")
  await expect(page.locator("aside.rail .ms-btn, dialog.sheet .ms-btn")).toHaveCount(0);
  await pick(page, here.effort, "xhigh");
  await expect(there.effort).toHaveAccessibleName(/effort: xhigh$/, { timeout: 25_000 });
  await pick(other, there.model, "Auto");
  await pick(other, there.effort, "auto");
  await ctx2.close();
});

test("telefon s klávesnicí: štítek Model zůstane vidět vedle Odeslat", async ({ page }) => {
  test.skip(!isPhone(page), "jen telefon");
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.locator("form.msg-compose textarea").waitFor();
  await page.setViewportSize({ width: 390, height: 470 }); // the keyboard takes the lower half
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.locator("form.msg-compose textarea").focus();
  for (const c of Object.values(chips(page.locator("form.msg-compose")))) {
    const b = (await c.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(470);
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".ms-btn") !== null, [b.x + b.width / 2, b.y + b.height / 2]);
    expect(top).toBe(true);
  }
  await expect(page.locator(".msg-pic-btn")).toHaveAccessibleName("Přidat obrázek");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("rozhodnutí, vlákno u položky a úkol pro Clauda nesou nastavení platné při odeslání", async ({ page, request }) => {
  test.setTimeout(90_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const pending = async () => (await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; key?: string; title?: string; text?: string; model?: string; effort?: string }[];
  await login(page);
  await page.goto("/p/vyletnik");
  await page.locator("li.row:has-text('Vrbice') .row-open").first().click();
  const dlg = page.locator("dialog[open]");
  // the one field under the options carries the chips (5. 12. 2026: no second "Napsat jinak…" field)
  const row = dlg.locator(".dp-ask form.msg-compose");
  await expect(dlg.getByRole("button", { name: "Napsat jinak…" })).toHaveCount(0);
  await pick(page, chips(row).model, "Sonnet");
  await pick(page, chips(row).effort, "low");
  await expect(dlg).toBeVisible(); // the menu closed, the detail did not
  await expect(chips(dlg.locator(".dp-thread form.msg-compose")).model).toHaveAccessibleName(/^Model: Sonnet,/);
  await dlg.getByRole("button", { name: "Jeden společný záznam" }).click();
  await expect(dlg.locator(".dp-answer .ms-tag")).toContainText(/Sonnet.*low/);
  await expect.poll(async () => { const p = (await pending()).find((x) => x.key === "dva-oddily"); return p && `${p.model},${p.effort}`; }).toBe("sonnet,low");
  const thread = dlg.locator(".dp-thread form.msg-compose");
  await thread.locator("textarea").fill("A logo doplň taky.");
  await thread.getByRole("button", { name: "Odeslat" }).click();
  await expect.poll(async () => { const p = (await pending()).find((x) => x.text === "A logo doplň taky."); return p && `${p.model},${p.effort}`; }).toBe("sonnet,low");
  await page.keyboard.press("Escape");

  // a task for Claude: both chips (marks only) between the field and +; the field keeps its room
  await page.goto("/p/vyletnik/ukoly");
  await page.getByRole("tab", { name: /Claude/ }).click();
  const add = page.locator("form.add-todo");
  const t = chips(add);
  await expect(t.model).toHaveAccessibleName(/^Model: Sonnet,/);
  await pick(page, t.model, "Opus");
  await pick(page, t.effort, "high");
  expect((await add.locator("input").boundingBox())!.width).toBeGreaterThanOrEqual(150);
  await add.locator("input").fill("Zrychlit načítání Čísel");
  await add.getByRole("button", { name: "Přidat úkol" }).click();
  await expect(page.locator("li.row", { hasText: "Zrychlit načítání Čísel" }).locator(".ms-tag")).toContainText(/Opus.*high/);
  await expect.poll(async () => { const p = (await pending()).find((x) => x.type === "todo" && x.title === "Zrychlit načítání Čísel"); return p && `${p.model},${p.effort}`; }).toBe("opus,high");
  // Martin's own task list has no chips (nothing goes to the session)
  await page.getByRole("tab", { name: /Moje/ }).click();
  await expect(page.locator("form.add-todo").getByRole("button", { name: /^Model:/ })).toHaveCount(0);
  // back to Auto for the scenarios after this one
  await page.getByRole("tab", { name: /Claude/ }).click();
  await pick(page, chips(page.locator("form.add-todo")).model, "Auto");
  await pick(page, chips(page.locator("form.add-todo")).effort, "auto");
});
