/**
 * Quiet polls (src/lib/quiet.ts; the browser suite runs with KOKPIT_QUIET=1): an idle watcher's `GET /pending` and
 * heartbeat are answered without the database (`x-kokpit-quiet: 1`), and whatever the owner writes on the page or the
 * session writes through the API is in the very next answer.
 */
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const PW = process.env.E2E_PASSWORD as string;

async function login(page: Page) {
  await page.goto("/prihlaseni");
  await page.fill("#heslo", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/$/);
}

test("klid: nečinný hlídač dostává odpověď bez databáze; zápis majitele i relace je hned v další odpovědi", async ({ page, request }) => {
  test.setTimeout(90_000);
  const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
  // a project of its own (what stays in the server's cache must not reach the other scenarios)
  const slug = `klid-${randomBytes(3).toString("hex")}`;
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  await sql`insert into projects (slug, name, color, description, areas, links, sort, token_hash, token_hint, token_created_at, setup_done_at, heartbeat_at)
    values (${slug}, 'Klid', '#225566', '', '[]'::jsonb, '[]'::jsonb, 900, ${createHash("sha256").update(token).digest("hex")}, ${token.slice(-4)}, now(), now() - interval '1 day', now() - interval '1 hour')`;
  try {
    const auth = { authorization: `Bearer ${token}` };
    type Pend = { type: string; id?: string; text?: string };
    const poll = async () => {
      const r = await request.get("/api/v1/pending", { headers: auth });
      expect(r.status()).toBe(200);
      return { quiet: r.headers()["x-kokpit-quiet"] === "1", text: await r.text() };
    };
    const list = (p: { text: string }) => (JSON.parse(p.text) as { pending: Pend[] }).pending;
    // Every wake is repeated 2.5 s later (src/lib/quiet.ts) and the repeat removes whatever was stored in between —
    // also the wake of the scenario before this one. Where the test goes on to count on a quiet answer, it waits the
    // repeat out first (and asks once: that answer may come from the database again).
    const REPEAT = 2800;
    const settle = async () => { await page.waitForTimeout(REPEAT); await poll(); };

    // the first question reads the database, the next ones repeat its answer
    await page.waitForTimeout(REPEAT);
    const p1 = await poll();
    expect(p1.quiet).toBe(false);
    expect(list(p1)).toEqual([]);
    const p2 = await poll();
    expect(p2.quiet).toBe(true);
    expect(p2.text).toBe(p1.text);
    // a token nobody has gets nothing from the cache
    expect((await request.get("/api/v1/pending", { headers: { authorization: `Bearer kk_${"x".repeat(43)}` } })).status()).toBe(401);

    // the owner writes on the page → the very next question has it
    await login(page);
    await page.goto(`/p/${slug}/zpravy`);
    await page.getByLabel(/^Zpráva pro /).fill("Zpráva z testu klidu.");
    await page.getByRole("button", { name: "Odeslat" }).click();
    await expect(page.getByText("Zpráva z testu klidu.").first()).toBeVisible();
    await expect(page.getByLabel(/^Zpráva pro /)).toHaveValue("");
    const p3 = await poll();
    expect(p3.quiet).toBe(false);
    const msg = list(p3).find((m) => m.type === "msg" && m.text === "Zpráva z testu klidu.");
    expect(msg, "the owner's message is in the first answer after it was sent").toBeTruthy();
    const p4 = await poll();
    expect(p4.quiet).toBe(true);
    expect(p4.text).toBe(p3.text);
    await settle();
    expect((await poll()).text, "the repeated wake changed nothing in the answer").toBe(p3.text);

    // the session marks it read (a write through the API) → the next answer is from the database, without it
    expect((await request.post(`/api/v1/messages/${msg!.id}/seen`, { headers: auth })).status()).toBe(200);
    const p5 = await poll();
    expect(p5.quiet).toBe(false);
    expect(list(p5)).toEqual([]);
    expect((await poll()).quiet).toBe(true);
    await settle();

    // heartbeat: one through the database, the next ones in the cache — for the same agent only
    const beat = async (agent: string) => {
      const r = await request.post("/api/v1/heartbeat", { headers: auth, data: { agent } });
      expect(r.status()).toBe(200);
      return { quiet: r.headers()["x-kokpit-quiet"] === "1", json: (await r.json()) as { heartbeat_at: string; setup: string } };
    };
    const b1 = await beat("Claude");
    expect(b1).toMatchObject({ quiet: false, json: { setup: "done" } });
    const b2 = await beat("Claude");
    expect(b2).toMatchObject({ quiet: true, json: { setup: "done" } });
    expect(Date.parse(b2.json.heartbeat_at)).toBeGreaterThanOrEqual(Date.parse(b1.json.heartbeat_at) - 1000);
    expect((await beat("Codex")).quiet, "another agent is stored by the database").toBe(false);
    expect((await sql`select agent from projects where slug = ${slug}`)[0].agent).toBe("Codex");
    expect((await beat("Codex")).quiet).toBe(true);
    // a heartbeat does not wake the watcher
    expect((await poll()).quiet).toBe(true);

    // the sign of life that stayed in the cache is written down when the owner's page is loaded
    await sql`update projects set heartbeat_at = now() - interval '40 minutes' where slug = ${slug}`;
    expect((await beat("Codex")).quiet).toBe(true);
    expect((await sql`select heartbeat_at > now() - interval '5 minutes' as fresh from projects where slug = ${slug}`)[0].fresh).toBe(false);
    await page.goto(`/p/${slug}/zpravy`);
    await expect(page.getByLabel(/^Zpráva pro /)).toBeVisible();
    expect((await sql`select heartbeat_at > now() - interval '5 minutes' as fresh from projects where slug = ${slug}`)[0].fresh).toBe(true);
    await expect(page.locator(".msgs-note")).toHaveCount(0); // no "… teď neběží" above the field
  } finally {
    await sql`delete from projects where slug = ${slug}`;
    await sql.end();
  }
});
