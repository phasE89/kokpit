/**
 * The project's agent (migration 028, src/lib/agent.ts): a project whose client reported Codex says Codex in the right
 * Czech case — the session dot, the note above the field, the field itself; a project never connected names Claude,
 * Codex or another agent in its instruction and the generic "agent" in the field. The seed's projects sent heartbeats
 * before clients reported an agent: they stay Claude.
 */
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

test("agent: Codex v projektu — tečka relace, poznámka nad polem i pole ve správném pádu; seed zůstává Claude", async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  try {
    // the seed's Ukázkový projekt last checked in over three hours ago: not running
    await sql`update projects set agent = 'Codex' where slug = 'ukazka'`;
    await login(page);
    await page.goto("/p/ukazka/zpravy");
    await expect(page.locator(".phead .sdot, .tabs-proj .sdot").first()).toHaveAttribute("aria-label", /^Codex teď neběží · naposledy /);
    await expect(page.locator(".msgs-note")).toContainText("Codex teď neběží (naposledy");
    await expect(page.getByLabel("Zpráva pro Codex")).toBeVisible();
    await expect(page.getByPlaceholder("Napiš Codexu…")).toBeVisible();
    // another project of the seed: still Claude
    await page.goto("/p/vyletnik/zpravy");
    await expect(page.getByPlaceholder("Napiš Claudovi…")).toBeVisible();
    await expect(page.getByLabel("Zpráva pro Clauda")).toBeVisible();
    // a client that could not tell: the generic word
    await sql`update projects set agent = '' where slug = 'ukazka'`;
    await page.goto("/p/ukazka/zpravy");
    await expect(page.getByPlaceholder("Napiš agentovi…")).toBeVisible();
    await expect(page.locator(".msgs-note")).toContainText("Agent teď neběží (naposledy");
  } finally {
    await sql`update projects set agent = null where slug = 'ukazka'`;
    await sql.end();
  }
});

test("agent: projekt, který se nikdy nepřipojil — návod vyjmenuje Clauda, Codex nebo jiného agenta, pole je obecné", async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  const slug = `nikdy-${test.info().project.name}`;
  try {
    await sql`delete from projects where slug = ${slug}`;
    // no token, no heartbeat, no agent; not in its first setup (the column's default)
    await sql`insert into projects (slug, name, color) values (${slug}, ${`Nikdy ${test.info().project.name}`}, '#225566')`;
    await login(page);
    await page.goto(`/p/${slug}/zpravy`);
    await expect(page.locator(".msgs-note")).toContainText(
      "Projekt není připojený — zprávy tu zatím nikdo nečte. Ve složce projektu řekni Claudovi, Codexu nebo jinému agentovi, kterého používáš: „Připoj tenhle projekt ke Kokpitu.“");
    await expect(page.getByPlaceholder("Napiš agentovi…")).toBeVisible();
    await expect(page.getByLabel("Zpráva pro agenta")).toBeVisible();
    // the long words never land in the field
    await expect(page.getByPlaceholder(/kterého používáš/)).toHaveCount(0);
  } finally {
    await sql`delete from projects where slug = ${slug}`;
    await sql.end();
  }
});
