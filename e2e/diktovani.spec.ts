/**
 * Dictating a message (22. 12. 2026): where the browser dictates, a microphone stands beside the field; a tap starts
 * listening, what is said appears in the field after what was there, a second tap stops; without the browser's
 * recognition (or in Opera) the button says what to use instead. The browser's recognizer is replaced by a scripted one.
 * E2E_SHOTS=<folder> also saves screenshots.
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
const SHOTS = process.env.E2E_SHOTS;
const LOOK = process.env.E2E_LOOK ?? "klasicky";
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}
/** A recognizer the test drives: `window.__say(text, final)` delivers a result, `__mic` holds its state. */
const fakeRecognizer = () => {
  const w = window as unknown as Record<string, unknown>;
  class Fake {
    lang = ""; continuous = false; interimResults = false;
    onresult: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onend: (() => void) | null = null;
    private results: { isFinal: boolean; 0: { transcript: string } }[] = [];
    start() { w.__mic = { on: true, lang: this.lang }; w.__say = (text: string, final: boolean) => {
      const last = this.results[this.results.length - 1];
      if (last && !last.isFinal) this.results.pop();
      this.results.push({ isFinal: final, 0: { transcript: text } });
      this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
    }; w.__sayRaw = this.raw; }
    // the iPhone's way: the whole list again on every event, entries cumulative, all "final", resultIndex 0
    private raw = (list: string[]) => { this.results = list.map((x) => ({ isFinal: true, 0: { transcript: x } })); this.onresult?.({ resultIndex: 0, results: this.results }); };
    // `__stuck`: stop() never answers (seen on the iPhone) — only abort() ends it
    stop() { if (w.__stuck) { w.__mic = { on: true, stopAsked: true }; return; } w.__mic = { on: false }; this.onend?.(); }
    abort() { w.__mic = { on: false, aborted: true }; this.onend?.(); }
  }
  w.SpeechRecognition = Fake; w.webkitSpeechRecognition = Fake;
};

test("diktování: mikrofon u pole zprávy píše, co se řekne, za to, co tam bylo", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle");
  const field = page.locator(".msg-compose textarea");
  const mic = page.locator(".msg-compose .msg-compose-end .msg-mic-btn");
  await expect(mic).toHaveAttribute("aria-label", "Diktovat");
  await field.fill("Ahoj.");
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => (window as unknown as { __mic: { lang: string } }).__mic.lang)).toBe("cs-CZ");
  const say = (text: string, final: boolean) => page.evaluate(([t, f]) => (window as unknown as { __say: (t: string, f: boolean) => void }).__say(t as string, f as boolean), [text, final] as const);
  await say("přidej do karty", false); // the running sentence shows at once
  await expect(field).toHaveValue("Ahoj. přidej do karty");
  await say("přidej do karty Růst týdenní přehled", true);
  await say("a pošli mi obrázek", false);
  await expect(field).toHaveValue("Ahoj. přidej do karty Růst týdenní přehled a pošli mi obrázek");
  if (SHOTS) await page.locator(".msg-compose").screenshot({ path: `${SHOTS}/diktovani-${LOOK}-${isPhone(page) ? "telefon" : "pocitac"}.png` });
  // the whole row under the field on one line, on a phone too; the microphone right before Odeslat
  const boxes = await page.locator(".msg-compose > button, .msg-compose > .msg-compose-end").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent).map((e) => Math.round(e.getBoundingClientRect().bottom)));
  expect(Math.max(...boxes) - Math.min(...boxes)).toBeLessThan(12);
  await say("a pošli mi obrázek", true);
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  await expect(field).toHaveValue("Ahoj. přidej do karty Růst týdenní přehled a pošli mi obrázek");
  await field.fill(""); // leave no draft behind
});

test("diktování jako na iPhonu: opakované a souhrnné výsledky text nezdvojí; vypnout jde, i když rozpoznávač neodpoví", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await login(page);
  await page.goto("/p/vyletnik/zpravy");
  await page.waitForLoadState("networkidle");
  const field = page.locator(".msg-compose textarea");
  const mic = page.locator(".msg-compose .msg-compose-end .msg-mic-btn");
  await field.fill("Ahoj.");
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  const raw = (list: string[]) => page.evaluate((l) => (window as unknown as { __sayRaw: (l: string[]) => void }).__sayRaw(l), list);
  // the same growing list many times over, as the iPhone sends it
  for (let i = 0; i < 30; i++) await raw(["Dobrý", "Dobrý den", "Dobrý den jak se máš"]);
  await expect(field).toHaveValue("Ahoj. Dobrý den jak se máš");
  // the recognizer does not answer stop(): the button is off at once all the same, and the recognizer is cut off
  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__stuck = true; });
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __mic: { aborted?: boolean } }).__mic.aborted === true), { timeout: 4000 }).toBe(true);
  // a late result of the ended listening changes nothing
  await raw(["Dobrý den jak se máš a ještě něco"]);
  await page.waitForTimeout(400);
  await expect(field).toHaveValue("Ahoj. Dobrý den jak se máš");
  await field.fill("");
});

test("diktování: bez rozpoznávání řeči v prohlížeči (nebo v Opeře) tlačítko řekne, co použít", async ({ browser }) => {
  const none = await browser.newContext();
  await none.addInitScript(() => { const w = window as unknown as Record<string, unknown>; delete w.SpeechRecognition; delete w.webkitSpeechRecognition; });
  const p1 = await none.newPage();
  await login(p1);
  await p1.goto("/p/vyletnik/zpravy");
  await expect(p1.locator(".msg-compose textarea")).toBeVisible();
  await p1.waitForLoadState("networkidle");
  // no recognition: the button stays and says what to use instead
  await p1.locator(".msg-mic-btn").click();
  await expect(p1.locator(".msg-mic-note")).toContainText("Tenhle prohlížeč diktovat neumí");
  // it leaves as soon as he types, and by itself after a few seconds
  await p1.locator(".msg-compose textarea").click();
  await expect(p1.locator(".msg-mic-note")).toHaveCount(0);
  await p1.locator(".msg-mic-btn").click();
  await expect(p1.locator(".msg-mic-note")).toBeVisible();
  await expect(p1.locator(".msg-mic-note")).toHaveCount(0, { timeout: 9000 });
  await none.close();
  const opera = await browser.newContext({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 OPR/124.0.0.0" });
  await opera.addInitScript(fakeRecognizer);
  const p2 = await opera.newPage();
  await login(p2);
  await p2.goto("/p/vyletnik/zpravy");
  await expect(p2.locator(".msg-compose textarea")).toBeVisible();
  await p2.waitForLoadState("networkidle");
  await p2.locator(".msg-mic-btn").click();
  await expect(p2.locator(".msg-mic-note")).toContainText("Tenhle prohlížeč diktovat neumí");
  await expect(p2.locator(".msg-mic-btn")).toHaveAttribute("aria-pressed", "false");
  await opera.close();
});
