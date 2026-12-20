/**
 * Claude Code permission prompts answered from Kokpit (migrations 022, 023): a project token creates, reads and
 * withdraws only its own requests and can never answer one; the owner's answer is taken exactly once; no answer
 * deadline, liveness instead (a request whose hook stopped asking is hidden and unanswerable); the 7-day backstop,
 * withdraw/answer races, the owner's switch, the pending cap, and a push that never carries the command.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createECDH, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { saveSubscription } from "../../src/lib/data/push.ts";
import { answerPermit, listPermits, setRemotePermits } from "../../src/lib/data/permits.ts";

const ece = createRequire(import.meta.url)("http_ece") as { decrypt: (b: Buffer, p: Record<string, unknown>) => Buffer };
const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let B: { id: string; token: string };
const SECRET_CMD = "npm run deploy-tajny-prikaz -- --cil produkce";

const api = (token: string, method: string, path: string, body?: unknown) =>
  fetch(`${BASE}/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const nonce = () => randomBytes(24).toString("base64url");
async function create(token = A.token, extra: Record<string, unknown> = {}) {
  const n = nonce();
  const r = await api(token, "POST", "/permits", { nonce: n, tool: "Bash", kind: "command", summary: SECRET_CMD, ...extra });
  assert.equal(r.status, 201, await r.clone().text());
  const j = await r.json() as { id: string; status: string };
  return { ...j, nonce: n };
}
const read = async (id: string, token = A.token) => {
  const r = await api(token, "GET", `/permits/${id}`);
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};
const statusOf = async (id: string) => String((await sql`select status from permit_requests where id = ${id}`)[0]?.status);

// a fake push service (as in push.test.ts)
const got: Buffer[] = [];
let fake: Server;
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const authSecret = randomBytes(16).toString("base64url");
const decrypt = (b: Buffer) => JSON.parse(ece.decrypt(b, { version: "aes128gcm", privateKey: ecdh, authSecret }).toString("utf8"));

before(async () => {
  fake = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { got.push(Buffer.concat(chunks)); res.statusCode = 201; res.end(); });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", () => r()));
  await sql`delete from projects where slug in ('povol-a', 'povol-b')`;
  await sql`delete from push_subscriptions`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "povol-a", name: "Povol A", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  const b = await createProject(sql, { slug: "povol-b", name: "Povol B", color: "#665522", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
  B = { id: b.project.id, token: b.token };
  await sql`update settings set remote_permits = true`;
});
after(async () => {
  fake.close();
  await sql`delete from push_subscriptions`;
  await sql`delete from projects where slug in ('povol-a', 'povol-b')`;
  await sql`update settings set remote_permits = true`;
  await sql.end();
});
beforeEach(async () => {
  await sql`delete from permit_requests`;
  await sql`delete from rate_buckets`;
});

test("permits: create → pending; the owner allows → GET returns allow once, then consumed without the answer", async () => {
  const p = await create();
  assert.match(p.id, /^[0-9a-f-]{36}$/);
  assert.equal(p.status, "pending");
  assert.deepEqual(Object.keys(p).sort(), ["id", "nonce", "status"]); // no deadline in the answer
  // only a far backstop in the row (7 days), no two-minute limit
  const [row] = await sql`select extract(epoch from expires_at - now())::int as ttl, extract(epoch from now() - seen_at)::int as seen from permit_requests where id = ${p.id}`;
  assert.ok(row.ttl > 6 * 86400 && row.ttl <= 7 * 86400, String(row.ttl));
  assert.ok(row.seen <= 2, String(row.seen));
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "pending", nonce: p.nonce });
  assert.ok((await listPermits(sql)).some((x) => x.id === p.id && x.summary === SECRET_CMD && x.projectId === A.id && x.tool === "Bash"));

  assert.equal(await answerPermit(sql, p.id, "allow", null), true);
  assert.equal(await answerPermit(sql, p.id, "deny", null), false); // answered once
  assert.ok(!(await listPermits(sql)).some((x) => x.id === p.id));
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "answered", nonce: p.nonce, answer: "allow" });
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "consumed", nonce: p.nonce });
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "consumed", nonce: p.nonce });
  // a consumed answer is never withdrawn
  assert.deepEqual(await (await api(A.token, "DELETE", `/permits/${p.id}`)).json(), { id: p.id, status: "consumed" });
  // the log has the tool's name only; the audit has the answer
  const logs = await sql`select title, created_by from items where project_id = ${A.id} and kind = 'log' order by created_at desc limit 1`;
  assert.deepEqual([logs[0].title, logs[0].created_by], ["Povoleno z Kokpitu: Bash", "martin"]);
  const [au] = await sql`select actor, detail from audit_log where action = 'permit.answer' and project_id = ${A.id} order by at desc limit 1`;
  assert.equal(au.actor, "martin");
  assert.ok(!JSON.stringify(au.detail).includes("tajny"));
});

test("permits: deny", async () => {
  const p = await create();
  assert.equal(await answerPermit(sql, p.id, "deny", null), true);
  assert.equal((await read(p.id)).body.answer, "deny");
  assert.equal((await read(p.id)).body.status, "consumed");
  const [l] = await sql`select title from items where project_id = ${A.id} and kind = 'log' order by created_at desc limit 1`;
  assert.equal(l.title, "Zamítnuto z Kokpitu: Bash");
  assert.equal(await answerPermit(sql, p.id, "maybe" as "allow", null), false);
});

test("permits: a prompt kept for the terminal — listed with why, a deny is taken, an allow never", async () => {
  const cmd = "OUT=/tmp/x; rm -f $OUT/*";
  const p = await create(A.token, { summary: cmd, terminal: "rm" });
  assert.deepEqual(Object.keys(p).sort(), ["id", "nonce", "status"]);
  const view = (await listPermits(sql)).find((x) => x.id === p.id);
  assert.deepEqual([view?.terminal, view?.summary, view?.kind], ["rm", cmd, "command"]);
  // an allow is refused: the request goes on waiting, the hook reads "pending"
  assert.equal(await answerPermit(sql, p.id, "allow", null), false);
  assert.equal(await statusOf(p.id), "pending");
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "pending", nonce: p.nonce });
  // … and the table itself would not hold one
  await assert.rejects(sql`update permit_requests set status = 'answered', answer = 'allow', answered_at = now() where id = ${p.id}`);
  assert.equal(await statusOf(p.id), "pending");
  // a deny is taken, once, and logged like any other
  assert.equal(await answerPermit(sql, p.id, "deny", null), true);
  assert.equal(await answerPermit(sql, p.id, "deny", null), false);
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "answered", nonce: p.nonce, answer: "deny" });
  const [l] = await sql`select title from items where project_id = ${A.id} and kind = 'log' order by created_at desc limit 1`;
  assert.equal(l.title, "Zamítnuto z Kokpitu: Bash");
  // nothing may be shown: the summary is "-"
  const q = await create(A.token, { summary: "-", terminal: "secret" });
  assert.deepEqual((await listPermits(sql)).filter((x) => x.id === q.id).map((x) => [x.terminal, x.summary]), [["secret", "-"]]);
  for (const bad of [{ terminal: "secret" }, { terminal: "sensitive", summary: "cat .env" }, { terminal: "nope", summary: "-" }, { terminal: 5 }])
    assert.equal((await api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: SECRET_CMD, ...bad })).status, 400, JSON.stringify(bad));
  // it is withdrawn like any other when its hook ends; an ordinary request has no reason
  assert.deepEqual(await (await api(A.token, "DELETE", `/permits/${q.id}`)).json(), { id: q.id, status: "withdrawn" });
  const o = await create();
  assert.equal((await listPermits(sql)).find((x) => x.id === o.id)?.terminal, null);
});

test("permits: no deadline — an hour-old request whose hook keeps asking stays listed and answerable", async () => {
  const p = await create();
  await sql`update permit_requests set created_at = now() - interval '1 hour', seen_at = now() - interval '30 minutes' where id = ${p.id}`;
  // the hook asks (it was away a while, e.g. the computer slept): it is seen again
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "pending", nonce: p.nonce });
  const [r] = await sql`select extract(epoch from now() - seen_at)::int as ago from permit_requests where id = ${p.id}`;
  assert.ok(r.ago <= 2, String(r.ago));
  const listed = (await listPermits(sql)).find((x) => x.id === p.id);
  assert.ok(listed);
  assert.ok(Date.now() - Date.parse(listed.createdAt) >= 3_590_000);
  assert.equal("expiresAt" in listed, false);
  assert.equal(await answerPermit(sql, p.id, "allow", null), true);
  assert.equal((await read(p.id)).body.answer, "allow");
});

test("permits: liveness — not seen for 45 s = hidden, unanswerable, not counted; the hook asking again brings it back", async () => {
  const p = await create();
  await sql`update permit_requests set seen_at = now() - interval '46 seconds' where id = ${p.id}`;
  assert.ok(!(await listPermits(sql)).some((x) => x.id === p.id));
  assert.equal(await answerPermit(sql, p.id, "allow", null), false);
  assert.equal(await statusOf(p.id), "pending"); // not a state: nothing was answered, nothing is handed out
  // just inside the window it still counts as waiting
  const q = await create();
  await sql`update permit_requests set seen_at = now() - interval '40 seconds' where id = ${q.id}`;
  assert.ok((await listPermits(sql)).some((x) => x.id === q.id));
  // its hook asks again (still waiting): live again, answerable
  assert.equal((await read(p.id)).body.status, "pending");
  assert.ok((await listPermits(sql)).some((x) => x.id === p.id));
  assert.equal(await answerPermit(sql, p.id, "deny", null), true);
  assert.equal((await read(p.id)).body.answer, "deny");
  // an answer given while live is still handed out after the hook was away for a while (it never expired)
  const r = await create();
  assert.equal(await answerPermit(sql, r.id, "allow", null), true);
  await sql`update permit_requests set seen_at = now() - interval '10 minutes' where id = ${r.id}`;
  assert.equal((await read(r.id)).body.answer, "allow");
  // a gone request can still be withdrawn by its hook
  const w = await create();
  await sql`update permit_requests set seen_at = now() - interval '5 minutes' where id = ${w.id}`;
  assert.deepEqual(await (await api(A.token, "DELETE", `/permits/${w.id}`)).json(), { id: w.id, status: "withdrawn" });
  assert.equal((await read(w.id)).body.status, "withdrawn");
  // gone ones do not count towards the cap of 10
  await sql`delete from permit_requests`;
  for (let i = 0; i < 10; i++) await create();
  assert.equal((await api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" })).status, 429);
  await sql`update permit_requests set seen_at = now() - interval '1 minute' where project_id = ${A.id}`;
  await create();
});

test("permits: past expires_at (the 7-day backstop) nothing can be answered or taken", async () => {
  const p = await create();
  await sql`update permit_requests set expires_at = now() - interval '1 second' where id = ${p.id}`;
  assert.equal(await answerPermit(sql, p.id, "allow", null), false);
  assert.deepEqual((await read(p.id)).body, { id: p.id, status: "expired", nonce: p.nonce });
  assert.ok(!(await listPermits(sql)).some((x) => x.id === p.id));
  assert.deepEqual(await (await api(A.token, "DELETE", `/permits/${p.id}`)).json(), { id: p.id, status: "expired" });
  // answered in time, then expired before the hook asked: the answer is never handed out
  const q = await create();
  assert.equal(await answerPermit(sql, q.id, "allow", null), true);
  await sql`update permit_requests set expires_at = now() - interval '1 second' where id = ${q.id}`;
  assert.deepEqual((await read(q.id)).body, { id: q.id, status: "expired", nonce: q.nonce });
  assert.equal(await statusOf(q.id), "answered");
});

test("permits: withdraw and answer in both orders, and at once", async () => {
  // withdraw first: the answer does not take
  const a = await create();
  assert.deepEqual(await (await api(A.token, "DELETE", `/permits/${a.id}`)).json(), { id: a.id, status: "withdrawn" });
  assert.equal(await answerPermit(sql, a.id, "allow", null), false);
  assert.deepEqual((await read(a.id)).body, { id: a.id, status: "withdrawn", nonce: a.nonce });
  // answer first, withdrawn before the hook took it: never handed out
  const b = await create();
  assert.equal(await answerPermit(sql, b.id, "allow", null), true);
  assert.deepEqual(await (await api(A.token, "DELETE", `/permits/${b.id}`)).json(), { id: b.id, status: "withdrawn" });
  assert.deepEqual((await read(b.id)).body, { id: b.id, status: "withdrawn", nonce: b.nonce });
  // at the same moment: whichever wins, the answer never leaves the server
  for (let i = 0; i < 5; i++) {
    const c = await create();
    await Promise.all([answerPermit(sql, c.id, "allow", null), api(A.token, "DELETE", `/permits/${c.id}`)]);
    const r = (await read(c.id)).body;
    assert.equal(r.status, "withdrawn");
    assert.equal(r.answer, undefined);
  }
  // two hooks reading at once: exactly one gets the answer
  const d = await create();
  assert.equal(await answerPermit(sql, d.id, "allow", null), true);
  const both = await Promise.all([read(d.id), read(d.id), read(d.id)]);
  assert.equal(both.filter((x) => x.body.answer === "allow").length, 1);
});

test("permits: the owner's switch off refuses new ones, withdraws what waits and refuses answers", async () => {
  const p = await create();
  const q = await create();
  assert.equal(await answerPermit(sql, q.id, "allow", null), true);
  assert.deepEqual(await setRemotePermits(sql, false, null), { withdrawn: 2 });
  assert.equal(await statusOf(p.id), "withdrawn");
  assert.deepEqual((await read(q.id)).body, { id: q.id, status: "withdrawn", nonce: q.nonce });
  const r = await api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error.code, "permits_off");
  assert.deepEqual(await listPermits(sql), []);
  // a row that slipped in (e.g. created concurrently with the switch) cannot be answered while off
  const [row] = await sql`insert into permit_requests (project_id, nonce, tool, summary, kind) values (${A.id}, ${nonce()}, 'Bash', 'ls', 'command') returning id::text`;
  assert.equal(await answerPermit(sql, String(row.id), "allow", null), false);
  await setRemotePermits(sql, true, null);
  assert.equal((await api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" })).status, 201);
});

test("permits: another project's token sees nothing and withdraws nothing", async () => {
  const p = await create();
  assert.equal((await read(p.id, B.token)).status, 404);
  assert.equal((await api(B.token, "DELETE", `/permits/${p.id}`)).status, 404);
  assert.equal(await statusOf(p.id), "pending");
  assert.equal(await answerPermit(sql, p.id, "allow", null), true);
  assert.equal((await read(p.id, B.token)).status, 404); // B cannot take A's answer either
  assert.equal((await read(p.id)).body.answer, "allow");
  assert.equal((await read("not-a-uuid")).status, 404);
  assert.equal((await read("00000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await fetch(`${BASE}/api/v1/permits/${p.id}`)).status, 401);
});

test("permits: a project token can never answer", async () => {
  const p = await create();
  for (const m of ["PUT", "POST", "PATCH"]) {
    const r = await api(A.token, m, `/permits/${p.id}`, { answer: "allow", status: "answered" });
    assert.equal(r.status, 405, m);
  }
  assert.equal((await api(A.token, "PUT", "/permits", { answer: "allow" })).status, 405);
  // an "answer" smuggled into a new request is refused as an unknown field
  const r = await api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls", answer: "allow", status: "answered" });
  assert.equal(r.status, 400);
  assert.equal(await statusOf(p.id), "pending");
  assert.deepEqual((await read(p.id)).body.status, "pending");
});

test("permits: strict validation", async () => {
  const ok = { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" };
  for (const bad of [
    { ...ok, nonce: "short" }, { ...ok, nonce: "x".repeat(65) }, { ...ok, nonce: "a b".repeat(10) }, { ...ok, nonce: 5 },
    { ...ok, tool: "" }, { ...ok, tool: "x".repeat(81) }, { ...ok, tool: "Bash; rm" }, { ...ok, kind: "shell" },
    { ...ok, summary: "" }, { ...ok, summary: "   " }, { ...ok, summary: "x".repeat(8001) }, { ...ok, summary: "a\u0007b" },
    { ...ok, summary: "a\u202eb" }, { ...ok, summary: "a\u200bb" }, { ...ok, summary: "\u001b[31m" }, [ok], "ls",
  ]) {
    const r = await api(A.token, "POST", "/permits", bad);
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal((await api(A.token, "POST", "/permits", { ...ok, summary: "a\n\tb", tool: "mcp__server__tool" })).status, 201);
  assert.equal((await api(A.token, "POST", "/permits", { ...ok, nonce: nonce(), summary: "x".repeat(8000) })).status, 201);
});

test("permits: at most 10 waiting per project; expired ones do not count", async () => {
  for (let i = 0; i < 10; i++) await create();
  const r = await api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" });
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error.code, "too_many_permits");
  assert.equal((await api(B.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" })).status, 201);
  await sql`update permit_requests set expires_at = now() - interval '1 second' where id in (select id from permit_requests where project_id = ${A.id} limit 1)`;
  await create();
  // concurrent hooks cannot pass the cap together
  await sql`delete from permit_requests`;
  const rs = await Promise.all(Array.from({ length: 14 }, () => api(A.token, "POST", "/permits", { nonce: nonce(), tool: "Bash", kind: "command", summary: "ls" })));
  assert.equal(rs.filter((x) => x.status === 201).length, 10);
  assert.equal(rs.filter((x) => x.status === 429).length, 4);
});

test("permits: the push says only that Claude waits — never the command", async () => {
  await saveSubscription(sql, { endpoint: `http://127.0.0.1:${(fake.address() as { port: number }).port}/push/p`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: authSecret }, label: "Test" }, null);
  await sql`delete from push_throttle`;
  got.length = 0;
  // a project that sent a heartbeat before clients reported their agent: Claude (migration 028)
  await sql`update projects set heartbeat_at = coalesce(heartbeat_at, now()) where slug = 'povol-a'`;
  await create();
  const end = Date.now() + 6000;
  while (!got.length && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  assert.equal(got.length, 1);
  assert.ok(!got[0].toString("latin1").includes("tajny"));
  const n = decrypt(got[0]);
  assert.deepEqual(n, { title: "Povol A: Claude čeká na povolení", url: "/p/povol-a", tag: "povol-a" });
  assert.ok(!JSON.stringify(n).includes("npm"));
  // a prompt only the terminal may allow: the push says where the session waits, and again not the command
  await sql`delete from push_throttle`;
  got.length = 0;
  await create(A.token, { summary: "git push origin tajny-remote", terminal: "local" });
  const end2 = Date.now() + 6000;
  while (!got.length && Date.now() < end2) await new Promise((r) => setTimeout(r, 100));
  assert.equal(got.length, 1);
  assert.deepEqual(decrypt(got[0]), { title: "Povol A: Claude čeká v terminálu", url: "/p/povol-a", tag: "povol-a" });
});
