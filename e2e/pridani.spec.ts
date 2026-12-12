/**
 * Adding a project from a folder (the browser's folder window is stubbed: `window.showDirectoryPicker` hands the page a
 * folder of the browser's private storage) and the project's first setup: an hourglass instead of its mark and one
 * calm panel until its session has set it up (migration 026).
 */
import { expect, test, type Page } from "@playwright/test";

const PW = process.env.E2E_PASSWORD as string;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 1024;

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
}

/** A folder for the stubbed picker: `.git`, a `.gitignore` and, with `logo`, a real PNG logo in `public/`. */
async function stubFolder(page: Page, name: string, opts: { logo?: number[] } = {}) {
  await page.addInitScript(({ name, logo }) => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(name, { create: true });
      await dir.getDirectoryHandle(".git", { create: true });
      if (logo) {
        const pub = await dir.getDirectoryHandle("public", { create: true });
        const w = await (await pub.getFileHandle("logo.png", { create: true })).createWritable();
        await w.write(new Uint8Array(logo));
        await w.close();
      }
      return dir;
    };
  }, { name, logo: opts.logo ?? null });
}

/** A client-side move to Nový projekt (pushState, as the left panel does): the page's next refresh mounts it anew. */
async function goNewInApp(page: Page) {
  await page.goto("/p/ukazka");
  await expect(page.locator("h1")).toContainText("Ukázkový projekt");
  await page.evaluate(() => window.history.pushState(null, "", "/novy-projekt"));
  await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeVisible();
}

const readCfg = (page: Page, name: string) => page.evaluate(async (name) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
  return JSON.parse(await (await (await dir.getFileHandle(".kokpit.json")).getFile()).text()) as { project: string; token: string };
}, name);

test("vybrat složku po přechodu v aplikaci: výběr i výsledek přežijí obnovení stránky, logo ze složky se nahraje", async ({ page }) => {
  await login(page);
  const folder = `Zahrada ${test.info().project.name}`;
  const png = [...(await (await page.request.get("/icon-192.png")).body())];
  await stubFolder(page, folder, { logo: png });
  await goNewInApp(page);
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  await expect(page.locator("main .err")).toHaveCount(0);
  // the sentence for any agent, and what happens when the file never reaches the folder
  await expect(page.getByText("Řekni mu: „Napoj se na Kokpit podle souboru .kokpit.json.“")).toBeVisible();
  await expect(page.getByText("Když agent soubor .kokpit.json ve složce nenajde, řekne ti to")).toBeVisible();
  // no agent is known yet: the program is named for any of them (src/lib/agent.ts)
  await expect(page.getByText("Spusť v té složce Claude Code, Codex nebo jiného agenta, kterého používáš.")).toBeVisible();
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? "test-results"}/pridano-${test.info().project.name}-${process.env.E2E_LOOK ?? "klasicky"}.png`, fullPage: false });
  const cfg = await readCfg(page, folder);
  // the logo found in the folder becomes the project's logo
  await expect.poll(async () => (await (await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } })).json()).logo).toBe(true);
  const me = await (await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } })).json();
  expect(me.setup).toBe("waiting");
  await page.getByRole("button", { name: "Otevřít projekt" }).click();
  await expect(page.locator("h1")).toContainText("Zahrada");
});

test("vybrat složku: zavřený výběr není chyba, jen tichá rada hned napoprvé", async ({ page }) => {
  await login(page);
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => { throw new DOMException("The user aborted a request.", "AbortError"); };
  });
  await page.goto("/novy-projekt");
  const pickBtn = page.getByRole("button", { name: "Vybrat složku…" });
  await pickBtn.click();
  await expect(pickBtn).toBeEnabled();
  await expect(page.locator(".folder-drop [role=alert]")).toHaveCount(0);
  await expect(page.locator(".folder-drop .err")).toHaveCount(0);
  const hint = page.locator(".folder-drop .pick-hint");
  await expect(hint).toContainText("přetáhni ji sem");
  await expect(hint.locator(".err-tech")).toHaveText("AbortError");
  await expect(page.locator(".folder-drop [role=alert]")).toHaveCount(0);
});

for (const [name, msg] of [["SecurityError", "Must be handling a user gesture to show a file picker."], ["NotAllowedError", "File picker already active."], ["TypeError", "Failed to execute 'showDirectoryPicker' on 'Window'"]] as const) {
  test(`vybrat složku: ${name} → věta, technický název a cesty dál`, async ({ page }) => {
    await login(page);
    await page.addInitScript(([name, msg]) => {
      (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => { throw name === "TypeError" ? new TypeError(msg) : new DOMException(msg, name); };
    }, [name, msg] as const);
    await page.goto("/novy-projekt");
    await page.getByRole("button", { name: "Vybrat složku…" }).click();
    const alert = page.locator(".folder-drop [role=alert]");
    await expect(alert).toContainText("Okno pro výběr složky se nepodařilo použít");
    await expect(alert).toContainText(/přetáhni/i);
    await expect(alert.locator(".err-tech")).toContainText(`${name}: ${msg}`);
    // the ways forward stay: the button again, the command in the folder, the manual form
    await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeEnabled();
    await expect(page.getByText("Ze složky projektu")).toBeVisible();
    await expect(page.getByText("Založit ručně")).toBeVisible();
    if (name === "SecurityError") await page.screenshot({ path: `${process.env.E2E_SHOTS ?? "test-results"}/vyber-chyba-${test.info().project.name}-${process.env.E2E_LOOK ?? "klasicky"}.png`, fullPage: false });
  });
}

test("vybrat složku: zápis do složky selže → projekt je, soubor jde uložit oknem nebo ukázat token", async ({ page }) => {
  await login(page);
  const folder = `nezapisu-${test.info().project.name}`;
  await page.addInitScript((name) => {
    const w = window as unknown as Record<string, unknown>;
    w.showDirectoryPicker = async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      // writing is allowed, but the file cannot be written (a locked or synced folder)
      return { kind: "directory", name: dir.name, requestPermission: async () => "granted",
               getFileHandle: async (n: string, o?: { create?: boolean }) => {
                 if (o?.create) return { createWritable: async () => { throw new DOMException("The request is not allowed.", "NoModificationAllowedError"); }, getFile: async () => new File([], n) };
                 return dir.getFileHandle(n);
               },
               getDirectoryHandle: (n: string) => dir.getDirectoryHandle(n) };
    };
    w.showSaveFilePicker = async () => { throw new DOMException("The user aborted a request.", "AbortError"); };
  }, folder);
  await goNewInApp(page);
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je založený — zbývá uložit soubor do složky.`)).toBeVisible();
  await expect(page.locator(".err-tech")).toContainText("NoModificationAllowedError");
  await page.getByRole("button", { name: "Uložit soubor…" }).click();
  await expect(page.locator("main .err[role=alert]")).toContainText("Soubor se neuložil");
  await page.getByRole("button", { name: "Ukázat token" }).click();
  await expect(page.locator(".token-box")).toContainText(/"token": "kk_[A-Za-z0-9_-]{43}"/);
});

test("nový projekt: přesýpací hodiny a jeden panel, dokud ho relace nenastaví; Zprávy jdou; pak normální projekt", async ({ page }) => {
  await login(page);
  const folder = `Hodiny ${test.info().project.name}`;
  await stubFolder(page, folder);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  const cfg = await readCfg(page, folder);
  const auth = { authorization: `Bearer ${cfg.token}` };
  await page.getByRole("button", { name: "Otevřít projekt" }).click();
  await expect(page.locator("h1")).toContainText("Hodiny");
  const panel = page.locator(".setup-panel");
  // nobody has checked in yet: it says plainly whose turn it is (owner 9. 12. 2026: "I waited half an hour")
  await expect(panel).toContainText("Teď je řada na tobě — projekt se sám nenastaví.");
  await expect(panel).toContainText("Napoj se na Kokpit podle souboru .kokpit.json.");
  // no agent has checked in: short words are generic, the instruction names Claude, Codex or another
  await expect(panel).toContainText("Nastaví ho až agent, kterého spustíš v jeho složce.");
  await expect(panel).toContainText("Spusť v té složce Claude Code, Codex nebo jiného agenta, kterého používáš. Řekni mu:");
  await expect(page.locator(".pmark-setup").filter({ visible: true }).first()).toBeVisible();
  // no empty cards: Teď and Zprávy only
  if (isPhone(page)) {
    await expect(page.locator(".bottombar .bb-item")).toHaveCount(2);
  } else {
    await expect(page.getByRole("tab")).toHaveCount(2);
    await expect(page.locator("aside.rail .proj-row", { hasText: folder }).locator(".pmark-setup")).toBeVisible();
  }
  await expect(page.locator(".tiles, .kp-main")).toHaveCount(0);
  await page.screenshot({ path: `${process.env.E2E_SHOTS ?? "test-results"}/nastavuje-${test.info().project.name}-${process.env.E2E_LOOK ?? "klasicky"}.png`, fullPage: false });
  if (isPhone(page)) {
    // the phone's left panel (drawer) shows the hourglass at the project too
    await page.locator(".phead .proj-switch").click();
    await expect(page.locator("aside.rail .proj-row", { hasText: folder }).locator(".pmark-setup")).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.E2E_SHOTS ?? "test-results"}/menu-${test.info().project.name}-${process.env.E2E_LOOK ?? "klasicky"}.png`, fullPage: false });
    await page.keyboard.press("Escape");
    await expect(page.locator("aside.rail[role=dialog]")).toHaveCount(0);
  }
  // Zprávy stay reachable
  await panel.getByRole("button", { name: "Napsat agentovi" }).click();
  await expect(page.getByLabel("Zpráva pro agenta")).toBeVisible();
  await expect(page.getByPlaceholder("Napiš agentovi…")).toBeVisible();
  await expect(page.locator(".msgs-note")).toContainText("Spusť ve složce projektu Claude Code, Codex nebo jiného agenta, kterého používáš. Řekni mu „Napoj se na Kokpit podle souboru .kokpit.json.“");
  // the session checks in — a Codex client says so — sets its tabs and says it is done
  expect((await page.request.post("/api/v1/heartbeat", { headers: auth, data: { agent: "Codex" } })).status()).toBe(200);
  const r = await page.request.patch("/api/v1/project", { headers: auth, data: { tabs: ["zpravy", "ukoly", "stav"] } });
  expect(r.status()).toBe(200);
  expect((await r.json()).setup).toBe("running");
  expect((await (await page.request.patch("/api/v1/project", { headers: auth, data: { setup_done: true } })).json()).setup).toBe("done");
  await page.goto(`/p/${cfg.project}`);
  await expect(page.locator(".setup-panel")).toHaveCount(0);
  await expect(page.locator(".phead .pmark-setup, .tabs-proj .pmark-setup")).toHaveCount(0);
  await expect(page.locator(".phead .pmark-mono, .tabs-proj .pmark-mono").filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator(".phead .sdot, .tabs-proj .sdot").first()).toHaveAttribute("aria-label", /^Codex je u toho · /);
  if (!isPhone(page)) for (const tab of ["Teď", "Zprávy", "Úkoly", "Stav"]) await expect(page.getByRole("tab", { name: new RegExp(`^${tab}`) })).toBeVisible();
  else await expect(page.locator(".bottombar .bb-item")).toHaveCount(4);
});

// --- A new build while a folder is being added; the chosen folder across a reload (owner 9. 12. 2026: "picked the
// folder, confirmed, and nothing happened — the page sort of refreshed") ---

const OTHER = "0000000000ff";
/** `/verze` serves another build (only for the next `times` asks), or the real one again with `null`. */
async function fakeBuild(page: Page, build: string | null, times?: number) {
  await page.unroute("**/verze");
  if (build) await page.route("**/verze", (r) => r.fulfill({ json: { build } }), times ? { times } : undefined);
}
async function setVisibility(page: Page, state: "hidden" | "visible") {
  await page.evaluate((st) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => st });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}
/** A mark that a reload wipes. */
const mark = (page: Page) => page.evaluate(() => { (window as unknown as { __kpMark?: number }).__kpMark = 1; });
const marked = (page: Page) => page.evaluate(() => (window as unknown as { __kpMark?: number }).__kpMark === 1);

test("nová verze při výběru složky: okno stránku zakryje a zavře se → nic se nenačte, jen proužek; složka zůstane", async ({ page }) => {
  await login(page);
  const folder = `Zakryto ${test.info().project.name}`;
  // the browser's window covers the page while the folder is picked (hidden), then closes (visible again)
  await page.addInitScript((name) => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
      const vis = (st: string) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => st });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      vis("hidden");
      await new Promise((r) => setTimeout(r, 300));
      vis("visible");
      return (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    };
  }, folder);
  await page.goto("/novy-projekt");
  await expect(page.locator(".folder-drop")).not.toHaveAttribute("data-unsaved");
  await fakeBuild(page, OTHER);
  await mark(page);
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await expect(page.locator(".folder-drop")).toHaveAttribute("data-unsaved", "");
  await expect(page.locator(".newver")).toBeVisible();
  // away and back with the folder chosen: still the bar, no reload
  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  await page.waitForTimeout(800);
  expect(await marked(page), "nenačte se pod vybranou složkou").toBe(true);
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
});

test("nová verze a Připojit složku: nejdřív se načte nová verze, projekt ještě nevznikne; složka zůstane a připojí se", async ({ page }) => {
  await login(page);
  const folder = `Pozdejsi ${test.info().project.name}`;
  await stubFolder(page, folder);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  // the next ask finds a newer build; after the reload this page is the served build
  await fakeBuild(page, OTHER, 1);
  await mark(page);
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Připojit složku" }).click()]);
  expect(await marked(page)).toBe(false);
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  // one project only: the slug is the folder's own (a project made before the reload would push this one to "-2")
  expect((await readCfg(page, folder)).project).toBe(`pozdejsi-${test.info().project.name}`);
});

test("vybraná složka přežije načtení stránky; Vybrat jinou ji zapomene", async ({ page }) => {
  await login(page);
  const folder = `Prezije ${test.info().project.name}`;
  await stubFolder(page, folder);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await page.reload();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await page.getByRole("button", { name: "Vybrat jinou" }).click();
  await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeVisible();
  await expect(page.getByText("Vybraná složka")).toHaveCount(0);
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.reload();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  // done: nothing comes back after another reload
  await page.reload();
  await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeVisible();
  await expect(page.getByText("Vybraná složka")).toHaveCount(0);
});

test("načtení stránky při otevřeném okně výběru: tichá věta, ať vybere znovu", async ({ page }) => {
  await login(page);
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = () => new Promise(() => { /* the window stays open */ });
  });
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByText("Vyber složku v okně, které se otevřelo…")).toBeVisible();
  await page.reload();
  const hint = page.locator(".folder-drop .pick-hint");
  await expect(hint).toContainText("Stránka se načetla znovu, zatímco bylo otevřené okno pro výběr složky");
  await expect(hint.locator(".err-tech")).toHaveText("reload");
  await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeEnabled();
});

test("projekt z přerušeného pokusu (nikdo se nepřipojil): složka se připojí k němu, druhý nevznikne", async ({ page }) => {
  await login(page);
  const folder = `Preruseny ${test.info().project.name}`;
  await stubFolder(page, folder);
  await page.goto("/novy-projekt");
  await page.waitForLoadState("networkidle"); // hydrated: a fold opened before would be closed again by React
  // the cut-off attempt: the project exists, its folder has no file
  await page.getByText("Založit ručně").click();
  await page.locator("#new-name").fill(folder);
  const slug = await page.locator("#new-slug").inputValue();
  await page.getByRole("button", { name: "Vytvořit projekt" }).click();
  await expect(page.locator(".token-box")).toBeVisible();
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ v Kokpitu už je, ale žádná relace se k němu zatím nepřipojila`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Založit nový projekt" })).toBeVisible();
  await page.getByRole("button", { name: `Připojit k „${folder}“` }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  const cfg = await readCfg(page, folder);
  expect(cfg.project).toBe(slug);
  // the new token in the folder works; nothing named "-2" was made
  expect((await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } })).status()).toBe(200);
});
