/**
 * The lightbox in Zprávy walks through every image of the thread, oldest first: arrows ← → on a computer (and quiet
 * side arrows), a swipe on a phone, dots and "2 / 3"; Esc / × closes, a drag down closes on a phone.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import sharp from "sharp";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 720;
async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

test("obrázky ve Zprávách: listování všemi obrázky vlákna", async ({ page, request }) => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`update projects set token_hash = ${createHash("sha256").update(token).digest("hex")}, token_hint = ${token.slice(-4)} where slug = 'vyletnik'`;
  await sql.end();
  const auth = { authorization: `Bearer ${token}` };
  const up = async (color: string) => (await (await request.post("/api/v1/assets", { headers: auth,
    data: await sharp({ create: { width: 400, height: 300, channels: 3, background: color } }).png().toBuffer() })).json()).asset as string;
  const [a, b, c] = [await up("#c33"), await up("#3c3"), await up("#33c")];
  expect((await request.post("/api/v1/messages", { headers: auth, data: { text: "První snímek.", obrazky: [{ popis: "první", asset: a }] } })).status()).toBe(201);
  expect((await request.post("/api/v1/messages", { headers: auth, data: { text: "Další dva.", obrazky: [{ popis: "druhý", asset: b }, { popis: "třetí", asset: c }] } })).status()).toBe(201);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  // open the second message's first image: 2 / 3 of the thread
  await page.locator("li.msg", { hasText: "Další dva." }).locator(".msg-img").first().click();
  const lb = page.locator("dialog.lightbox[open]");
  await expect(lb.locator(".lb-count")).toHaveText("2 / 3");
  await expect(lb.locator(".lb-dots i")).toHaveCount(3);
  await expect(lb.locator(".lb-cap")).toHaveText("druhý");
  if (!isPhone(page)) {
    await page.keyboard.press("ArrowLeft");
    await expect(lb.locator(".lb-count")).toHaveText("1 / 3");
    await expect(lb.locator(".lb-cap")).toHaveText("první");
    // the side arrows are quiet until the mouse moves
    const next = lb.getByRole("button", { name: "Další obrázek" });
    await page.mouse.move(700, 400); await page.mouse.move(720, 410);
    await expect(lb).toHaveClass(/\bui\b/);
    await next.click();
    await next.click();
    await expect(lb.locator(".lb-count")).toHaveText("3 / 3");
    await page.keyboard.press("Escape");
    await expect(lb).toHaveCount(0);
  } else {
    const cdp = await page.context().newCDPSession(page);
    const drag = async (x0: number, y0: number, x1: number, y1: number) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / 6, y: y0 + ((y1 - y0) * i) / 6 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await drag(320, 400, 80, 405); // swipe left = next
    await expect(lb.locator(".lb-count")).toHaveText("3 / 3");
    await drag(200, 300, 205, 520); // drag down = close
    await expect(lb).toHaveCount(0);
  }
});
