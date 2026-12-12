/** settings.appearance (migration 014): merged changes, refused values, the manifest follows the icon, icons are public. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { getAppearance, setAppearance } from "../../src/lib/data/appearance.ts";
import { KokpitError } from "../../src/lib/errors.ts";
import { createProject, finishSetup, setProjectTabs } from "../../src/lib/data/projects.ts";
import { COOKIE, signSession } from "../../src/lib/auth/session.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
after(async () => { await sql`update settings set appearance = null where id = 1`; await sql.end(); });

test("appearance: a change merges into the stored value; unknown values refused; nothing stored = empty", async () => {
  await sql`update settings set appearance = null where id = 1`;
  assert.deepEqual(await getAppearance(sql), {});
  assert.deepEqual(await setAppearance(sql, { theme: "dark" }, null), { theme: "dark" });
  assert.deepEqual(await setAppearance(sql, { look: "klubovna" }, null), { theme: "dark", look: "klubovna" });
  assert.deepEqual(await setAppearance(sql, { icon: "drevo", theme: "system" }, null), { theme: "system", look: "klubovna", icon: "drevo" });
  for (const bad of [{ theme: "sepia" }, { icon: "zlata" }, { x: 1 }, "dark"])
    await assert.rejects(setAppearance(sql, bad, null), (e: unknown) => e instanceof KokpitError && e.status === 400);
  assert.deepEqual(await getAppearance(sql), { theme: "system", look: "klubovna", icon: "drevo" });
  await assert.rejects(sql`update settings set appearance = '"text"'::jsonb where id = 1`, /check/);
});

test("the manifest and the page head follow the icon; icon files and the manifest are public, other files are not", async () => {
  await sql`update settings set appearance = '{"icon":"kobalt"}'::jsonb where id = 1`;
  const m = await (await fetch(`${BASE}/manifest.webmanifest`)).json() as { icons: { src: string }[]; background_color: string };
  assert.deepEqual(m.icons.map((i) => i.src), ["/ikony/kobalt-192.png", "/ikony/kobalt-512.png", "/ikony/kobalt-512.png"]);
  assert.equal(m.background_color, "#212c70");
  const login = await (await fetch(`${BASE}/prihlaseni`)).text();
  assert.match(login, /rel="apple-touch-icon" href="\/ikony\/kobalt-180\.png"/);
  for (const f of ["/ikony/kobalt-180.png", "/ikony/navy-512.png", "/ikony/drevo-192.png"]) {
    const r = await fetch(`${BASE}${f}`, { redirect: "manual" });
    assert.equal(r.status, 200, f);
    assert.match(r.headers.get("content-type") ?? "", /image\/png/);
  }
  for (const f of ["/ikony/zlata-180.png", "/ikony/navy-64.png", "/ikony/../nastaveni"]) {
    const r = await fetch(`${BASE}${f}`, { redirect: "manual" });
    assert.notEqual(r.status, 200, f);
  }
  await sql`update settings set appearance = null where id = 1`;
  const m2 = await (await fetch(`${BASE}/manifest.webmanifest`)).json() as { icons: { src: string }[] };
  assert.equal(m2.icons[0].src, "/ikony/navy-192.png");
});

test("left menu: name and row targets kept with the account, checked against the tabs, rendered per project with fallback", async () => {
  await sql`update settings set appearance = null where id = 1`;
  await sql`delete from projects`;
  const mk = async (slug: string) => (await createProject(sql, { slug, name: `Menu ${slug}`, color: "#224466", color2: null, description: "", areas: [], links: [] }, null)).project.id;
  const all = await mk("menu-a");
  const noMsgs = await mk("menu-b");
  await mk("menu-c"); // stays in its first setup: both targets open Teď (the setup panel)
  await finishSetup(sql, all, "martin", "martin");
  await finishSetup(sql, noMsgs, "martin", "martin");
  await setProjectTabs(sql, noMsgs, ["ted", "ukoly"], null);
  const [s] = await sql`select session_epoch from settings`;
  const cookie = `${COOKIE}=${await signSession(process.env.KOKPIT_SESSION_SECRET as string, process.env.KOKPIT_PASSWORD_HASH, Number(s.session_epoch))}`;
  const rail = async () => {
    const html = await (await fetch(`${BASE}/nastaveni`, { headers: { cookie } })).text();
    const row = [...html.matchAll(/<a href="([^"]+)" class="proj-link"/g)].map((m) => m[1]);
    const name = [...html.matchAll(/<a href="([^"]+)" class="proj-name grow"/g)].map((m) => m[1]);
    return { row, name };
  };
  // defaults: name → Teď, row → Zprávy; a project without Zprávy falls back to its first tab (Teď)
  assert.deepEqual(await rail(), { row: ["/p/menu-a/zpravy", "/p/menu-b", "/p/menu-c"], name: ["/p/menu-a", "/p/menu-b", "/p/menu-c"] });
  // a choice merges into the appearance and survives a new read (another device sees the same)
  assert.deepEqual(await setAppearance(sql, { look: "klubovna" }, null), { look: "klubovna" });
  assert.deepEqual(await setAppearance(sql, { menuName: "ukoly", menuRow: "ted" }, null), { look: "klubovna", menuName: "ukoly", menuRow: "ted" });
  assert.deepEqual(await getAppearance(sql), { look: "klubovna", menuName: "ukoly", menuRow: "ted" });
  assert.deepEqual(await rail(), { row: ["/p/menu-a", "/p/menu-b", "/p/menu-c"], name: ["/p/menu-a/ukoly", "/p/menu-b/ukoly", "/p/menu-c"] });
  // only known tabs; nothing changes on a refusal
  for (const bad of [{ menuName: "x" }, { menuRow: "../nastaveni" }, { menuName: 5 }, { menuRow: null }, { menuName: "ted", extra: 1 }])
    await assert.rejects(setAppearance(sql, bad, null), (e: unknown) => e instanceof KokpitError && e.status === 400, JSON.stringify(bad));
  assert.deepEqual(await getAppearance(sql), { look: "klubovna", menuName: "ukoly", menuRow: "ted" });
  // an unknown stored value (e.g. a tab removed later) is dropped on reading: the defaults apply
  await sql`update settings set appearance = '{"menuName":"stary","menuRow":"zpravy"}'::jsonb where id = 1`;
  assert.deepEqual(await getAppearance(sql), { menuRow: "zpravy" });
  assert.deepEqual((await rail()).name, ["/p/menu-a", "/p/menu-b", "/p/menu-c"]);
  await sql`update settings set appearance = null where id = 1`;
  await sql`delete from projects`;
});
