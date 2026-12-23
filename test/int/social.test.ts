/**
 * The social desk through the session API (kinds thread, group, comment, lead; migration 039): written, loaded for the
 * page, changed under the same key, refused when wrong; the five cards in the project's tabs and in the constraint.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject, setProjectTabs } from "../../src/lib/data/projects.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";
import { threads, leads } from "../../src/lib/social.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let P: { id: string; token: string };
let n = 0;
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.73.0.${++n % 250}`, authorization: `Bearer ${P.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "sigma", name: "Projekt Sigma", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  P = { id: a.project.id, token: a.token };
});
after(async () => { await sql.end(); });

test("the four kinds are written, loaded for the page and changed under the same key", async () => {
  const items = [
    { key: "t1", kind: "thread", title: "Trenér z klubu X", body: { stav: "ceka", sit: "Facebook", zpravy: [{ kdo: "oni", kdy: "2026-12-22T14:02:00+01:00", text: "Jde přidat U9?" }] } },
    { key: "g1", kind: "group", title: "Turnaje mládeže", body: { zeme: "CZ", clenu: 18400, prispevky: [{ kdy: "2026-12-21", text: "Zápis je zdarma.", stav: "vyslo", reakce: 23, komentare: 6 }] } },
    { key: "c1", kind: "comment", title: "Krajský svaz", body: { kdy: "2026-12-22", text: "Gratulujeme!", reakce: 7 } },
    { key: "l1", kind: "lead", title: "U11 · soupeř · Brno", body: { stav: "nove", u_nas: false, kdy: "2026-12-22", text: "Hledáme soupeře." } },
  ];
  const r = await call("PUT", "/items", items);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = await loadDashboard(sql);
  const mine = d.projects.find((x) => x.project.id === P.id)!;
  assert.deepEqual(mine.items.map((i) => i.kind).sort(), ["comment", "group", "lead", "thread"]);
  assert.equal(threads(mine.items)[0].msgs[0].text, "Jde přidat U9?");
  // our answer: the whole conversation again under the same key
  const again = await call("PUT", "/items", [{ ...items[0], body: { stav: "odpovezeno", sit: "Facebook", zpravy: [...items[0].body.zpravy!, { kdo: "my", kdy: "2026-12-22T15:00:00+01:00", text: "Ano, přidáme." }] } }]);
  assert.equal(again.status, 200);
  const [row] = await sql`select body, status from items where project_id = ${P.id} and key = 't1'`;
  assert.equal(row.body.stav, "odpovezeno");
  assert.equal(row.body.zpravy.length, 2);
  // a lead dealt with is closed like any item
  const done = await call("POST", "/items/l1/done", { result: "Předáno trenérovi." });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  const d2 = await loadDashboard(sql);
  assert.equal(leads(d2.projects.find((x) => x.project.id === P.id)!.items)[0].key, "l1", "a closed one stays in the card");
});

test("what is refused: a wrong state, a message without a side, http, an unknown field", async () => {
  const r = await call("PUT", "/items", [
    { key: "x1", kind: "thread", title: "x", body: { stav: "nevim", zpravy: [] } },
    { key: "x2", kind: "thread", title: "x", body: { stav: "ceka", zpravy: [{ kdo: "on", kdy: "2026-12-22", text: "a" }] } },
    { key: "x3", kind: "group", title: "x", body: { odkaz: "http://example.com/g" } },
    { key: "x4", kind: "lead", title: "x", body: { stav: "nove", kdy: "2026-12-22", telefon: "x" } },
  ]);
  assert.equal(r.status, 400, JSON.stringify(r.json));
  const [c] = await sql`select count(*)::int as n from items where project_id = ${P.id} and key like 'x%'`;
  assert.equal(c.n, 0);
});

test("the five cards may be chosen as the project's tabs", async () => {
  await setProjectTabs(sql, P.id, ["ted", "zpravy", "prispevky", "fb", "skupiny", "komentare", "poptavky", "rust"], null);
  const [p] = await sql`select tabs from projects where id = ${P.id}`;
  assert.deepEqual(p.tabs, ["ted", "zpravy", "prispevky", "fb", "skupiny", "komentare", "poptavky", "rust"]);
  const r = await call("PATCH", "/project", { tabs: ["ted", "fb", "rust"] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test("a project's colour nobody chose: new projects differ, a logo gives its own colour, the owner's choice stays", async () => {
  const { freeColor, setLogo } = await import("../../src/lib/data/projects.ts");
  const { PROJECT_COLORS } = await import("../../src/lib/projcolor.ts");
  const sharp = (await import("sharp")).default;
  const c1 = await freeColor(sql);
  const a = await createProject(sql, { slug: "tau", name: "Tau", color: c1, color2: null, description: "", areas: [], links: [] }, null);
  const c2 = await freeColor(sql);
  assert.notEqual(c1, c2);
  assert.ok((PROJECT_COLORS as readonly string[]).includes(c2));
  const green = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#2e8b57" } }).png().toBuffer();
  await setLogo(sql, a.project.id, green, null);
  const [p1] = await sql`select color from projects where id = ${a.project.id}`;
  assert.ok(!(PROJECT_COLORS as readonly string[]).includes(p1.color), "took the logo's colour");
  const b = await createProject(sql, { slug: "ypsilon", name: "Ypsilon", color: "#123456", color2: null, description: "", areas: [], links: [] }, null);
  await setLogo(sql, b.project.id, green, null);
  const [p2] = await sql`select color from projects where id = ${b.project.id}`;
  assert.equal(p2.color, "#123456");
});
