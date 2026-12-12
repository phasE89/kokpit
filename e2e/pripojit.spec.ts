/**
 * Připojit projekt ze složky: `kokpit.py connect` in a folder prints a link and a code, the owner opens the link,
 * sees the same code and taps Přidat projekt; the client finishes by itself with a private file whose token works.
 */
import { expect, test, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PW = process.env.E2E_PASSWORD as string;
const BASE = process.env.E2E_BASE as string;

function client(home: string, cwd: string, args: string[]) {
  const p = spawn("python3", ["-I", resolve("client/kokpit.py"), ...args], { cwd, env: { ...process.env, HOME: home, KOKPIT_USAGE: "0" } });
  let out = "";
  p.stdout.on("data", (d: Buffer) => { out += d.toString("utf8"); });
  p.stderr.on("data", (d: Buffer) => { out += d.toString("utf8"); });
  const done = new Promise<number>((res) => p.on("close", (c) => res(c ?? -1)));
  return { out: () => out, done, kill: () => p.kill() };
}

test("připojit projekt ze složky: odkaz, stejný kód, jedno klepnutí, soubor s tokenem", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "kokpit-e2e-"));
  const folder = join(home, `Moje Hřiště ${test.info().project.name}`);
  mkdirSync(folder);
  const c = client(home, folder, ["connect", BASE]);
  try {
    await expect.poll(() => c.out(), { timeout: 15_000 }).toMatch(/novy-projekt\?pripojit=[A-Za-z0-9_-]{22}/);
    const link = c.out().match(/https?:\/\/\S+\/novy-projekt\?pripojit=[A-Za-z0-9_-]{22}/)?.[0] as string;
    const code = c.out().match(/kód: ([A-Z2-9]{4}-[A-Z2-9]{4})/)?.[1] as string;
    expect(c.out()).not.toMatch(/kk_/); // the token is never printed

    await page.goto("/prihlaseni");
    await page.fill("#heslo", PW);
    await page.click("button[type=submit]");
    await page.waitForURL(/\/$|\/p\//);
    await page.goto(link);
    const card = page.locator(".connect-confirm");
    await expect(card).toContainText(`Přidat projekt „Moje Hřiště ${test.info().project.name}“?`);
    await expect(card.locator(".connect-code")).toHaveText(code);
    // allowing commands from Kokpit is the owner's tick, off unless ticked
    await expect(card.getByRole("checkbox", { name: "Povolovat příkazy tohoto projektu z Kokpitu" })).not.toBeChecked();
    await card.getByRole("button", { name: "Přidat projekt" }).click();
    await expect(page.getByText("Projekt je připojený.")).toBeVisible();

    expect(await c.done).toBe(0);
    expect(c.out()).toMatch(/PŘIPOJENO: projekt „moje-hriste-(telefon|pocitac)“/);
    const slug = `moje-hriste-${test.info().project.name}`;
    const file = join(home, ".kokpit", `${slug}.json`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(home, ".kokpit")).filter((f) => f.startsWith(".pending"))).toEqual([]);
    const cfg = JSON.parse(readFileSync(file, "utf8")) as { url: string; token: string; permits?: boolean };
    expect(cfg.url).toBe(BASE);
    expect(cfg.permits).toBe(false);
    // the client works with it right away, from any folder
    const list = client(home, home, ["-p", slug, "heartbeat"]);
    expect(await list.done).toBe(0);
    await page.getByRole("button", { name: "Otevřít projekt" }).click();
    await expect(page.locator("h1")).toContainText("Moje Hřiště");
    // the link works once: opened again it only says the project is connected
    await page.goto(link);
    await expect(page.locator(".connect-confirm")).toHaveCount(0);
    await expect(page.getByText("Projekt je připojený.")).toBeVisible();
  } finally {
    c.kill();
  }
});

test("připojit: odmítnutá žádost nic nepřidá a klient to řekne", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "kokpit-e2e-"));
  const c = client(home, home, ["connect", BASE, "--name", `Nechci ${test.info().project.name}`]);
  try {
    await expect.poll(() => c.out(), { timeout: 15_000 }).toMatch(/novy-projekt\?pripojit=/);
    const link = c.out().match(/https?:\/\/\S+\/novy-projekt\?pripojit=[A-Za-z0-9_-]{22}/)?.[0] as string;
    await page.goto("/prihlaseni");
    await page.fill("#heslo", PW);
    await page.click("button[type=submit]");
    await page.waitForURL(/\/$|\/p\//);
    await page.goto(link);
    await page.locator(".connect-confirm").getByRole("button", { name: "Odmítnout" }).click();
    await expect(page.getByText("Odmítnuto — nic se nepřidalo.")).toBeVisible();
    expect(await c.done).toBe(3);
    expect(c.out()).toContain("ODMÍTNUTO");
    expect(readdirSync(join(home, ".kokpit"))).toEqual([]);
    await page.goto("/nastaveni");
    await expect(page.locator("body")).not.toContainText("Nechci");
  } finally {
    c.kill();
  }
});

test("vybrat složku: projekt podle složky, soubor .kokpit.json ve složce, .gitignore, klient ho najde sám", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  const folder = `Výběr ${test.info().project.name}`;
  // the browser's folder dialog cannot be driven: hand the page a real folder handle of the browser's private storage
  await page.addInitScript((name) => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(name, { create: true });
      await dir.getDirectoryHandle(".git", { create: true });
      const gi = await (await dir.getFileHandle(".gitignore", { create: true })).createWritable();
      await gi.write("node_modules");
      await gi.close();
      return dir;
    };
  }, folder);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  await expect(page.getByText("Do .gitignore jsem ho přidal")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("kk_"); // the token is not shown
  const files = await page.evaluate(async (name) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const read = async (f: string) => (await (await dir.getFileHandle(f)).getFile()).text();
    return { cfg: await read(".kokpit.json"), ignore: await read(".gitignore") };
  }, folder);
  expect(files.ignore).toBe("node_modules\n.kokpit.json\n");
  const cfg = JSON.parse(files.cfg) as { url: string; token: string; project: string; permits?: boolean; _: string; navod: string; klient: string };
  expect(cfg.url).toBe(BASE);
  // any agent finds the guide and the client from the file: the note first, both on the Kokpit's own origin
  expect(Object.keys(cfg)[0]).toBe("_");
  expect(cfg._).toContain("Never print, commit or send this file");
  expect(cfg.navod).toBe(`${BASE}/napojeni`);
  expect(cfg.klient).toBe(`${BASE}/kokpit.py`);
  const anon = await fetch(cfg.klient, { redirect: "manual" }); // no cookie
  expect(anon.status).toBe(200);
  expect(await anon.text()).toBe(readFileSync(resolve("client/kokpit.py"), "utf8"));
  expect((await fetch(cfg.navod, { redirect: "manual" })).headers.get("content-type")).toBe("text/markdown; charset=utf-8");
  expect(cfg.permits).toBe(false);
  expect(cfg.project).toBe(`vyber-${test.info().project.name}`);
  expect(cfg.token).toMatch(/^kk_[A-Za-z0-9_-]{43}$/);

  // the same folder on the disk: the client needs no -p, makes the file private, and obeys it only for a known Kokpit
  const home = mkdtempSync(join(tmpdir(), "kokpit-e2e-"));
  const work = join(home, "prace", "hluboko");
  mkdirSync(work, { recursive: true });
  writeFileSync(join(home, "prace", ".kokpit.json"), files.cfg, { mode: 0o644 });
  const stranger = client(home, work, ["heartbeat"]);
  expect(await stranger.done).toBe(2);
  expect(stranger.out()).toContain("nevěří");
  expect(await client(home, work, ["trust", BASE]).done).toBe(0);
  const ok = client(home, work, ["heartbeat"]);
  expect(await ok.done).toBe(0);
  const guide = client(home, work, ["guide"]);
  expect(await guide.done).toBe(0);
  expect(guide.out()).toContain(`${BASE}/napojeni`);
  expect(guide.out()).not.toContain("kk_");
  expect(statSync(join(home, "prace", ".kokpit.json")).mode & 0o777).toBe(0o600);

  // picked again: nothing new is made
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Tahle složka je už připojená k projektu „${folder}“.`)).toBeVisible();
  await page.locator(".folder-drop").getByRole("button", { name: "Otevřít projekt" }).click();
  await expect(page.locator("h1")).toContainText(folder);
  await page.getByRole("button", { name: "Otevřít projekt" }).waitFor({ state: "detached" }).catch(() => {});
  await page.goto("/nastaveni");
  await expect(page.locator(".set-row", { hasText: folder })).toHaveCount(1);
});

test("vybrat složku: zavřený výběr nic nepřidá a chybou není", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => { throw new DOMException("The user aborted a request.", "AbortError"); };
  });
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByRole("button", { name: "Vybrat složku…" })).toBeEnabled();
  await expect(page.locator(".folder-drop [role=alert]")).toHaveCount(0);
});

test("projekt Kokpit: má logo Kokpitu a své karty; složka Kokpitu se připojí k němu, žádný nový projekt", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  await page.goto("/p/kokpit");
  await expect(page.locator("h1")).toContainText("Kokpit");
  if ((page.viewportSize()?.width ?? 0) >= 1024)
    for (const tab of ["Teď", "Zprávy", "Úkoly", "Návrhy", "Stav", "Záznam"]) await expect(page.getByRole("tab", { name: new RegExp(`^${tab}`) })).toBeVisible();
  const folder = `kokpit-repo-${test.info().project.name}`;
  await page.addInitScript((name) => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(name, { create: true });
      const client = await dir.getDirectoryHandle("client", { create: true });
      await (await (await client.getFileHandle("kokpit.py", { create: true })).createWritable()).close();
      const pkg = await (await dir.getFileHandle("package.json", { create: true })).createWritable();
      await pkg.write('{"name": "kokpit"}');
      await pkg.close();
      return dir;
    };
  }, folder);
  await page.goto("/novy-projekt");
  page.once("dialog", (d) => void d.accept()); // the seed's Kokpit is connected already: "connect again?"
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText("Složka Kokpitu je připojená k projektu Kokpit.")).toBeVisible();
  const cfg = JSON.parse(await page.evaluate(async (name) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    return (await (await dir.getFileHandle(".kokpit.json")).getFile()).text();
  }, folder)) as { project: string; token: string };
  expect(cfg.project).toBe("kokpit");
  const me = await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } });
  expect((await me.json()).slug).toBe("kokpit");
  await page.goto("/nastaveni");
  await expect(page.locator(".set-row", { hasText: "kokpit-repo" })).toHaveCount(0);
});

test("projekt Kokpit: ve Zprávách rozjezdové volby doplní začátek věty do pole", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  await page.goto("/p/kokpit/zpravy");
  const starters = page.getByRole("group", { name: "Co chceš na Kokpitu změnit?" });
  await expect(starters).toBeVisible();
  // the seed's Kokpit session checked in 40 minutes ago: the page says nobody is reading right now
  await expect(page.locator(".msgs-note")).toContainText("Claude teď neběží");
  await starters.getByRole("button", { name: "Nový vzhled" }).click();
  const field = page.getByLabel("Zpráva pro Clauda");
  await expect(field).toHaveValue("Udělej mi nový vzhled: ");
  await expect(field).toBeFocused();
  await expect(starters).toHaveCount(0); // gone while the field has text
  await field.fill("");
  await expect(page.getByRole("group", { name: "Co chceš na Kokpitu změnit?" })).toBeVisible();
  // other projects have none
  await page.goto("/p/ukazka/zpravy");
  await expect(page.getByLabel("Zpráva pro Clauda")).toBeVisible();
  await expect(page.getByRole("group", { name: "Co chceš na Kokpitu změnit?" })).toHaveCount(0);
});

test("vybrat složku: když Chrome nedovolí zápis, projekt vznikne a soubor se uloží oknem pro uložení", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  const folder = `bez-zapisu-${test.info().project.name}`;
  await page.addInitScript((name) => {
    const w = window as unknown as Record<string, unknown>;
    w.showDirectoryPicker = async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      // the folder can be read, but writing is refused
      return { kind: "directory", name: dir.name, requestPermission: async () => "denied",
               getFileHandle: (n: string) => dir.getFileHandle(n), getDirectoryHandle: (n: string) => dir.getDirectoryHandle(n) };
    };
    w.showSaveFilePicker = async (o: { suggestedName: string }) =>
      (await (await navigator.storage.getDirectory()).getDirectoryHandle(name)).getFileHandle(o.suggestedName, { create: true });
  }, folder);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await expect(page.getByText(`Vybraná složka: „${folder}“`)).toBeVisible();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je založený — zbývá uložit soubor do složky.`)).toBeVisible();
  await expect(page.locator("body")).not.toContainText("kk_");
  await page.getByRole("button", { name: "Uložit soubor…" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  const cfg = JSON.parse(await page.evaluate(async (name) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    return (await (await dir.getFileHandle(".kokpit.json")).getFile()).text();
  }, folder)) as { project: string; token: string };
  expect(cfg.project).toBe(folder);
  expect((await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } })).status()).toBe(200);
});

test("návrhy: „Nové návrhy“ zadá Claudovi počet, náhledy a směr jako zprávu", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  await page.goto("/p/ukazka/navrhy");
  await page.getByRole("button", { name: "Nové návrhy" }).click();
  const pop = page.getByRole("dialog", { name: "Nové návrhy od Clauda" });
  await pop.getByRole("button", { name: "3", exact: true }).click();
  await pop.getByLabel("Nechat prověřit nezávislými agenty").uncheck();
  await pop.getByLabel("Na co se zaměřit (nepovinné)").fill("rychlejší načítání");
  await pop.getByRole("button", { name: "Zadat Claudovi" }).click();
  await expect(pop.getByText("Zadáno Claudovi.")).toBeVisible();
  await page.goto("/p/ukazka/zpravy");
  await expect(page.locator("li.msg").last()).toContainText("Vymysli nové návrhy pro tenhle projekt (počet: 3) a dej je do Návrhů, každý s náhledem (snímek nebo nákres). Zaměř se na: rychlejší načítání");
});

/** A folder whose `.kokpit.json` writes resolve but never land (Opera on Windows, 9. 12. 2026); the save window works. */
async function stubLosingFolder(page: Page, name: string) {
  await page.addInitScript((name) => {
    const w = window as unknown as Record<string, unknown>;
    w.showDirectoryPicker = async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      const lost = { getFile: async () => new File([], ".kokpit.json"), createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
      return { kind: "directory", name: dir.name, requestPermission: async () => "granted",
               getFileHandle: async (n: string, o?: { create?: boolean }) => {
                 if (n !== ".kokpit.json") return dir.getFileHandle(n, o);
                 if (o?.create) return lost;
                 throw new DOMException("A requested file or directory could not be found.", "NotFoundError");
               },
               getDirectoryHandle: (n: string) => dir.getDirectoryHandle(n) };
    };
    w.showSaveFilePicker = async (o: { suggestedName: string }) =>
      (await (await navigator.storage.getDirectory()).getDirectoryHandle(name)).getFileHandle(o.suggestedName, { create: true });
  }, name);
}

test("vybrat složku: prohlížeč hlásí zápis, ale soubor ve složce není → žádné „přidaný“, okno pro uložení", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  const folder = `ztraceny-${test.info().project.name}`;
  await stubLosingFolder(page, folder);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je založený — zbývá uložit soubor do složky.`)).toBeVisible();
  await expect(page.getByText("Prohlížeč soubor do složky nezapsal, i když hlásil, že ano.")).toBeVisible();
  await expect(page.locator(".err-tech")).toContainText("NotWritten");
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("kk_");
  // the save window writes it (and is read back too)
  await page.getByRole("button", { name: "Uložit soubor…" }).click();
  await expect(page.getByText(`Projekt „${folder}“ je přidaný.`)).toBeVisible();
  const cfg = JSON.parse(await page.evaluate(async (name) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    return (await (await dir.getFileHandle(".kokpit.json")).getFile()).text();
  }, folder)) as { token: string; navod: string };
  expect(cfg.navod).toBe(`${BASE}/napojeni`);
  expect((await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } })).status()).toBe(200);
});

test("připojit: složka přidaná v Kokpitu, jejíž soubor se nezapsal — potvrzení nabídne ten projekt, druhý nevznikne", async ({ page }) => {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$|\/p\//);
  const name = `Dvojce ${test.info().project.name}`;
  await stubLosingFolder(page, name);
  await page.goto("/novy-projekt");
  await page.getByRole("button", { name: "Vybrat složku…" }).click();
  await page.getByRole("button", { name: "Připojit složku" }).click();
  await expect(page.getByText(`Projekt „${name}“ je založený — zbývá uložit soubor do složky.`)).toBeVisible();
  // the owner gives up on the file; the agent in the folder finds none and connects with the owner's yes
  const home = mkdtempSync(join(tmpdir(), "kokpit-e2e-"));
  const folder = join(home, name);
  mkdirSync(folder);
  const c = client(home, folder, ["connect", BASE]);
  try {
    await expect.poll(() => c.out(), { timeout: 15_000 }).toMatch(/novy-projekt\?pripojit=[A-Za-z0-9_-]{22}/);
    const link = c.out().match(/https?:\/\/\S+\/novy-projekt\?pripojit=[A-Za-z0-9_-]{22}/)?.[0] as string;
    await page.goto(link);
    const card = page.locator(".connect-confirm");
    await expect(card).toContainText("soubor .kokpit.json se do ní nezapsal");
    const attach = card.getByRole("button", { name: new RegExp(`^Připojit k projektu „${name}“ \\(přidaný (právě\\steď|před\\s\\d+\\smin), ještě nenapojený\\)$`) });
    await expect(attach).toBeVisible();
    await expect(card.getByRole("button", { name: "Přidat nový projekt" })).toBeVisible();
    await page.screenshot({ path: `${process.env.E2E_SHOTS ?? "test-results"}/pripojit-k-${test.info().project.name}-${process.env.E2E_LOOK ?? "klasicky"}.png`, fullPage: false });
    await attach.click();
    await expect(page.getByText("Projekt je připojený.")).toBeVisible();
    expect(await c.done).toBe(0);
    const slug = `dvojce-${test.info().project.name}`;
    expect(c.out()).toContain(`„${slug}“`);
    const cfg = JSON.parse(readFileSync(join(home, ".kokpit", `${slug}.json`), "utf8")) as { token: string; navod: string; klient: string };
    expect([cfg.navod, cfg.klient]).toEqual([`${BASE}/napojeni`, `${BASE}/kokpit.py`]);
    expect(((await (await page.request.get("/api/v1/project", { headers: { authorization: `Bearer ${cfg.token}` } })).json()) as { slug: string }).slug).toBe(slug);
    await page.goto("/nastaveni");
    await expect(page.locator(".set-row", { hasText: name })).toHaveCount(1);
  } finally {
    c.kill();
  }
});
