/**
 * Posts for a social network through the session API (kind 'post', migration 034): written with a picture of the
 * project, in the first load with a cut text, whole in the detail, closed by /set; the tab Příspěvky in project tabs
 * and in the database constraint; another project's picture refused.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { getSql } from "../../src/lib/db.ts";
import { createProject, setProjectTabs } from "../../src/lib/data/projects.ts";
import { itemFull, loadDashboard } from "../../src/lib/data/load.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let P: { id: string; token: string };
let Q: { id: string; token: string };
let n = 0;
const call = async (tok: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.71.0.${++n % 250}`, authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const upload = async (tok: string) => {
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#1f6f4a" } }).png().toBuffer();
  const r = await fetch(`${BASE}/api/v1/assets`, { method: "POST", headers: { "x-real-ip": `10.72.0.${++n % 250}`, authorization: `Bearer ${tok}`, "content-type": "application/octet-stream" }, body: new Uint8Array(png) });
  return (await r.json()).asset as string;
};

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "lambda", name: "Projekt Lambda", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  const b = await createProject(sql, { slug: "mu", name: "Projekt Mu", color: "#553322", color2: null, description: "", areas: [], links: [] }, null);
  P = { id: a.project.id, token: a.token };
  Q = { id: b.project.id, token: b.token };
});
after(async () => { await sql.end(); });

test("a post with a picture is written, in the first load with a cut text and whole in the detail", async () => {
  const asset = await upload(P.token);
  const text = `${"Turnaj v sobotu. ".repeat(60)}Konec.`;
  const post = { key: "fb-post-a", kind: "post", title: "Turnaj v sobotu", due: "2026-12-19",
    body: { stav: "naplanovano", sit: "Facebook", text, obrazky: [{ popis: "plakát", asset }], cas: "12:00" } };
  const r = await call(P.token, "PUT", "/items", [post]);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.results[0].action, "created");
  assert.equal((await call(P.token, "PUT", "/items", [post])).json.results[0].action, "unchanged");
  const d = await loadDashboard(sql);
  const it = d.projects.find((p) => p.project.id === P.id)!.items.find((i) => i.kind === "post")!;
  assert.equal(it.body._textCut, true);
  assert.ok(String(it.body.text).length <= 600);
  const full = await itemFull(sql, it.id);
  assert.equal(full.item.body.text, text);
  // published: the link and the numbers
  const out = await call(P.token, "PUT", "/items", [{ ...post, body: { ...post.body, stav: "zverejneno", odkaz: "https://www.facebook.com/x/posts/1", cisla: [{ label: "dosah", value: 1240 }], zmereno: "2026-12-20" } }]);
  assert.equal(out.json.results[0].action, "updated");
});

test("validation: all or nothing; a picture of another project is refused", async () => {
  const foreign = await upload(Q.token);
  const bad = await call(P.token, "PUT", "/items", [
    { key: "p-1", kind: "post", title: "x", body: { stav: "hotovo" } },
    { key: "p-2", kind: "post", title: "x", body: { stav: "navrh", odkaz: "http://facebook.com/x" } },
  ]);
  assert.equal(bad.status, 400);
  assert.deepEqual((bad.json.error.details as { path: string }[]).map((x) => x.path).sort(), ["items[0].body.stav", "items[1].body.odkaz"]);
  const other = await call(P.token, "PUT", "/items", [{ key: "p-3", kind: "post", title: "x", body: { stav: "navrh", obrazky: [{ popis: "", asset: foreign }] } }]);
  assert.equal(other.status, 409);
  assert.equal(other.json.error.code, "unknown_asset");
  const [{ c }] = await sql`select count(*)::int as c from items where project_id = ${P.id} and kind = 'post'`;
  assert.equal(c, 1);
});

test("done or dropped by /set; working is not a post's state", async () => {
  assert.equal((await call(P.token, "POST", "/items/fb-post-a/set", { status: "working" })).status, 400);
  assert.equal((await call(P.token, "POST", "/items/fb-post-a/set", { status: "done" })).json.item.status, "done");
});

test("project tabs: Příspěvky can be chosen, in its place; the database knows it", async () => {
  assert.deepEqual(await setProjectTabs(sql, P.id, ["cisla", "prispevky", "zpravy"], null), ["ted", "zpravy", "prispevky", "cisla"]);
  const all = ["ted", "zpravy", "ukoly", "jira", "prispevky", "plan", "navrhy", "cisla", "terminy", "stav", "zaznam"];
  await sql`update projects set tabs = ${all} where id = ${P.id}`;
  await assert.rejects(sql`update projects set tabs = array['ted', 'facebook'] where id = ${P.id}`);
  await sql`update projects set tabs = null where id = ${P.id}`;
});
