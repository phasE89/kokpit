/**
 * Integration tests against a running production server (scripts/test-int.sh) and its database.
 * Projects are created through the data layer; everything a session does goes over HTTP.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { answerDecision, STALE } from "../../src/lib/data/board.ts";
import { COOKIE, signSession } from "../../src/lib/auth/session.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let B: { id: string; token: string };
let ipN = 0;
const ip = () => `10.9.${Math.floor(++ipN / 250)}.${ipN % 250}`;

async function call(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: { "x-real-ip": ip(), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads arbitrary JSON shapes
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
}
const row = async (projectId: string, key: string) => (await sql`select * from items where project_id = ${projectId} and key = ${key}`)[0];
const decision = (key: string, title = "Rozhodnutí " + key) => ({
  key, kind: "decision", title, body: { dopad: "Proč to spěchá.", options: [{ id: "ano", label: "Ano", tone: "primary" }, { id: "ne", label: "Ne" }] },
});

before(async () => {
  await sql`delete from projects`;
  await sql`delete from login_attempts`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "alfa", name: "Projekt Alfa", color: "#112233", color2: null, description: "", areas: [{ code: "CZ", label: "Česko", flag: "CZ" }], links: [] }, null);
  const b = await createProject(sql, { slug: "beta", name: "Projekt Beta", color: "#445566", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
  B = { id: b.project.id, token: b.token };
});
after(async () => { await sql.end(); });

test("no or wrong token → 401 everywhere, no data", async () => {
  const paths: [string, string, unknown?][] = [["GET", "/items"], ["PUT", "/items", []], ["GET", "/pending"], ["POST", "/items/x/claim", {}], ["POST", "/items/x/done", {}],
    ["POST", "/items/x/set", {}], ["POST", "/log", { title: "x" }], ["POST", "/heartbeat"], ["PUT", "/metrics", {}], ["GET", "/project"]];
  for (const [m, p, b] of paths) {
    for (const tok of [null, "kk_" + "x".repeat(43), "Bearer", A.token.slice(0, -1) + (A.token.endsWith("A") ? "B" : "A")]) {
      const r = await call(m, p, tok, b);
      assert.equal(r.status, 401, `${m} ${p} ${tok}`);
      assert.equal(r.json.error.code, "unauthorized");
      assert.ok(!r.text.includes("Alfa"));
    }
  }
  assert.equal((await call("GET", "/nic", A.token)).status, 404);
});

test("unauthenticated guessing is rate-limited per IP", async () => {
  const headers = { "x-real-ip": "10.66.66.66" };
  let last = 0;
  for (let i = 0; i < 22; i++) last = (await call("GET", "/pending", "kk_" + "y".repeat(43), undefined, headers)).status;
  assert.equal(last, 429);
});

test("token of project A never sees or changes project B", async () => {
  const put = await call("PUT", "/items", B.token, { items: [decision("spolecny"), { key: "b-tile", kind: "tile", title: "B dlaždice", body: { value: "ok" } }] });
  assert.equal(put.status, 200, put.text);
  const listA = await call("GET", "/items", A.token);
  assert.equal(listA.status, 200);
  assert.equal(listA.json.items.length, 0);
  // same key from A creates A's own item, B's is untouched
  const putA = await call("PUT", "/items", A.token, [decision("spolecny", "Jiné znění A")]);
  assert.equal(putA.json.results[0].action, "created");
  assert.equal((await row(B.id, "spolecny")).title, "Rozhodnutí spolecny");
  for (const [m, p, b] of [["POST", "/items/b-tile/set", { title: "hack" }], ["POST", "/items/b-tile/done", { result: "x" }], ["POST", "/items/b-tile/claim", { answered_at: new Date().toISOString() }]] as const) {
    const r = await call(m, p, A.token, b);
    assert.equal(r.status, 404, `${p} ${r.text}`);
  }
  const t = await row(B.id, "b-tile");
  assert.equal(t.title, "B dlaždice");
  assert.equal(t.status, "open");
  assert.equal((await call("GET", "/project", A.token)).json.slug, "alfa");
});

test("validation: 400 with field paths and nothing written", async () => {
  const big = `data:image/png;base64,${Buffer.alloc(41 * 1024).toString("base64")}`;
  const r = await call("PUT", "/items", A.token, [
    { key: "ok-1", kind: "todo", owner: "claude", title: "Platná" },
    { key: "bad img", kind: "decision", title: "x", body: { obrazky: [{ src: big }], options: [{ id: " ano ", label: "A" }] } },
    { key: "t", kind: "tile", title: "x", body: { href: "/\\evil.com" } },
    { key: "w", kind: "todo", title: "x", area: "SK", owner: "martin" },
  ]);
  assert.equal(r.status, 400);
  const paths = r.json.error.details.map((d: { path: string }) => d.path);
  for (const p of ["items[1].key", "items[1].body.obrazky[0]", "items[1].body.options[0].id", "items[2].body.href", "items[3].area"]) assert.ok(paths.includes(p), p);
  assert.equal(await row(A.id, "ok-1"), undefined);
  assert.equal((await call("PUT", "/items", A.token, "{")).status, 400);
  assert.equal((await call("PUT", "/items", A.token, [{ key: "nt", kind: "todo", title: "bez vlastníka" }])).status, 409);
});

test("claim gives back what the owner approved: what the options start and the exact wording", async () => {
  const body = {
    dopad: "Zákazník čeká na odpověď.", co: "Pošli = odešlu e-mail níže zákazníkovi. Nech být = nic neodejde.",
    text: "Dobrý den,\nobjednávku odešleme v pondělí.\nS pozdravem", options: [{ id: "posli", label: "Pošli" }, { id: "nech", label: "Nech být" }],
  };
  assert.equal((await call("PUT", "/items", A.token, [{ key: "d-text", kind: "decision", title: "Odpověď zákazníkovi", body }])).status, 200);
  const r = await row(A.id, "d-text");
  const seen = (await sql`select updated_at from items where id = ${r.id}`)[0].updated_at as string;
  await answerDecision(sql, r.id, "posli", null, seen, null);
  const p = (await call("GET", "/pending", A.token)).json.pending.find((x: { key: string }) => x.key === "d-text");
  // a session that never saw the decision being written (a new one) has all it needs in the claim
  const c = await call("POST", "/items/d-text/claim", A.token, { answered_at: p.answered_at });
  assert.equal(c.status, 200);
  assert.deepEqual([c.json.answer, c.json.answer_label, c.json.co, c.json.text], ["posli", "Pošli", body.co, body.text]);
  // a decision without them has no such keys; an idea never
  await call("PUT", "/items", A.token, [decision("d-bez")]);
  const r2 = await row(A.id, "d-bez");
  await answerDecision(sql, r2.id, "ano", null, (await sql`select updated_at from items where id = ${r2.id}`)[0].updated_at as string, null);
  const p2 = (await call("GET", "/pending", A.token)).json.pending.find((x: { key: string }) => x.key === "d-bez");
  const c2 = await call("POST", "/items/d-bez/claim", A.token, { answered_at: p2.answered_at });
  assert.equal(c2.status, 200);
  assert.ok(!("co" in c2.json) && !("text" in c2.json));
  for (const k of ["d-text", "d-bez"]) assert.equal((await call("POST", `/items/${k}/done`, A.token, { result: "hotovo" })).status, 200);
});

test("decision flow: answer, stale page, claim races, done only from working", async () => {
  await call("PUT", "/items", A.token, [decision("d1")]);
  const r1 = await row(A.id, "d1");
  // re-sending the same wording changes nothing (not even updated_at)
  const same = await call("PUT", "/items", A.token, [decision("d1")]);
  assert.equal(same.json.results[0].action, "unchanged");
  const seen = (await sql`select updated_at from items where id = ${r1.id}`)[0].updated_at as string;
  assert.equal((await row(A.id, "d1")).updated_at, r1.updated_at);
  // done before claim → 409
  assert.equal((await call("POST", "/items/d1/done", A.token, { result: "x" })).status, 409);
  // stale page: wrong updated_at → refused, nothing written
  await assert.rejects(answerDecision(sql, r1.id, "ano", null, "2020-01-01T00:00:00.000000Z", null), (e: unknown) => e instanceof KokpitError && e.message === STALE);
  assert.equal((await row(A.id, "d1")).status, "open");
  // option that does not exist / other without note
  await assert.rejects(answerDecision(sql, r1.id, "zzz", null, seen, null));
  await assert.rejects(answerDecision(sql, r1.id, "other", "  ", seen, null));
  const ans = await answerDecision(sql, r1.id, "ano", "poznámka", seen, null);
  assert.equal(ans.status, "answered");
  // pending shows it with the label
  const pend = await call("GET", "/pending", A.token);
  const p = pend.json.pending.find((x: { key: string }) => x.key === "d1");
  assert.deepEqual([p.answer, p.answer_label, p.answer_note], ["ano", "Ano", "poznámka"]);
  // claim with a wrong time → 409 and still answered
  const wrong = await call("POST", "/items/d1/claim", A.token, { answered_at: "2026-01-01T00:00:00.000000Z" });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.json.error.code, "not_claimed");
  assert.equal((await row(A.id, "d1")).status, "answered");
  // Martin cannot answer with the old updated_at again (answering moved it)
  await assert.rejects(answerDecision(sql, r1.id, "ne", null, seen, null), (e: unknown) => e instanceof KokpitError && e.message === STALE);
  // two claims at once: exactly one wins
  const [c1, c2] = await Promise.all([
    call("POST", "/items/d1/claim", A.token, { answered_at: p.answered_at }),
    call("POST", "/items/d1/claim", A.token, { answered_at: p.answered_at }),
  ]);
  assert.deepEqual([c1.status, c2.status].sort(), [200, 409]);
  const won = c1.status === 200 ? c1 : c2;
  assert.deepEqual([won.json.answer, won.json.answer_note], ["ano", "poznámka"]);
  assert.equal((await call("POST", "/items/d1/claim", A.token, { answered_at: p.answered_at })).status, 409);
  // Martin can no longer take it back
  const cur = (await row(A.id, "d1")).updated_at as string;
  await assert.rejects(answerDecision(sql, r1.id, null, null, cur, null), /provádí/);
  // wording change while working → 409, whole request refused
  const lock = await call("PUT", "/items", A.token, [{ key: "side", kind: "log", title: "nemá vzniknout" }, decision("d1", "Nové znění")]);
  assert.equal(lock.status, 409);
  assert.equal(await row(A.id, "side"), undefined);
  assert.equal((await call("POST", "/items/d1/set", A.token, { title: "Jiné" })).status, 409);
  const done = await call("POST", "/items/d1/done", A.token, { result: "Provedeno." });
  assert.equal(done.status, 200, done.text);
  const fin = await row(A.id, "d1");
  assert.deepEqual([fin.status, fin.result], ["done", "Provedeno."]);
  assert.equal((await call("POST", "/items/d1/done", A.token, { result: "znovu" })).status, 409);
  const audit = await sql`select action from audit_log where item_key = 'd1' order by id`;
  assert.deepEqual(audit.map((a) => a.action), ["decision.answer", "decision.claim", "decision.done"]);
});

test("rewording an answered decision drops the answer", async () => {
  await call("PUT", "/items", A.token, [decision("d2")]);
  const r = await row(A.id, "d2");
  await answerDecision(sql, r.id, "ne", null, r.updated_at as string, null);
  const re = await call("PUT", "/items", A.token, [decision("d2", "Upřesněné znění")]);
  assert.equal(re.json.results[0].action, "reopened");
  const after = await row(A.id, "d2");
  assert.deepEqual([after.status, after.answer, after.answered_at], ["open", null, null]);
  // take back works while answered; a session may give a claimed decision back
  const fresh = await row(A.id, "d2");
  const a2 = await answerDecision(sql, fresh.id, "ano", null, fresh.updated_at as string, null);
  const back = await answerDecision(sql, fresh.id, null, null, a2.updatedAt, null);
  assert.equal(back.status, "open");
});

test("todos for Claude, set, log, heartbeat, metrics", async () => {
  await sql`insert into items (project_id, kind, key, owner, title, created_by) values (${A.id}, 'todo', 'm-pokyn', 'claude', 'Pokyn od Martina', 'martin')`;
  const pend = await call("GET", "/pending", A.token);
  assert.ok(pend.json.pending.some((x: { key: string; type: string }) => x.key === "m-pokyn" && x.type === "todo"));
  assert.equal((await call("POST", "/items/m-pokyn/set", A.token, { status: "working" })).status, 200);
  // Martin's item: only status and result (409); unknown fields are a 400 anyway
  assert.equal((await call("POST", "/items/m-pokyn/set", A.token, { owner: "martin" })).status, 409);
  assert.equal((await call("POST", "/items/m-pokyn/set", A.token, { body: {} })).status, 400);
  assert.equal((await call("POST", "/items/m-pokyn/done", A.token, { result: "Hotovo." })).status, 200);
  const logs = await sql`select title, result from items where project_id = ${A.id} and kind = 'log'`;
  assert.ok(logs.some((l) => l.title === "Pokyn od Martina" && l.result === "Hotovo."));
  assert.equal((await call("POST", "/log", A.token, { title: "Záznam", area: "CZ" })).status, 201);
  assert.equal((await call("POST", "/log", A.token, { title: "Záznam", area: "PL" })).status, 400);
  const hb = await call("POST", "/heartbeat", A.token);
  assert.equal(hb.status, 200);
  assert.ok(Date.now() - Date.parse(hb.json.heartbeat_at) < 60_000);
  const m = await call("PUT", "/metrics", A.token, {
    metrics: [{ key: "teams", area: "CZ", label: "Týmy", value: 960 }, { key: "teams", label: "Týmy", value: 960, cumulative: true }],
    points: [{ key: "teams", area: "CZ", day: "2026-11-01", value: 900 }, { key: "teams", area: "CZ", day: "2026-11-02", value: 905 }],
  });
  assert.equal(m.status, 200, m.text);
  assert.deepEqual([m.json.metrics, m.json.points], [2, 2]);
  const again = await call("PUT", "/metrics", A.token, { metrics: [{ key: "teams", label: "Týmy", value: 961 }], points: [{ key: "teams", area: "CZ", day: "2026-11-02", value: 906 }], delete_missing: true });
  assert.equal(again.json.removed, 1);
  const pts = await sql`select value from metric_points where project_id = ${A.id} and day = '2026-11-02'`;
  assert.equal(pts[0].value, 906);
  // `cumulative` left out keeps the stored flag, false clears it, anything else is refused
  const flag = async () => (await sql`select cumulative from metrics where project_id = ${A.id} and key = 'teams' and area = ''`)[0].cumulative;
  assert.equal(await flag(), true);
  assert.equal((await call("PUT", "/metrics", A.token, { metrics: [{ key: "teams", label: "Týmy", value: 962, cumulative: false }] })).status, 200);
  assert.equal(await flag(), false);
  assert.equal((await call("PUT", "/metrics", A.token, { metrics: [{ key: "teams", label: "Týmy", value: 963, cumulative: "ano" }] })).status, 400);
  assert.equal((await call("PUT", "/metrics", A.token, { metrics: [{ key: "x", area: "AT", label: "x", value: 1 }] })).status, 400);
  assert.equal((await call("PUT", "/metrics", B.token, { metrics: [{ key: "x", area: "CZ", label: "x", value: 1 }] })).status, 400);
});

test("web without a session: no data through pages, RSC or actions", async () => {
  const opts = { redirect: "manual" as const, headers: { "x-real-ip": ip() } };
  for (const path of ["/", "/p/alfa", "/p/alfa/cisla", "/nastaveni", "/novy-projekt", "/cokoli"]) {
    const r = await fetch(BASE + path, opts);
    assert.equal(r.status, 303, path);
    assert.match(r.headers.get("location") ?? "", /\/prihlaseni$/);
    assert.ok(!(await r.text()).includes("Alfa"));
    // Next strips its internal RSC headers before the proxy, so an RSC request gets the same redirect — never data
    const rsc = await fetch(BASE + path, { ...opts, headers: { ...opts.headers, RSC: "1", "next-router-state-tree": "%5B%5D" } });
    assert.ok([303, 401].includes(rsc.status), String(rsc.status));
    assert.ok(!(await rsc.text()).includes("Alfa"));
    const act = await fetch(BASE + path, { method: "POST", redirect: "manual", headers: { "next-action": "0".repeat(42), "content-type": "text/plain" }, body: "[]" });
    assert.equal(act.status, 401);
    assert.ok(!(await act.text()).includes("Alfa"));
  }
  const login = await fetch(BASE + "/prihlaseni", opts);
  const html = await login.text();
  assert.equal(login.status, 200);
  for (const leak of ["Alfa", "Beta", "alfa"]) assert.ok(!html.includes(leak), leak);
  assert.match(login.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.match(login.headers.get("x-robots-tag") ?? "", /noindex/);
  const robots = await (await fetch(BASE + "/robots.txt")).text();
  assert.match(robots, /Disallow: \//);
  // a server action posted to the public login URL still checks the session itself
  const act = await fetch(BASE + "/prihlaseni", { method: "POST", redirect: "manual", headers: { "next-action": "0".repeat(42), "content-type": "text/plain" }, body: "[]" });
  assert.ok(!(await act.text()).includes("Alfa"));
});

test("cookie: valid signature with the current epoch opens, an old epoch does not", async () => {
  const secret = process.env.KOKPIT_SESSION_SECRET as string;
  const [s] = await sql`select session_epoch from settings`;
  const pw = process.env.KOKPIT_PASSWORD_HASH;
  const good = await signSession(secret, pw, Number(s.session_epoch));
  const old = await signSession(secret, pw, Number(s.session_epoch) - 1);
  const forged = await signSession("z".repeat(48), pw, Number(s.session_epoch));
  const otherPassword = await signSession(secret, "scrypt:32768:8:1:jine:heslo", Number(s.session_epoch));
  const get = (c: string) => fetch(BASE + "/p/alfa", { redirect: "manual", headers: { cookie: `${COOKIE}=${c}` } });
  const ok = await get(good);
  assert.equal(ok.status, 200);
  assert.ok((await ok.text()).includes("Projekt Alfa"));
  const stale = await get(old);
  assert.notEqual(stale.status, 200);
  assert.ok(!(await stale.text()).includes("Projekt Alfa"));
  assert.equal((await get(forged)).status, 303);
  // a cookie signed for another password (the password changed) does not open anything
  assert.equal((await get(otherPassword)).status, 303);
  // "odhlásit všude": raising the epoch invalidates the good cookie too
  await sql`update settings set session_epoch = session_epoch + 1`;
  const after = await get(good);
  assert.notEqual(after.status, 200);
  assert.ok(!(await after.text()).includes("Projekt Alfa"));
});
