/**
 * A project's emoji icon and the session's logo (migration 027): `PATCH /api/v1/project {icon}` takes exactly one emoji
 * (its own project only, null clears, audited); `POST /api/v1/project/logo` runs the owner's logo pipeline, but never
 * replaces a logo the owner uploaded (`projects.logo_by`); the owner changes or clears the icon from Nastavení.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { getSql } from "../../src/lib/db.ts";
import { createProject, setIcon, setLogo } from "../../src/lib/data/projects.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
const mk = async (slug: string) => {
  const p = await createProject(sql, { slug, name: `Projekt ${slug}`, color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  return { id: p.project.id, token: p.token };
};
const cp = (...c: number[]) => String.fromCodePoint(...c);

async function call(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": "10.41.0.1", authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
async function upload(token: string, data: Buffer) {
  const r = await fetch(`${BASE}/api/v1/project/logo`, {
    method: "POST", headers: { "x-real-ip": "10.41.0.1", authorization: `Bearer ${token}`, "content-type": "application/octet-stream" },
    body: new Uint8Array(data),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const row = async (id: string) => (await sql`select icon, logo_hash, logo_by from projects where id = ${id}`)[0];
const png = (bg: string, size = 400) => sharp({ create: { width: size, height: size, channels: 4, background: bg } }).png().toBuffer();

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
});
after(async () => { await sql.end(); });

test("icon: the session sets one emoji — a pictograph, a flag, a ZWJ sequence, a keycap; null clears it", async () => {
  const a = await mk("ikona-a");
  assert.equal((await call(a.token, "GET", "/project")).json.icon, null);
  for (const icon of ["🏺", cp(0x1f1e8, 0x1f1ff), cp(0x1f468, 0x200d, 0x1f33e), cp(0x31, 0xfe0f, 0x20e3)]) {
    const r = await call(a.token, "PATCH", "/project", { icon });
    assert.equal(r.status, 200, `${icon}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.icon, icon);
    assert.equal((await row(a.id)).icon, icon);
  }
  // the page data carries it
  const d = await loadDashboard(sql);
  assert.equal(d.projects.find((x) => x.project.id === a.id)!.project.icon, cp(0x31, 0xfe0f, 0x20e3));
  // audited with the session as the actor
  const au = await sql`select actor, detail from audit_log where project_id = ${a.id} and action = 'project.icon' order by id`;
  assert.equal(au.length, 4);
  assert.equal(au[0].actor, "project:ikona-a");
  assert.deepEqual(au[0].detail, { icon: "🏺" });
  // null clears; the setup is not ended by it (an icon is not content)
  const c = await call(a.token, "PATCH", "/project", { icon: null });
  assert.equal(c.status, 200);
  assert.equal(c.json.icon, null);
  assert.equal(c.json.setup, "waiting");
  assert.equal((await row(a.id)).icon, null);
  const [last] = await sql`select detail from audit_log where project_id = ${a.id} and action = 'project.icon' order by id desc limit 1`;
  assert.deepEqual(last.detail, { removed: true });
});

test("icon: anything but one emoji is refused (400 invalid_icon) and nothing changes — tabs in the same request neither", async () => {
  const b = await mk("ikona-b");
  await call(b.token, "PATCH", "/project", { icon: "⚽" });
  const no: unknown[] = ["A", "ab", "🏺🏺", "<b>", "", " ", " ⚽", "⚽ ", "x".repeat(300), "🏺".repeat(20), 7, true, ["🏺"], { e: "🏺" },
    cp(0x1f3fa, 0x0), cp(0x200d)];
  for (const icon of no) {
    const r = await call(b.token, "PATCH", "/project", { icon });
    assert.equal(r.status, 400, JSON.stringify(icon));
    assert.equal(r.json.error.code, "invalid_icon", JSON.stringify(icon));
  }
  const both = await call(b.token, "PATCH", "/project", { tabs: ["zpravy", "ukoly"], icon: "A" });
  assert.equal(both.status, 400);
  const r = await row(b.id);
  assert.equal(r.icon, "⚽");
  assert.equal((await sql`select tabs from projects where id = ${b.id}`)[0].tabs, null, "all checked before anything is written");
  // the database refuses text too (a backstop behind the validation)
  await assert.rejects(sql`update projects set icon = 'Ahoj' where id = ${b.id}`);
  await assert.rejects(sql`update projects set icon = '<b>' where id = ${b.id}`);
  // icon, tabs and setup_done together
  const all = await call(b.token, "PATCH", "/project", { icon: "📈", tabs: ["zpravy", "stav"], setup_done: true });
  assert.equal(all.status, 200);
  assert.equal(all.json.icon, "📈");
  assert.deepEqual(all.json.tabs, ["ted", "zpravy", "stav"]);
  assert.equal(all.json.setup, "done");
  // other fields are still refused
  assert.equal((await call(b.token, "PATCH", "/project", { icon: "📈", name: "Jiný" })).status, 400);
});

test("icon and logo: a token touches only its own project", async () => {
  const c = await mk("ikona-c");
  const d = await mk("ikona-d");
  await call(c.token, "PATCH", "/project", { icon: "🧾" });
  assert.equal((await row(c.id)).icon, "🧾");
  assert.equal((await row(d.id)).icon, null, "the other project is untouched");
  // there is no way to name another project: the body's slug is refused, the token decides
  assert.equal((await call(c.token, "PATCH", "/project", { icon: "🏺", slug: "ikona-d" })).status, 400);
  assert.equal((await row(d.id)).icon, null);
  const up = await upload(c.token, await png("#335577"));
  assert.equal(up.status, 201);
  assert.equal((await row(d.id)).logo_hash, null);
  // no token / a wrong token
  assert.equal((await upload("kk_" + "x".repeat(43), await png("#335577"))).status, 401);
  assert.equal((await fetch(`${BASE}/api/v1/project`, { method: "PATCH", headers: { "x-real-ip": "10.41.0.2", "content-type": "application/json" }, body: JSON.stringify({ icon: "🏺" }) })).status, 401);
});

test("logo by the session: the owner's pipeline (PNG/JPEG/WebP, re-encoded square ≤ 64 kB), never SVG", async () => {
  const e = await mk("logo-e");
  const r = await upload(e.token, await png("#0c2340", 900));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.logo, true);
  assert.equal(r.json.logo_by, "session");
  const x = await row(e.id);
  assert.match(String(x.logo_hash), /^[0-9a-f]{16}$/);
  assert.equal(x.logo_by, "session");
  const [stored] = await sql`select logo, logo_type from projects where id = ${e.id}`;
  assert.ok((stored.logo as Buffer).length <= 64 * 1024);
  const meta = await sharp(stored.logo as Buffer).metadata();
  assert.equal(meta.width, meta.height);
  assert.ok((meta.width ?? 0) <= 256);
  const [au] = await sql`select actor, detail from audit_log where project_id = ${e.id} and action = 'project.logo' order by id desc limit 1`;
  assert.equal(au.actor, "project:logo-e");
  assert.equal(au.detail.by, "session");
  // a session may replace its own logo
  const again = await upload(e.token, await sharp({ create: { width: 300, height: 200, channels: 3, background: "#e79d20" } }).jpeg().toBuffer());
  assert.equal(again.status, 201);
  assert.notEqual((await row(e.id)).logo_hash, x.logo_hash);
  // SVG, HTML, ICO, empty and too large are refused; the logo stays
  const before = (await row(e.id)).logo_hash;
  for (const [body, code] of [
    [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><rect width='9' height='9'/></svg>"), "logo_type"],
    [Buffer.from("<html><script>1</script></html>"), "logo_type"],
    [Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0]), "logo_type"],
    [Buffer.alloc(0), "logo_empty"],
  ] as const) {
    const bad = await upload(e.token, body);
    assert.equal(bad.status, 400, code);
    assert.equal(bad.json.error.code, code);
  }
  const big = await upload(e.token, Buffer.alloc(4 * 1024 * 1024));
  assert.equal(big.status, 413);
  assert.equal((await row(e.id)).logo_hash, before);
});

test("logo: the owner's logo wins — a session cannot replace it; the folder's logo it can; the owner clears both", async () => {
  const f = await mk("logo-f");
  await setLogo(sql, f.id, await png("#aa2233"), null);
  const owner = await row(f.id);
  assert.equal(owner.logo_by, "owner");
  const r = await upload(f.token, await png("#22aa33"));
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "owner_logo");
  assert.equal((await row(f.id)).logo_hash, owner.logo_hash, "the owner's logo is untouched");
  assert.equal((await call(f.token, "GET", "/project")).json.logo_by, "owner");
  // a logo written without logo_by (an older script) counts as the owner's
  await sql`update projects set logo_by = null where id = ${f.id}`;
  assert.equal((await upload(f.token, await png("#22aa33"))).status, 409);
  // the folder's logo (the page found it at pick time) the session may replace
  await setLogo(sql, f.id, await png("#123456"), null, "folder");
  assert.equal((await row(f.id)).logo_by, "folder");
  const s = await upload(f.token, await png("#654321"));
  assert.equal(s.status, 201);
  assert.equal((await row(f.id)).logo_by, "session");
  // the owner uploads over the session's logo: it is the owner's from now on
  await setLogo(sql, f.id, await png("#777777"), null);
  assert.equal((await row(f.id)).logo_by, "owner");
  assert.equal((await upload(f.token, await png("#888888"))).status, 409);
  // the owner removes it: no logo, no source; the session may upload again
  await setLogo(sql, f.id, null, null);
  assert.deepEqual({ ...(await row(f.id)) }, { icon: null, logo_hash: null, logo_by: null });
  assert.equal((await upload(f.token, await png("#999999"))).status, 201);
});

test("icon by the owner (Nastavení): set, replace, clear; the same validation; audited as the owner", async () => {
  const g = await mk("ikona-g");
  await call(g.token, "PATCH", "/project", { icon: "🏺" });
  assert.equal(await setIcon(sql, g.id, "⚽", "10.0.0.1"), "⚽");
  assert.equal((await row(g.id)).icon, "⚽");
  assert.equal((await call(g.token, "GET", "/project")).json.icon, "⚽");
  await assert.rejects(setIcon(sql, g.id, "AB", null), /emoji/);
  await assert.rejects(setIcon(sql, g.id, "<script>", null), /emoji/);
  assert.equal((await row(g.id)).icon, "⚽");
  assert.equal(await setIcon(sql, g.id, null, null), null);
  assert.equal((await row(g.id)).icon, null);
  const au = await sql`select actor, detail from audit_log where project_id = ${g.id} and action = 'project.icon' order by id`;
  assert.deepEqual(au.map((x) => x.actor), ["project:ikona-g", "martin", "martin"]);
  await assert.rejects(setIcon(sql, "00000000-0000-0000-0000-000000000000", "🏺", null), /Projekt tu není/);
});

test("logo uploads per project are limited (20 an hour)", async () => {
  const h = await mk("logo-h");
  await sql`delete from rate_buckets`;
  const img = await png("#334455", 64);
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await upload(h.token, img)).status;
  assert.equal(last, 429);
  await sql`delete from rate_buckets`;
});
