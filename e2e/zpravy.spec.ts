/**
 * Zprávy: a message from the session (API) shows up with its image and quick replies, the unread badge goes away
 * on opening, a quick reply and Martin's own text reach the session's /pending; an open tab picks up a new message.
 * A question (a message with quick replies) waits with its replies on the bubble until Martin answers it.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import sharp from "sharp";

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
async function projectToken() {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`;
  await sql.end();
  return token;
}

test("zprávy: od Clauda s obrázkem, nepřečtené, rychlá odpověď, vlastní text → /pending, živé doplnění", async ({ page, request }) => {
  test.setTimeout(90_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const png = await sharp({ create: { width: 600, height: 900, channels: 3, background: "#2a6" } }).png().toBuffer();
  const asset = (await (await request.post("/api/v1/assets", { headers: auth, data: png })).json()).asset as string;
  const sent = await request.post("/api/v1/messages", { headers: auth, data: { text: "Snímek nové úvodní stránky. Pustit ven?", obrazky: [{ popis: "úvod", asset }], odpovedi: ["Pusť", "Počkej"] } });
  expect(sent.status()).toBe(201);
  const pending = async () => ((await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; text?: string }[])
    .filter((p) => p.type === "msg").map((p) => p.text);

  await login(page);
  // Přehled: one quiet line, the project shows an unread marker
  const notice = page.locator("a.msg-notice", { hasText: "Výletník" });
  await expect(notice).toBeVisible();
  await notice.click();
  await expect(page).toHaveURL(/\/p\/vyletnik\/zpravy$/);
  const tab = isPhone(page) ? page.locator("nav.bottombar").getByRole("link", { name: /Zprávy/ }) : page.locator("nav.tabs").getByRole("tab", { name: /^Zprávy/ });
  await expect(tab).toBeVisible();
  const last = page.locator("li.msg").last();
  await expect(last).toContainText("Pustit ven?");
  await expect(last.locator(".msg-img img")).toBeVisible();
  // opened and seen to the end = read: the badge goes away (two waiting questions do not fit a phone's screen at once)
  await page.locator(".msgs-end").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect(tab.locator(".bb-badge, .count")).toHaveCount(0);
  await noOverflow(page, "zprávy");
  // the image opens full screen
  await last.locator(".msg-img").click();
  await expect(page.locator("dialog.lightbox[open]")).toBeVisible();
  await page.getByRole("button", { name: "Zavřít obrázek" }).click();
  // the question waits: marked, its replies on the bubble
  await expect(last).toHaveClass(/\bask\b/);
  await expect(last).toContainText("Čeká na tvou odpověď");
  // a quick reply = Martin's message, in the session's /pending; the question is answered
  await last.getByRole("group", { name: "Rychlá odpověď" }).getByRole("button", { name: "Pusť" }).click();
  await expect(page.locator("li.msg.me").last()).toContainText("Pusť");
  await expect(page.getByText(/Claude ji uvidí|přečte si ji, až poběží/)).toHaveCount(0); // no notice: the message in the thread is enough
  await expect.poll(pending).toContain("Pusť");
  // own text
  await page.getByLabel("Zpráva pro Clauda").fill("A pak mi pošli odkaz.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(page.locator("li.msg.me").last()).toContainText("A pak mi pošli odkaz.");
  await expect.poll(pending).toContain("A pak mi pošli odkaz.");
  const asked = page.locator("li.msg", { hasText: "Pustit ven?" }).first();
  await expect(asked.getByRole("group", { name: "Rychlá odpověď" })).toHaveCount(0); // answered: a plain bubble again
  await expect(asked).not.toHaveClass(/\bask\b/);
  // the open tab picks up a new message by itself (poll every ~20 s)
  await request.post("/api/v1/messages", { headers: auth, data: { text: "Odkaz: hotovo.", odkaz: { label: "Náhled", href: "https://vyletnik.example" } } });
  await expect(page.locator("li.msg").last()).toContainText("Odkaz: hotovo.", { timeout: 35_000 });
  await expect(page.locator("li.msg").last().getByRole("link", { name: /Náhled/ })).toHaveAttribute("href", /^https:\/\/vyletnik\.example\/?$/);
  await noOverflow(page, "zprávy po odeslání");
});

test("zprávy: Martin přiloží obrázky (výběr souboru i vložení), náhled, odebrání, odeslání → /pending s obrázky", async ({ page, request }) => {
  test.setTimeout(90_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const png = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#a63" } }).png().toBuffer();
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.getByRole("button", { name: "Přidat obrázek" }).waitFor();
  await page.locator('input[type=file]').setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: png },
    { name: "b.png", mimeType: "image/png", buffer: png },
    { name: "c.txt", mimeType: "image/png", buffer: Buffer.from("<html>nejsem obrázek</html>") },
  ]);
  // the fake image is refused by the server after its content is checked; the two real ones are uploaded
  await expect(page.locator(".msg-pic.bad")).toHaveCount(1);
  await page.locator(".msg-pic.bad .msg-pic-x").click();
  await expect(page.locator(".msg-pic")).toHaveCount(2);
  await expect(page.locator(".msg-pic-state")).toHaveCount(0);
  // the previews really draw (blob: URLs allowed by the CSP — they used to show a broken image)
  await expect.poll(() => page.locator(".msg-pic img").evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth))).toEqual([400, 400]);
  await page.getByRole("button", { name: "Odebrat obrázek" }).first().click();
  await expect(page.locator(".msg-pic")).toHaveCount(1);
  await noOverflow(page, "zprávy s náhledem");
  // JPEG, WebP and a pasted image preview too
  const jpg = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#36a" } }).jpeg().toBuffer();
  const webp = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#3a6" } }).webp().toBuffer();
  await page.locator('input[type=file]').setInputFiles([{ name: "d.jpg", mimeType: "image/jpeg", buffer: jpg }, { name: "e.webp", mimeType: "image/webp", buffer: webp }]);
  await expect.poll(() => page.locator(".msg-pic img").evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth))).toEqual([400, 320, 240]);
  await page.getByLabel("Zpráva pro Clauda").evaluate(async (el, b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bin], "vlozeny.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png.toString("base64"));
  await expect.poll(() => page.locator(".msg-pic img").evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth))).toEqual([400, 320, 240, 400]);
  await page.getByRole("button", { name: "Odebrat obrázek" }).last().click(); // at most 4 per message
  // dragged onto the field
  await page.locator("form.msg-compose").evaluate(async (form, b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bin], "pretazeny.png", { type: "image/png" }));
    form.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    form.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, png.toString("base64"));
  await expect.poll(() => page.locator(".msg-pic img").evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth))).toEqual([400, 320, 240, 400]);
  await expect(page.locator(".msg-pic-state")).toHaveCount(0);
  for (let k = 0; k < 3; k++) await page.getByRole("button", { name: "Odebrat obrázek" }).last().click();
  await expect(page.locator(".msg-pic")).toHaveCount(1);
  await page.getByLabel("Zpráva pro Clauda").fill("Tady je snímek.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(page.locator(".msg-pic")).toHaveCount(0);
  const mine = page.locator("li.msg.me").last();
  await expect(mine).toContainText("Tady je snímek.");
  await expect(mine.locator(".msg-img img")).toBeVisible();
  const pend = ((await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; text?: string; images?: string[] }[])
    .find((p) => p.type === "msg" && p.text === "Tady je snímek.");
  expect(pend?.images?.length).toBe(1);
  const img = await request.get(`/api/v1/assets/${pend!.images![0]}`, { headers: auth });
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toBe("image/webp");
});

test("zprávy: odpověď na konkrétní zprávu — tlačítko u bubliny, lišta nad polem, citace v bublině, skok na původní, zrušení, rychlá odpověď", async ({ page, request }) => {
  test.setTimeout(90_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const post = async (data: object) => { const r = await request.post("/api/v1/messages", { headers: auth, data }); expect(r.status()).toBe(201); return (await r.json()).id as string; };
  const aId = await post({ text: "Mapa tras je hotová. Má mít **vrstevnice**, nebo stačí silnice?\n\n- vrstevnice zpomalí načítání" });
  const bId = await post({ text: "A ještě: přidat do patičky odkaz na podmínky?", odpovedi: ["Přidat", "Nepřidávat"] });
  type Prev = { id: string; created_by: string | null; text: string | null };
  const pendingMsg = async (text: string) => ((await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; id: string; text?: string; odpoved_na?: Prev }[])
    .find((p) => p.type === "msg" && p.text === text);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  const phone = isPhone(page);
  const msgA = page.locator(`li.msg[data-mid="${aId}"]`);
  const msgB = page.locator(`li.msg[data-mid="${bId}"]`);
  await expect(msgB).toBeVisible();
  const field = page.getByLabel("Zpráva pro Clauda");
  const bar = page.locator(".msg-replyto");

  // a quick reply answers the message that offered it, by itself
  await msgB.getByRole("group", { name: "Rychlá odpověď" }).getByRole("button", { name: "Přidat" }).click();
  await expect(page.locator("li.msg.me").last().locator(".msg-quote")).toContainText("A ještě: přidat do patičky odkaz na podmínky?");
  await expect.poll(async () => (await pendingMsg("Přidat"))?.odpoved_na?.id).toBe(bId);
  expect((await pendingMsg("Přidat"))?.odpoved_na).toEqual({ id: bId, created_by: "claude", text: "A ještě: přidat do patičky odkaz na podmínky?" });

  const btnA = msgA.getByRole("button", { name: "Odpovědět" });
  await msgA.scrollIntoViewIfNeeded();
  const opacity = () => btnA.evaluate((e) => Number(getComputedStyle(e).opacity));
  const box = await btnA.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(40);
  expect(box!.height).toBeGreaterThanOrEqual(40);
  if (!phone) {
    // computer: hidden until the message is hovered; appearing moves nothing
    await page.mouse.move(5, 5);
    await expect.poll(opacity).toBe(0);
    const before = await msgA.locator(".bubble").boundingBox();
    await msgA.locator(".bubble").hover();
    await expect.poll(opacity).toBe(1);
    expect(await msgA.locator(".bubble").boundingBox()).toEqual(before);
    // and reachable from the keyboard (it shows while focused)
    await page.mouse.move(5, 5);
    await btnA.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(btnA).toBeFocused();
    await expect.poll(opacity).toBe(1);
    await page.keyboard.press("Enter");
  } else {
    // phone: always there, faint
    expect(await opacity()).toBeGreaterThan(0.4);
    await btnA.click();
  }
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Odpověď na: Claude");
  await expect(bar).toContainText("Mapa tras je hotová. Má mít vrstevnice, nebo stačí silnice? vrstevnice zpomalí načítání");
  await expect(field).toBeFocused();
  // Escape and ✕ cancel it
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await btnA.click({ force: true });
  await bar.getByRole("button", { name: "Zrušit odpověď" }).click();
  await expect(bar).toHaveCount(0);
  await expect(field).toBeFocused();
  // it survives a reload like the draft
  await btnA.click({ force: true });
  await field.fill("Stačí silnice.");
  await page.reload();
  await expect(bar).toContainText("Mapa tras je hotová.");
  await expect(field).toHaveValue("Stačí silnice.");
  await noOverflow(page, "lišta odpovědi");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(bar).toHaveCount(0);
  const mine = page.locator("li.msg.me").last();
  await expect(mine).toContainText("Stačí silnice.");
  await expect(mine.locator(".msg-quote")).toContainText("Claude");
  await expect(mine.locator(".msg-quote")).toContainText("Mapa tras je hotová.");
  await expect.poll(async () => (await pendingMsg("Stačí silnice."))?.odpoved_na?.id).toBe(aId);
  await page.reload();
  await expect(bar).toHaveCount(0); // cleared after sending, not back after a reload

  // Claude answers that message: the quote is in Claude's bubble too
  const mineId = (await pendingMsg("Stačí silnice."))!.id;
  await post({ text: "Dobře, vrstevnice vynechám.", odpoved_na: mineId });
  await page.reload();
  const back = page.locator("li.msg:not(.me)").last();
  await expect(back.locator(".msg-quote")).toContainText("Ty");
  await expect(back.locator(".msg-quote")).toContainText("Stačí silnice.");
  // the quote takes you to the original, which flashes
  const mineLi = page.locator(`li.msg[data-mid="${mineId}"]`);
  await page.locator(`li.msg[data-mid="${mineId}"] .msg-quote`).click();
  await expect(msgA).toHaveClass(/flash/);
  await expect(msgA).toBeInViewport();
  await back.locator(".msg-quote").click();
  await expect(mineLi).toHaveClass(/flash/);
  await noOverflow(page, "citace");

  if (phone) {
    // swipe towards the middle picks a message (Claude's to the right); a vertical drag does not
    const swipe = async (dx: number, dy: number) => {
      const row = msgB.locator(".msg-row");
      await row.scrollIntoViewIfNeeded();
      const b = (await row.boundingBox())!;
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const ev = (type: string, cx: number, cy: number) => row.dispatchEvent(type, { pointerType: "touch", pointerId: 7, isPrimary: true, clientX: cx, clientY: cy, bubbles: true });
      await ev("pointerdown", x, y);
      for (let k = 1; k <= 5; k++) await ev("pointermove", x + (dx * k) / 5, y + (dy * k) / 5);
      await ev("pointerup", x + dx, y + dy);
    };
    await swipe(4, 90);
    await expect(bar).toHaveCount(0);
    await swipe(30, 2); // too short
    await expect(bar).toHaveCount(0);
    await swipe(80, 6);
    await expect(bar).toContainText("A ještě: přidat do patičky");
    await expect(msgB.locator(".msg-row")).not.toHaveAttribute("style", /translate/);
    await bar.getByRole("button", { name: "Zrušit odpověď" }).click();
  }

  // the original is older than the loaded page (the newest 50): the quote loads older pages until it is there
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try {
    const [{ id: pid }] = await sql`select id::text from projects where slug = 'vyletnik'`;
    const [old] = await sql`insert into items (project_id, kind, title, body, status, done_at, created_by, created_at)
      values (${pid}, 'msg', 'Stará otázka', ${sql.json({ text: "Stará otázka z minulého měsíce." })}, 'done', now(), 'claude', now() - interval '40 days') returning id::text`;
    await sql`insert into items (project_id, kind, title, body, status, done_at, created_by, created_at)
      select ${pid}, 'msg', 'Výplň ' || g, jsonb_build_object('text', 'Výplň ' || g), 'done', now(), 'claude', now() - interval '1 day' + g * interval '1 second'
      from generate_series(1, 60) g`;
    await sql`insert into items (project_id, kind, title, body, status, done_at, created_by)
      values (${pid}, 'msg', 'Na tu starou', ${sql.json({ text: "Na tu starou.", odpoved_na: old.id })}, 'done', now(), 'martin')`;
    await page.reload();
    const late = page.locator("li.msg.me", { hasText: "Na tu starou." });
    await expect(late.locator(".msg-quote")).toContainText("Stará otázka z minulého měsíce.");
    await expect(page.locator(`li.msg[data-mid="${old.id}"]`)).toHaveCount(0);
    await late.locator(".msg-quote").click();
    await expect(page.locator(`li.msg[data-mid="${old.id}"]`)).toHaveClass(/flash/, { timeout: 15_000 });
    await expect(page.locator(`li.msg[data-mid="${old.id}"]`)).toBeInViewport();
  } finally {
    await sql`delete from items where kind = 'msg' and (title like 'Výplň %' or title in ('Stará otázka', 'Na tu starou'))`;
    await sql.end();
  }
});

test("zprávy: otázka čeká — možnosti drží u zprávy i po dalších zprávách a po jeho jiné zprávě, při skrolování na ni vede upozornění, zavře ji odpověď na ni nebo relace", async ({ page, request }) => {
  test.setTimeout(120_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const post = async (data: object) => {
    const r = await request.post("/api/v1/messages", { headers: auth, data });
    expect(r.status()).toBe(201);
    return (await r.json()).id as string;
  };
  const answered = async (id: string) => {
    const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
    const [r] = await sql`select answered_at from items where id = ${id}`;
    await sql.end();
    return r.answered_at !== null;
  };
  const pendingMsg = async (text: string) => ((await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; text?: string; odpoved_na?: { id: string }; otazky?: { id: string }[] }[])
    .find((p) => p.type === "msg" && p.text === text);
  const asksLeft = async () => {
    const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
    const [r] = await sql`select count(*)::int as n from items i join projects p on p.id = i.project_id
      where p.slug = 'vyletnik' and i.kind = 'msg' and i.created_by = 'claude' and i.answered_at is null and i.body->'odpovedi'->0 is not null`;
    await sql.end();
    return r.n as number;
  };
  const q1 = await post({ text: "Otázka první: nasadit novou verzi ještě dnes?", odpovedi: ["Nasadit", "Počkat"] });
  // ten tall messages (six paragraphs each) push the question off the screen in any look — and stay few: the page
  // shows the newest 50 and the test after this one counts on its own messages being among them
  for (let i = 1; i <= 10; i++) await post({ text: [1, 2, 3, 4, 5, 6].map((k) => `Průběžná zpráva ${i}, odstavec ${k}: další drobnost je hotová.`).join("\n\n") });

  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle"); // hydrated: a tap before that is lost
  const phone = isPhone(page);
  const msg1 = page.locator(`li.msg[data-mid="${q1}"]`);
  const pill = page.locator(".msgs-ask");
  const field = page.getByLabel("Zpráva pro Clauda");
  // ten messages later the question still waits: marked, with its replies and "Jinak…" on the bubble
  await expect(msg1).toHaveClass(/\bask\b/);
  // … and the menu says so at the project (17. 12. 2026): an amber dot on the corner of its mark, where no number
  // stands any more, and not on the message badge; the row's name says what waits
  const projRow = page.locator(".rail .proj-row", { hasText: "Výletník" });
  const dot = projRow.locator(".proj-mark .proj-ask");
  if (!phone) {
    await expect(dot).toBeVisible();
    await expect(projRow.locator(".rail-count")).toHaveCount(0);
    await expect(projRow.locator("a.proj-link")).toHaveAccessibleName(/ček(á|ají) na tvoji odpověď/);
    await expect(projRow.locator(".msg-unread .proj-ask, .msg-ask")).toHaveCount(0);
  }
  await expect(msg1).toContainText("Čeká na tvou odpověď");
  const group1 = msg1.getByRole("group", { name: "Rychlá odpověď" });
  await expect(group1.getByRole("button")).toHaveText(["Nasadit", "Počkat", "Jinak…"]);
  await noOverflow(page, "zprávy s otázkou");

  // at the end of the thread it is far above: the pill above the field says so and leads to it
  await page.locator(".msgs-end").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect(msg1).not.toBeInViewport();
  await expect(pill).toBeVisible();
  await expect(pill).toContainText(/Ček(á|ají) na tebe/);
  await pill.click();
  await expect(msg1).toBeInViewport();
  await expect(pill).toHaveCount(0); // one of the waiting ones is on the screen: its mark says it

  // "Jinak…": the field is aimed at the question, for his own words — the question waits on until they are sent
  // (owner 15. 12. 2026: "má u té zprávy viset, dokud agent nevyhodnotí, že jsem mu odpověděl")
  await group1.getByRole("button", { name: "Jinak…" }).click();
  const bar = page.locator(".msg-replyto");
  await expect(bar).toContainText("Otázka první: nasadit novou verzi ještě dnes?");
  if (!phone) await expect(field).toBeFocused();
  await expect(msg1).toHaveClass(/\bask\b/);
  await expect(group1.getByRole("button")).toHaveText(["Nasadit", "Počkat", "Jinak…"]);
  expect(await answered(q1)).toBe(false);
  // he changes his mind and takes the reply back (Escape in the field): nothing was answered
  await field.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(msg1).toHaveClass(/\bask\b/);
  expect(await answered(q1)).toBe(false);
  // again, and this time he writes: the reply answers the question
  await group1.getByRole("button", { name: "Jinak…" }).click();
  await expect(bar).toContainText("Otázka první: nasadit novou verzi ještě dnes?");
  await field.fill("Nasaď až zítra ráno.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(page.locator("li.msg.me").last().locator(".msg-quote")).toContainText("Otázka první");
  await expect(msg1).not.toHaveClass(/\bask\b/);
  await expect(group1).toHaveCount(0);
  await expect.poll(() => answered(q1)).toBe(true);
  // the menu's dot goes with the last waiting question — at once, not with the next count from the server
  if (!phone) await expect(dot).toHaveCount((await asksLeft()) ? 1 : 0);
  await expect.poll(async () => (await pendingMsg("Nasaď až zítra ráno."))?.odpoved_na?.id).toBe(q1);

  // a question right above the field, and he writes about something else without picking it: no answer to it — it
  // waits on, marked and with its replies (owner 15. 12. 2026: "když to ignoruju a nezodpovím, tak se otázka změní
  // na normální zprávu; chci, aby mě to otravovalo, dokud neodpovím")
  const q2 = await post({ text: "Otázka druhá: poslat i shrnutí e-mailem?", odpovedi: ["Poslat", "Neposílat"] });
  await page.reload();
  await page.waitForLoadState("networkidle");
  const msg2 = page.locator(`li.msg[data-mid="${q2}"]`);
  const group2 = msg2.getByRole("group", { name: "Rychlá odpověď" });
  await expect(msg2).toHaveClass(/\bask\b/);
  await expect(msg1).not.toHaveClass(/\bask\b/); // answered stays answered after a reload
  await field.fill("Mimochodem, koukni prosím na kalendář.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  const aside = page.locator("li.msg.me", { hasText: "Mimochodem, koukni prosím na kalendář." });
  await expect(aside).toBeVisible();
  await expect(aside.locator(".msg-quote")).toHaveCount(0); // sent as a message of its own, not as a reply to the question
  await expect.poll(async () => !!(await pendingMsg("Mimochodem, koukni prosím na kalendář."))).toBe(true);
  expect((await pendingMsg("Mimochodem, koukni prosím na kalendář."))?.odpoved_na).toBeUndefined();
  expect(await answered(q2)).toBe(false);
  await expect(msg2).toHaveClass(/\bask\b/);
  await expect(group2.getByRole("button")).toHaveText(["Poslat", "Neposílat", "Jinak…"]);
  // still so after the page asks the server again
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(msg2).toHaveClass(/\bask\b/);
  await expect(msg2).toContainText("Čeká na tvou odpověď");
  // the session sees the waiting question with his message (/pending) and judges it: this one was no answer
  // (with whatever else still waits in the project; the question he answered is not among them)
  const waiting = (await pendingMsg("Mimochodem, koukni prosím na kalendář."))?.otazky?.map((x) => x.id) ?? [];
  expect(waiting).toContain(q2);
  expect(waiting).not.toContain(q1);
  // his own words that do answer it, again without picking the question: still marked on the page …
  await field.fill("A to shrnutí pošli, ale až večer.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  const own = page.locator("li.msg.me", { hasText: "A to shrnutí pošli, ale až večer." });
  await expect(own).toBeVisible();
  await expect(own.locator(".msg-quote")).toHaveCount(0);
  await expect(msg2).toHaveClass(/\bask\b/);
  expect(await answered(q2)).toBe(false);
  // … until the session says it has its answer: the page follows with its next question to the server, by itself
  expect((await request.post(`/api/v1/messages/${q2}/answered`, { headers: auth })).status()).toBe(200);
  await expect(msg2).not.toHaveClass(/\bask\b/, { timeout: 30_000 });
  await expect(group2).toHaveCount(0);
  await expect(msg2).toContainText("Otázka druhá: poslat i shrnutí e-mailem?"); // a plain bubble now, still there
  expect(await answered(q2)).toBe(true);

  // a quick reply answers the question too, also when more messages came after it
  const q3 = await post({ text: "Otázka třetí: smazat starý koncept?", odpovedi: ["Smazat", "Nechat"] });
  await post({ text: "Mezitím běží záloha." });
  await page.reload();
  await page.waitForLoadState("networkidle");
  const msg3 = page.locator(`li.msg[data-mid="${q3}"]`);
  await expect(msg3).toHaveClass(/\bask\b/);
  // what he writes now is no answer to it (another message came after the question): it keeps waiting
  await field.fill("Díky za zálohu.");
  await page.getByRole("button", { name: "Odeslat" }).click();
  await expect(page.locator("li.msg.me").last()).toContainText("Díky za zálohu.");
  await expect(page.locator("li.msg.me").last().locator(".msg-quote")).toHaveCount(0);
  await expect(msg3).toHaveClass(/\bask\b/);
  expect(await answered(q3)).toBe(false);
  await msg3.getByRole("group", { name: "Rychlá odpověď" }).getByRole("button", { name: "Nechat" }).click();
  await expect(page.locator("li.msg.me").last()).toContainText("Nechat");
  await expect(msg3).not.toHaveClass(/\bask\b/);
  await expect.poll(() => answered(q3)).toBe(true);
  await expect.poll(async () => (await pendingMsg("Nechat"))?.odpoved_na?.id).toBe(q3);
  await noOverflow(page, "zprávy po odpovědích");
});

test("zprávy: přečteno = 👍 na bublině — předtím „odesláno · čeká na Clauda“ (relace neběží: „Claude teď neběží“), naživo, nic neposune", async ({ page, request }) => {
  test.setTimeout(240_000);
  const token = await projectToken();
  const auth = { authorization: `Bearer ${token}` };
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const SHOTS = process.env.E2E_SHOTS;
  const view = `${process.env.E2E_LOOK ?? "klasicky"}-${isPhone(page) ? "telefon" : "pocitac"}`;
  try {
    // the session last checked in two hours ago: not running
    await sql`update projects set heartbeat_at = now() - interval '2 hours' where slug = 'vyletnik'`;
    await login(page);
    await page.goto("/p/vyletnik/zpravy");
    await page.waitForLoadState("networkidle"); // hydrated: a text typed before would be lost to React and never sent
    const field = page.getByLabel("Zpráva pro Clauda");
    await field.fill("Dorazila ti ta zpráva?");
    await page.getByRole("button", { name: "Odeslat" }).click();
    const first = page.locator("li.msg.me", { hasText: "Dorazila ti ta zpráva?" });
    await expect(first.locator(".msg-time")).toContainText("odesláno · Claude teď neběží");
    await expect(first.locator(".msg-ack")).toHaveCount(0);

    // the session runs again: waiting for it
    expect((await request.post("/api/v1/heartbeat", { headers: auth })).ok()).toBe(true);
    await page.reload();
    await expect(first.locator(".msg-time")).toHaveText(/^\d{1,2}:\d{2} · odesláno · čeká na Clauda$/);
    await field.fill("A tahle taky?");
    await page.getByRole("button", { name: "Odeslat" }).click();
    const second = page.locator("li.msg.me", { hasText: "A tahle taky?" });
    await expect(second.locator(".msg-time")).toContainText("odesláno · čeká na Clauda");
    await expect(first.locator(".msg-ack")).toHaveCount(0);
    await expect(second.locator(".msg-ack")).toHaveCount(0);
    await expect(page.locator(".msg-time", { hasText: "přečteno" })).toHaveCount(0);

    // the session reads the first one (/pending, then /seen): the 👍 comes by itself with the poll, nothing below moves
    const pend = (await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; id: string; text?: string }[];
    const id = pend.find((p) => p.type === "msg" && p.text === "Dorazila ti ta zpráva?")!.id;
    await second.scrollIntoViewIfNeeded();
    const before = (await second.boundingBox())!;
    const firstBefore = (await first.boundingBox())!;
    expect((await request.post(`/api/v1/messages/${id}/seen`, { headers: auth })).status()).toBe(200);
    const chip = first.locator(".msg-ack");
    // read: the thumb comes with the list's next question (20 s for a message written a while ago), no "odesláno" any more
    await expect(chip).toBeVisible({ timeout: 35_000 });
    await expect(first.locator(".msg-time")).toHaveText(/^\d{1,2}:\d{2}$/);
    await expect(chip).toHaveText("👍");
    await expect(chip).toHaveAttribute("aria-label", /^Claude přečetl \d{1,2}:\d{2}$/);
    await expect(chip).toHaveAttribute("title", /^Claude přečetl \d{1,2}:\d{2}$/);
    await expect(first.locator(".msg-time")).toHaveText(/^\d{1,2}:\d{2}$/);
    await expect(second.locator(".msg-time")).toContainText("odesláno · čeká na Clauda");
    await expect(second.locator(".msg-ack")).toHaveCount(0);
    expect((await second.boundingBox())!.y).toBeCloseTo(before.y, 0);
    expect((await first.boundingBox())!.height).toBeCloseTo(firstBefore.height, 0);

    // where it sits: on the bubble's lower edge, towards the middle; clear of the time and of the reply button
    const geo = async (li: typeof first) => li.evaluate((el) => {
      const r = (q: string) => { const e = el.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
      const time = el.querySelector(".msg-time")!;
      const rg = document.createRange(); rg.selectNodeContents(time);
      const tb = rg.getBoundingClientRect();
      return { chip: r(".msg-ack"), bubble: r(".bubble"), img: r(".msg-img"), reply: r(".msg-reply"), text: { l: tb.left, r: tb.right, t: tb.top, b: tb.bottom } };
    });
    const g = await geo(first);
    const c = g.chip!, bub = g.bubble!;
    expect(c.t).toBeLessThan(bub.b);
    expect(c.b).toBeGreaterThan(bub.b);
    expect(bub.b - c.t).toBeLessThanOrEqual(10); // only the bubble's bottom padding
    expect(c.l).toBeGreaterThan(bub.l);
    expect(c.r).toBeLessThan(bub.l + (bub.r - bub.l) / 2 + 20); // the half towards the middle
    expect(c.r).toBeLessThanOrEqual(g.text.l);
    if (g.reply) expect(g.reply.r).toBeLessThanOrEqual(c.l);
    expect(await chip.evaluate((e) => getComputedStyle(e).fontSize)).toMatch(/^14(\.5)?px$/);
    await noOverflow(page, "palec");

    // a read message with an image: the chip stays under the picture; a short one is wide enough for chip and time
    const png = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#58a" } }).png().toBuffer();
    const asset = (await (await request.post("/api/v1/assets", { headers: auth, data: png })).json()).asset as string;
    const [{ id: pid }] = await sql`select id::text from projects where slug = 'vyletnik'`;
    const [picRow, okRow] = await sql`insert into items (project_id, kind, title, body, status, done_at, created_by, created_at)
      values (${pid}, 'msg', 'Snímek', ${sql.json({ text: "", obrazky: [{ popis: "", asset }] })}, 'done', now() - interval '1 hour', 'martin', now() - interval '3 minutes'),
             (${pid}, 'msg', 'Ok', ${sql.json({ text: "Ok" })}, 'done', now() - interval '1 hour', 'martin', now() - interval '4 minutes')
      returning id::text`;
    // written minutes ago, not an hour: the page shows the last 50 messages and in a whole run the tests before this
    // one write more than that within the hour (an hour-old pair fell off the page and the test timed out). Marked
    // read an hour ago all the same: the thumb is withheld when Claude's next message came within 45 s of the reading
    // (src/lib/msgread.ts), and other tests' messages of the last minutes would do exactly that
    await page.reload();
    await expect(chip).toBeVisible();
    await expect(chip).not.toHaveClass(/pop/); // read before the list opened: no animation
    const pic = await geo(page.locator(`li.msg[data-mid="${picRow.id}"]`));
    expect(pic.chip!.t).toBeGreaterThanOrEqual(pic.img!.b);
    const ok = await geo(page.locator(`li.msg[data-mid="${okRow.id}"]`));
    expect(ok.chip!.r).toBeLessThanOrEqual(ok.text.l);
    expect(ok.chip!.l).toBeGreaterThan(ok.bubble!.l);
    await noOverflow(page, "palec s obrázkem");

    if (SHOTS) {
      await second.scrollIntoViewIfNeeded();
      await page.mouse.move(2, 2);
      await page.screenshot({ path: `${SHOTS}/palec-${view}.png` });
      await first.screenshot({ path: `${SHOTS}/palec-${view}-detail.png` });
    }

    // written just now: while it waits the list asks every 3 s, so the thumb comes within seconds of the reading
    // (owner 12. 12. 2026: "napíšu zprávu a ty mi dvě minuty neodpovíš ani mi nedáš palec" — it used to take a minute)
    await field.fill("Palec hned?");
    await page.getByRole("button", { name: "Odeslat" }).click();
    const third = page.locator("li.msg.me", { hasText: "Palec hned?" });
    await expect(third.locator(".msg-time")).toContainText("odesláno");
    await expect(third.locator(".msg-ack")).toHaveCount(0);
    const pend3 = (await (await request.get("/api/v1/pending", { headers: auth })).json()).pending as { type: string; id: string; text?: string }[];
    expect((await request.post(`/api/v1/messages/${pend3.find((p) => p.type === "msg" && p.text === "Palec hned?")!.id}/seen`, { headers: auth })).status()).toBe(200);
    await expect(third.locator(".msg-ack")).toBeVisible({ timeout: 8_000 });
    await expect(third.locator(".msg-ack")).toHaveClass(/pop/); // it came while he was looking
    await expect(third.locator(".msg-time")).toHaveText(/^\d{1,2}:\d{2}$/);
    // Claude answers within 45 s of the reading: the answer takes the thumb's place (owner 9. 12. 2026)
    expect((await request.post("/api/v1/messages", { headers: auth, data: { text: "Beru, dělám na tom." } })).ok()).toBe(true);
    await expect(page.locator("li.msg", { hasText: "Beru, dělám na tom." })).toBeVisible({ timeout: 30_000 });
    await expect(third.locator(".msg-ack")).toHaveCount(0);
    await noOverflow(page, "palec hned");
  } finally {
    await sql`delete from items where kind = 'msg' and created_by = 'claude' and body->>'text' = 'Beru, dělám na tom.'`;
    await sql`delete from items where kind = 'msg' and created_by = 'martin' and title in ('Snímek', 'Ok')`;
    await sql.end();
  }
});
