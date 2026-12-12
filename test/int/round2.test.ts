/**
 * Integration tests of round 2: logos and thumbnails behind the login (private cache, ETag), new body fields through
 * the API, item detail with its trail, deleting own todos only.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { getSql } from "../../src/lib/db.ts";
import { createProject, setLogo } from "../../src/lib/data/projects.ts";
import { addTodo, deleteTodo } from "../../src/lib/data/board.ts";
import { itemFull, loadDashboard } from "../../src/lib/data/load.ts";
import { COOKIE, signSession } from "../../src/lib/auth/session.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let P: { id: string; token: string };
let cookie = "";

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": "10.30.0.1", authorization: `Bearer ${P.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const p = await createProject(sql, { slug: "delta", name: "Projekt Delta", color: "#224466", color2: null, description: "", areas: [], links: [] }, null);
  P = { id: p.project.id, token: p.token };
  const [s] = await sql`select session_epoch from settings`;
  cookie = `${COOKIE}=${await signSession(process.env.KOKPIT_SESSION_SECRET as string, process.env.KOKPIT_PASSWORD_HASH, Number(s.session_epoch))}`;
});
after(async () => { await sql.end(); });

test("logo: served only to the owner, private cache and ETag, never part of the page data", async () => {
  assert.equal((await fetch(`${BASE}/media/logo/delta`, { headers: { cookie } })).status, 404);
  const png = await sharp({ create: { width: 512, height: 512, channels: 4, background: "#0c2340" } }).png().toBuffer();
  const hash = await setLogo(sql, P.id, png, null);
  const r = await fetch(`${BASE}/media/logo/delta?v=${hash}`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /^image\/(webp|png)$/);
  assert.match(r.headers.get("cache-control") ?? "", /^private/);
  assert.equal(r.headers.get("etag"), `"${hash}"`);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await fetch(`${BASE}/media/logo/delta`, { headers: { cookie, "if-none-match": `"${hash}"` } })).status, 304);
  // without a session: the proxy redirects, no bytes of the logo
  const anon = await fetch(`${BASE}/media/logo/delta`, { redirect: "manual" });
  assert.equal(anon.status, 303);
  assert.ok(!(anon.headers.get("content-type") ?? "").startsWith("image/"));
  // a forged cookie neither
  assert.equal((await fetch(`${BASE}/media/logo/delta`, { redirect: "manual", headers: { cookie: `${COOKIE}=x.y` } })).status, 303);
  // SVG, HTML and renamed files are refused by the processing (same path as upload and scripts/set-logo.ts)
  await assert.rejects(setLogo(sql, P.id, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), null));
  await assert.rejects(setLogo(sql, P.id, Buffer.from("<html><script>1</script></html>"), null));
  // page data carries only the version, not the image
  const d = await loadDashboard(sql);
  const proj = d.projects.find((x) => x.project.id === P.id)!.project;
  assert.equal(proj.logoHash, hash);
  assert.ok(!JSON.stringify(d).includes("logo\":{"));
  assert.equal(await setLogo(sql, P.id, null, null), null);
  assert.equal((await fetch(`${BASE}/media/logo/delta`, { headers: { cookie } })).status, 404);
});

test("decision image thumbnails: owner only, small WebP", async () => {
  const img = (await sharp({ create: { width: 200, height: 200, channels: 3, background: "#e79d20" } }).jpeg().toBuffer()).toString("base64");
  assert.equal((await call("PUT", "/items", [{ key: "z", kind: "decision", title: "Znak", body: { obrazky: [{ popis: "znak", src: `data:image/jpeg;base64,${img}` }], options: [{ id: "a", label: "A" }] } }])).status, 200);
  const [row] = await sql`select id from items where key = 'z'`;
  const r = await fetch(`${BASE}/media/item/${row.id}/0?w=96`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/webp");
  const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [96, 96]);
  assert.equal((await fetch(`${BASE}/media/item/${row.id}/0?w=1000`, { headers: { cookie } })).status, 404);
  assert.equal((await fetch(`${BASE}/media/item/${row.id}/1?w=96`, { headers: { cookie } })).status, 404);
  assert.equal((await fetch(`${BASE}/media/item/${row.id}/0?w=96`, { redirect: "manual" })).status, 303);
});

test("new fields and structured detail through the API; first load stays light", async () => {
  const ev = {
    key: "mail", kind: "event", title: "Odejde mail", due: "2026-12-02",
    body: { cas: "08:32", co: "x".repeat(3000), proc: "Proč", kroky: ["a", "b"], odkaz: { label: "Resend", href: "https://resend.com" }, souvisi: "kontrola",
      detail: { souhrn: [{ label: "Dnes", value: 260 }], serie: [{ label: "CZ", body: [{ den: "2026-11-27", value: 130 }] }], text: "t" } },
  };
  assert.equal((await call("PUT", "/items", [ev])).status, 200);
  const bad = await call("PUT", "/items", [{ ...ev, key: "mail2", body: { odkaz: { label: "x", href: "/\\evil.com" } } }]);
  assert.equal(bad.status, 400);
  const d = await loadDashboard(sql);
  const light = d.projects.find((x) => x.project.id === P.id)!.items.find((i) => i.key === "mail")!;
  assert.equal(light.body.co, undefined);
  assert.equal(light.body.detail, undefined);
  assert.equal(light.body.cas, "08:32");
  const full = await itemFull(sql, light.id);
  assert.equal((full.item.body.co as string).length, 3000);
  assert.deepEqual((full.item.body.detail as { souhrn: unknown[] }).souhrn, [{ label: "Dnes", value: 260 }]);
});

test("delete: own todo yes, a session's todo no; trail comes from the audit", async () => {
  await addTodo(sql, P.id, { title: "Můj úkol", owner: "martin" }, null);
  const [mine] = await sql`select id, key from items where project_id = ${P.id} and title = 'Můj úkol'`;
  await call("PUT", "/items", [{ key: "jeho", kind: "todo", owner: "martin", title: "Úkol od Clauda" }]);
  const [his] = await sql`select id from items where key = 'jeho'`;
  await assert.rejects(deleteTodo(sql, his.id, null), /jen úkol, který jsi zadal ty/);
  const full = await itemFull(sql, mine.id);
  assert.deepEqual(full.trail.map((t) => t.action), ["todo.add"]);
  await deleteTodo(sql, mine.id, null);
  assert.equal((await sql`select 1 from items where id = ${mine.id}`).length, 0);
  assert.equal((await sql`select action from audit_log where item_key = ${mine.key} order by id desc limit 1`)[0].action, "todo.delete");
});
