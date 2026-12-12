/**
 * A project's first setup (migration 026): a project the owner adds waits for its session; the session's first heartbeat
 * starts a 30-minute clock; it ends by `setup_done`, by the session's first content (old clients), by the owner's
 * "Zobrazit projekt i tak", or by itself. The session chooses its tabs through `PATCH /api/v1/project` — known names
 * only, its own project only.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { getSql } from "../../src/lib/db.ts";
import { createProject, finishSetup } from "../../src/lib/data/projects.ts";
import { approveConnect, createConnect } from "../../src/lib/data/connect.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";
import { setupOf } from "../../src/lib/model.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
const mk = async (slug: string) => {
  const p = await createProject(sql, { slug, name: `Projekt ${slug}`, color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  return { id: p.project.id, token: p.token };
};

async function call(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": "10.40.0.1", authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const row = async (id: string) => (await sql`select setup_done_at, tabs, now() as now from projects where id = ${id}`)[0];

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
});
after(async () => { await sql.end(); });

test("setup: a project just added waits for its session; existing and own projects are done", async () => {
  const a = await mk("nastav-a");
  assert.equal((await row(a.id)).setup_done_at, null);
  const me = await call(a.token, "GET", "/project");
  assert.equal(me.status, 200);
  assert.equal(me.json.setup, "waiting");
  assert.equal(me.json.logo, false);
  assert.equal(me.json.tabs, null);
  assert.ok(me.json.tabs_all.includes("zpravy"));
  // a project inserted any other way (the seed, Kokpit's own project) counts as done: the column's default
  const [o] = await sql`insert into projects (slug, name, color) values ('stary', 'Starý', '#123456') returning setup_done_at`;
  assert.ok(o.setup_done_at);
  // the page data carries it; the model reads "waiting"
  const d = await loadDashboard(sql);
  const pa = d.projects.find((x) => x.project.id === a.id)!.project;
  assert.equal(pa.setupDoneAt, null);
  assert.equal(setupOf(pa, d.now), "waiting");
  assert.equal(setupOf(d.projects.find((x) => x.project.slug === "stary")!.project, d.now), null);
});

test("setup: a project added through a connect link waits for its session too", async () => {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  const h = (s: string) => createHash("sha256").update(s).digest("hex");
  const req = await createConnect(sql, { name: "Ze složky", token_hash: h(token), poll_hash: h(`${token}x`), token_hint: token.slice(-4) }, "10.40.0.9");
  const { slug } = await approveConnect(sql, req.id, null);
  const [r] = await sql`select setup_done_at from projects where slug = ${slug}`;
  assert.equal(r.setup_done_at, null);
  assert.equal((await call(token, "GET", "/project")).json.setup, "waiting");
});

test("setup: the first heartbeat starts a 30-minute clock (a second one does not move it); setup_done ends it", async () => {
  const b = await mk("nastav-b");
  const hb = await call(b.token, "POST", "/heartbeat");
  assert.equal(hb.status, 200);
  assert.equal(hb.json.setup, "running");
  const r1 = await row(b.id);
  const mins = (Date.parse(r1.setup_done_at) - Date.parse(r1.now)) / 60_000;
  assert.ok(mins > 29 && mins <= 30, `30 minutes after the first heartbeat, not ${mins}`);
  await call(b.token, "POST", "/heartbeat");
  assert.equal((await row(b.id)).setup_done_at, r1.setup_done_at);
  const done = await call(b.token, "PATCH", "/project", { setup_done: true });
  assert.equal(done.status, 200);
  assert.equal(done.json.setup, "done");
  const r2 = await row(b.id);
  assert.ok(Date.parse(r2.setup_done_at) <= Date.parse(r2.now));
  // done is done: again changes nothing, a heartbeat no longer starts a clock
  await call(b.token, "PATCH", "/project", { setup_done: true });
  await call(b.token, "POST", "/heartbeat");
  assert.equal((await row(b.id)).setup_done_at, r2.setup_done_at);
  assert.equal((await call(b.token, "POST", "/heartbeat")).json.setup, "done");
  const [a] = await sql`select actor, detail from audit_log where project_id = ${b.id} and action = 'project.setup_done'`;
  assert.equal(a.actor, "project:nastav-b");
  assert.deepEqual(a.detail, { by: "session" });
});

test("setup: the timeout — a clock that ran out counts as done without anyone writing", async () => {
  const c = await mk("nastav-c");
  await call(c.token, "POST", "/heartbeat");
  await sql`update projects set setup_done_at = now() - interval '1 minute' where id = ${c.id}`;
  assert.equal((await call(c.token, "GET", "/project")).json.setup, "done");
  const d = await loadDashboard(sql);
  assert.equal(setupOf(d.projects.find((x) => x.project.id === c.id)!.project, d.now), null);
});

test("setup: an old client's first content ends it — a tile, a log line, numbers; a message or progress does not", async () => {
  const d = await mk("nastav-d");
  await call(d.token, "POST", "/heartbeat");
  assert.equal((await call(d.token, "POST", "/messages", { text: "Koukám na projekt." })).status, 201);
  assert.equal((await call(d.token, "GET", "/project")).json.setup, "running", "a message is no content of the project");
  const tile = await call(d.token, "PUT", "/items", [{ key: "web", kind: "tile", grp: "Provoz", title: "Web", body: { value: "běží" } }]);
  assert.equal(tile.status, 200);
  assert.equal((await call(d.token, "GET", "/project")).json.setup, "done");
  const [a] = await sql`select detail from audit_log where project_id = ${d.id} and action = 'project.setup_done'`;
  assert.deepEqual(a.detail, { by: "content" });

  const e = await mk("nastav-e");
  assert.equal((await call(e.token, "POST", "/log", { title: "Začátek" })).status, 201);
  assert.equal((await call(e.token, "GET", "/project")).json.setup, "done", "without any heartbeat too");

  const f = await mk("nastav-f");
  const m = await call(f.token, "PUT", "/metrics", { metrics: [{ key: "visits", label: "Návštěvy", value: 3 }] });
  assert.equal(m.status, 200, JSON.stringify(m.json));
  assert.equal((await call(f.token, "GET", "/project")).json.setup, "done");
});

test("setup: the owner's escape ends it at once, audited as the owner", async () => {
  const g = await mk("nastav-g");
  assert.equal(await finishSetup(sql, g.id, "martin", "martin", "10.40.0.2"), true);
  assert.equal((await call(g.token, "GET", "/project")).json.setup, "done");
  assert.equal(await finishSetup(sql, g.id, "martin", "martin", null), false, "a second tap changes nothing");
  const [a] = await sql`select actor, detail, ip from audit_log where project_id = ${g.id} and action = 'project.setup_done'`;
  assert.equal(a.actor, "martin");
  assert.deepEqual(a.detail, { by: "martin" });
  await assert.rejects(finishSetup(sql, "x", "martin", "martin"));
});

test("tabs API: the session sets its own tabs — known names only, Teď always, in Kokpit's order", async () => {
  const h = await mk("tabs-h");
  const ok = await call(h.token, "PATCH", "/project", { tabs: ["stav", "zpravy", "ukoly"] });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.tabs, ["ted", "zpravy", "ukoly", "stav"]);
  assert.deepEqual((await row(h.id)).tabs, ["ted", "zpravy", "ukoly", "stav"]);
  assert.equal(ok.json.setup, "waiting", "tabs alone do not end the setup");
  // unknown names are refused, nothing changes
  const bad = await call(h.token, "PATCH", "/project", { tabs: ["zpravy", "kocka"] });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, "invalid_tabs");
  assert.match(bad.json.error.message, /kocka/);
  assert.equal((await call(h.token, "PATCH", "/project", { tabs: "zpravy" })).status, 400);
  assert.equal((await call(h.token, "PATCH", "/project", { tabs: [1] })).status, 400);
  assert.equal((await call(h.token, "PATCH", "/project", { tabs: ["zpravy"], setup_done: "yes" })).status, 400);
  assert.deepEqual((await row(h.id)).tabs, ["ted", "zpravy", "ukoly", "stav"]);
  // anything else in the body is refused: the token cannot rename or point at another project here
  assert.equal((await call(h.token, "PATCH", "/project", { name: "Jiný" })).status, 400);
  assert.equal((await call(h.token, "PATCH", "/project", {})).status, 400);
  // tabs and done in one request
  const both = await call(h.token, "PATCH", "/project", { tabs: ["zpravy", "plan"], setup_done: true });
  assert.deepEqual(both.json.tabs, ["ted", "zpravy", "plan"]);
  assert.equal(both.json.setup, "done");
  const [a] = await sql`select actor from audit_log where project_id = ${h.id} and action = 'project.tabs' order by at desc limit 1`;
  assert.equal(a.actor, "project:tabs-h");
});

test("tabs API: a token changes only its own project; without a valid token nothing", async () => {
  const i = await mk("tabs-i");
  const j = await mk("tabs-j");
  await call(i.token, "PATCH", "/project", { tabs: ["zpravy"], setup_done: true, project: "tabs-j" }).then((r) => assert.equal(r.status, 400));
  await call(i.token, "PATCH", "/project", { tabs: ["zpravy"], setup_done: true });
  assert.deepEqual((await row(i.id)).tabs, ["ted", "zpravy"]);
  const rj = await row(j.id);
  assert.equal(rj.tabs, null);
  assert.equal(rj.setup_done_at, null);
  const anon = await fetch(`${BASE}/api/v1/project`, { method: "PATCH", headers: { "x-real-ip": "10.40.0.3", "content-type": "application/json" }, body: JSON.stringify({ tabs: ["zpravy"] }) });
  assert.equal(anon.status, 401);
  const forged = await call(`kk_${"x".repeat(43)}`, "PATCH", "/project", { setup_done: true });
  assert.equal(forged.status, 401);
  assert.equal((await row(j.id)).setup_done_at, null);
});
