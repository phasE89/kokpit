/**
 * Connecting a project from its folder (migration 020): the client sends only hashes, nothing exists until the owner
 * confirms; the poll needs the client's secret; a request expires; the confirmed project answers to the client's token.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { getSql } from "../../src/lib/db.ts";
import { approveConnect, getConnect, refuseConnect } from "../../src/lib/data/connect.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const post = (path: string, body: unknown) => fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const fresh = () => {
  const token = `kk_${randomBytes(32).toString("base64url")}`;
  const poll = randomBytes(32).toString("base64url");
  return { token, poll, body: { name: "Můj  projekt", token_hash: sha(token), token_hint: token.slice(-4), poll_hash: sha(poll) } };
};
after(async () => { await sql`delete from projects where slug like 'muj-projekt%'`; await sql`delete from connect_requests`; await sql.end(); });

test("connect: request → nothing until confirmed → the client's token works; poll only with the secret", async () => {
  const c = fresh();
  const made = await post("/api/connect", c.body);
  assert.equal(made.status, 201);
  const { id, code } = await made.json() as { id: string; code: string };
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.match(code, /^[A-Z2-9]{8}$/);
  const auth = { headers: { authorization: `Bearer ${c.token}` } };
  assert.equal((await fetch(`${BASE}/api/v1/project`, auth)).status, 401);
  assert.deepEqual(await (await post("/api/connect/poll", { id, secret: c.poll })).json(), { status: "pending" });
  assert.equal((await post("/api/connect/poll", { id, secret: "x".repeat(43) })).status, 404);
  assert.equal((await post("/api/connect/poll", { id: "A".repeat(22), secret: c.poll })).status, 404);
  // the same token twice is refused
  assert.equal((await post("/api/connect", c.body)).status, 409);

  const req = await getConnect(sql, id);
  assert.equal(req?.name, "Můj projekt");
  const { slug } = await approveConnect(sql, id, null);
  assert.equal(slug, "muj-projekt");
  assert.deepEqual(await approveConnect(sql, id, null), { slug }); // a second tap makes nothing new
  // the owner did not tick "allow this project's commands from Kokpit" (the default): the client stores permits: false
  assert.deepEqual(await (await post("/api/connect/poll", { id, secret: c.poll })).json(), { status: "approved", slug, lang: "cs", permits: false });
  const p = await (await fetch(`${BASE}/api/v1/project`, auth)).json() as { slug: string; name: string };
  assert.deepEqual([p.slug, p.name], ["muj-projekt", "Můj projekt"]);

  // the same folder name again gets its own address
  const d = fresh();
  const second = await (await post("/api/connect", d.body)).json() as { id: string };
  assert.deepEqual(await approveConnect(sql, second.id, null), { slug: "muj-projekt-2" });

  // ticked: the poll answer carries permits: true (only the owner's confirmation sets it; the request cannot)
  const e = fresh();
  const third = await (await post("/api/connect", { ...e.body, permits: true })).json() as { id: string };
  assert.equal(Number((await sql`select count(*)::int as n from connect_requests where id = ${third.id} and permits`)[0].n), 0);
  await approveConnect(sql, third.id, null, true);
  assert.equal((await (await post("/api/connect/poll", { id: third.id, secret: e.poll })).json() as { permits: boolean }).permits, true);
});

test("connect into a project added in Kokpit that no session connected to: its token, no second project", async () => {
  // the folder pick made the project, but its .kokpit.json never reached the folder (Opera, 9. 12. 2026)
  const { createProject } = await import("../../src/lib/data/projects.ts");
  const { project, token: lost } = await createProject(sql, { slug: "muj-projekt-slozka", name: "Můj projekt složka", color: "#4B55C8", color2: null, description: "", areas: [], links: [] }, null);
  const [st] = await sql`select setup_done_at, heartbeat_at from projects where id = ${project.id}`;
  assert.deepEqual([st.setup_done_at, st.heartbeat_at], [null, null]);
  const c = fresh();
  const { id } = await (await post("/api/connect", { ...c.body, name: "Můj projekt složka" })).json() as { id: string };
  const before = Number((await sql`select count(*)::int as n from projects`)[0].n);
  assert.deepEqual(await approveConnect(sql, id, null, false, project.id), { slug: "muj-projekt-slozka" });
  assert.equal(Number((await sql`select count(*)::int as n from projects`)[0].n), before); // nothing new
  assert.deepEqual(await (await post("/api/connect/poll", { id, secret: c.poll })).json(), { status: "approved", slug: "muj-projekt-slozka", lang: "cs", permits: false });
  const auth = (tok: string) => ({ headers: { authorization: `Bearer ${tok}` } });
  assert.equal(((await (await fetch(`${BASE}/api/v1/project`, auth(c.token))).json()) as { slug: string }).slug, "muj-projekt-slozka");
  assert.equal((await fetch(`${BASE}/api/v1/project`, auth(lost))).status, 401); // the token that never reached the folder
  const [a] = await sql`select action from audit_log where project_id = ${project.id} order by at desc, id desc limit 1`;
  assert.equal(a.action, "token.regenerate");

  // once a session has checked in, a request can no longer take the project over
  await fetch(`${BASE}/api/v1/heartbeat`, { method: "POST", ...auth(c.token) });
  const d = fresh();
  const second = await (await post("/api/connect", { ...d.body, name: "Můj projekt složka" })).json() as { id: string };
  await assert.rejects(approveConnect(sql, second.id, null, false, project.id), (e: unknown) => e instanceof KokpitError && e.status === 409 && e.code === "project_connected");
  assert.equal((await getConnect(sql, second.id))?.status, "pending"); // nothing changed, a new project still possible
  // Kokpit's own project, an unknown or malformed id: never
  await assert.rejects(approveConnect(sql, second.id, null, false, "00000000-0000-4000-8000-000000000000"), (e: unknown) => e instanceof KokpitError && e.status === 404);
  await assert.rejects(approveConnect(sql, second.id, null, false, "x' or 1=1"), (e: unknown) => e instanceof KokpitError && e.status === 404);
  assert.equal(((await (await fetch(`${BASE}/api/v1/project`, auth(c.token))).json()) as { slug: string }).slug, "muj-projekt-slozka");
});

test("connect: refused and expired requests make no project; bad input is refused", async () => {
  const c = fresh();
  const { id } = await (await post("/api/connect", c.body)).json() as { id: string };
  await refuseConnect(sql, id);
  assert.deepEqual(await (await post("/api/connect/poll", { id, secret: c.poll })).json(), { status: "refused" });
  await assert.rejects(approveConnect(sql, id, null), (e: unknown) => e instanceof KokpitError && e.status === 404);

  const d = fresh();
  const { id: id2 } = await (await post("/api/connect", d.body)).json() as { id: string };
  await sql`update connect_requests set expires_at = now() - interval '1 minute' where id = ${id2}`;
  assert.equal(await getConnect(sql, id2), null);
  assert.deepEqual(await (await post("/api/connect/poll", { id: id2, secret: d.poll })).json(), { status: "expired" });
  await assert.rejects(approveConnect(sql, id2, null), (e: unknown) => e instanceof KokpitError && e.status === 410);
  assert.equal((await fetch(`${BASE}/api/v1/project`, { headers: { authorization: `Bearer ${d.token}` } })).status, 401);

  for (const bad of [{}, { ...fresh().body, name: "" }, { ...fresh().body, token_hash: "abc" }, { ...fresh().body, poll_hash: fresh().body.token_hash.toUpperCase() }, (() => { const f = fresh().body; return { ...f, poll_hash: f.token_hash }; })()])
    assert.equal((await post("/api/connect", bad)).status, 400);
  // the confirm page and its actions are the owner's: without a session the link shows nothing
  const page = await fetch(`${BASE}/novy-projekt?pripojit=${id2}`, { redirect: "manual" });
  assert.equal(page.status, 303);
});

test("Kokpit's own project: made once, connected from Kokpit's folder (self) instead of a new project, task ticked off", async () => {
  const { ensureSelfProject } = await import("../../src/lib/data/self.ts");
  await sql`delete from projects where is_self`;
  await ensureSelfProject(sql);
  const [p] = await sql`select id, slug, name, tabs, token_hash from projects where is_self`;
  assert.equal(p.name, "Kokpit");
  assert.deepEqual(p.tabs, ["ted", "zpravy", "ukoly", "navrhy", "stav", "zaznam"]);
  assert.equal(p.token_hash, null);
  const [task] = await sql`select status, owner, priority from items where project_id = ${p.id} and key = 'kokpit-pripojit'`;
  assert.deepEqual([task.status, task.owner, task.priority], ["open", "martin", 1]);

  const c = fresh();
  const { id } = await (await post("/api/connect", { ...c.body, name: "Kokpit", self: true })).json() as { id: string };
  assert.equal((await getConnect(sql, id))?.self, true);
  const before = Number((await sql`select count(*)::int as n from projects`)[0].n);
  const { slug } = await approveConnect(sql, id, null);
  assert.equal(slug, p.slug);
  assert.equal(Number((await sql`select count(*)::int as n from projects`)[0].n), before); // nothing new
  const me = await (await fetch(`${BASE}/api/v1/project`, { headers: { authorization: `Bearer ${c.token}` } })).json() as { slug: string };
  assert.equal(me.slug, p.slug);
  const [done] = await sql`select status from items where project_id = ${p.id} and key = 'kokpit-pripojit'`;
  assert.equal(done.status, "done");

  // removed and connected again: back, with the new token; the old one stops working
  await sql`update projects set archived_at = now() where is_self`;
  const d = fresh();
  const again = await (await post("/api/connect", { ...d.body, name: "Kokpit", self: true })).json() as { id: string };
  await approveConnect(sql, again.id, null);
  assert.equal((await sql`select archived_at from projects where is_self`)[0].archived_at, null);
  assert.equal((await fetch(`${BASE}/api/v1/project`, { headers: { authorization: `Bearer ${c.token}` } })).status, 401);
  assert.equal((await fetch(`${BASE}/api/v1/project`, { headers: { authorization: `Bearer ${d.token}` } })).status, 200);
  await sql`delete from projects where is_self`;
});
