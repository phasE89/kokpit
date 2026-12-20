/**
 * Integration tests of round 3: image assets (isolation, types, limits, owner only) and ideas answered like decisions
 * (stale page, claim, rewording, Později/Nedělat do not wake the session, the session cannot make an answer).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { answerDecision, STALE } from "../../src/lib/data/board.ts";
import { ASSET_LIMITS, pruneAssets } from "../../src/lib/data/assets.ts";
import { itemFull, loadDashboard, projectIdeas } from "../../src/lib/data/load.ts";
import { COOKIE, signSession } from "../../src/lib/auth/session.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let B: { id: string; token: string };
let cookie = "";
let n = 0;

async function call(tok: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.40.0.${++n % 250}`, authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
async function upload(tok: string, data: Uint8Array) {
  const r = await fetch(`${BASE}/api/v1/assets`, { method: "POST", headers: { "x-real-ip": `10.41.0.${++n % 250}`, authorization: `Bearer ${tok}`, "content-type": "application/octet-stream" }, body: new Uint8Array(data) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#204060" } }).png().toBuffer();
const row = async (key: string) => (await sql`select * from items where key = ${key}`)[0];

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "epsilon", name: "Projekt Epsilon", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  const b = await createProject(sql, { slug: "zeta", name: "Projekt Zeta", color: "#665522", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
  B = { id: b.project.id, token: b.token };
  const [s] = await sql`select session_epoch from settings`;
  cookie = `${COOKIE}=${await signSession(process.env.KOKPIT_SESSION_SECRET as string, process.env.KOKPIT_PASSWORD_HASH, Number(s.session_epoch))}`;
});
after(async () => { await sql.end(); });

test("assets: upload, types, owner only, isolation between projects", async () => {
  const up = await upload(A.token, await png(2400, 1200));
  assert.equal(up.status, 201);
  assert.deepEqual([up.json.width, up.json.height], [1600, 800]);
  const id = up.json.asset as string;
  for (const bad of [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"), Buffer.from("<!doctype html><p>x"), Buffer.alloc(0)]) {
    assert.equal((await upload(A.token, bad)).status, 400);
  }
  assert.equal((await upload("kk_" + "x".repeat(43), await png(10, 10))).status, 401);
  // served to the signed-in owner only, private cache + ETag, thumbnail
  const r = await fetch(`${BASE}/media/asset/${id}`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/webp");
  assert.match(r.headers.get("cache-control") ?? "", /^private/);
  const etag = r.headers.get("etag") as string;
  assert.equal((await fetch(`${BASE}/media/asset/${id}`, { headers: { cookie, "if-none-match": etag } })).status, 304);
  const t = await fetch(`${BASE}/media/asset/${id}?t=1`, { headers: { cookie } });
  assert.equal((await sharp(Buffer.from(await t.arrayBuffer())).metadata()).width, 480);
  assert.equal((await fetch(`${BASE}/media/asset/${id}`, { redirect: "manual" })).status, 303);
  // project B cannot use A's asset in its items
  const useB = await call(B.token, "PUT", "/items", [{ key: "i-b", kind: "idea", title: "B", body: { obrazky: [{ popis: "", asset: id }] } }]);
  assert.equal(useB.status, 409);
  assert.equal(useB.json.error.code, "unknown_asset");
  assert.equal(await row("i-b"), undefined);
  const useA = await call(A.token, "PUT", "/items", [{ key: "i-a", kind: "idea", title: "A", body: { skore: 7, obrazky: [{ popis: "", asset: id }] } }]);
  assert.equal(useA.status, 200);
  // the Návrhy tab gets the image ids (card preview, "Projít"); the detail also their pixel size
  const light = (await projectIdeas(sql, A.id)).find((i) => i.key === "i-a")!;
  assert.deepEqual((light.body.obrazky as { asset: string }[]).map((o) => o.asset), [id]);
  const fullA = await itemFull(sql, String((await row("i-a")).id));
  const o0 = (fullA.item.body.obrazky as Record<string, unknown>[])[0];
  assert.deepEqual([o0.asset, o0._w, o0._h], [id, 1600, 800]);
  // decisions may use assets too
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "d-a", kind: "decision", title: "D", body: { obrazky: [{ popis: "", asset: id }], options: [{ id: "a", label: "A" }] } }])).status, 200);
  const d = await loadDashboard(sql);
  const dec = d.projects.find((p) => p.project.id === A.id)!.items.find((i) => i.key === "d-a")!;
  assert.equal(dec.body._thumb, id);
});

test("assets: per-project limit and pruning of unreferenced files", async () => {
  await sql`insert into assets (project_id, mime, data, thumb, width, height, bytes, hash)
    select ${A.id}, 'image/webp', '\\x00'::bytea, '\\x00'::bytea, 1, 1, 1, '0000000000000000' from generate_series(1, ${ASSET_LIMITS.count})`;
  const over = await upload(A.token, await png(20, 20));
  assert.equal(over.status, 413);
  assert.equal(over.json.error.code, "limit_assets");
  // over the limit, an upload first clears what nothing uses and is older than a day; used images stay
  await sql`update assets set created_at = now() - interval '2 days' where project_id = ${A.id}`;
  const fits = await upload(A.token, await png(20, 20));
  assert.equal(fits.status, 201);
  const left = (await sql`select id::text, hash from assets where project_id = ${A.id}`).map((r) => String(r.id));
  assert.equal(left.length, 2); // the one referenced by i-a and d-a, and the new one
  assert.ok(left.includes(String(fits.json.asset)));
  // the megabytes of a project, and of all projects together, are limited too
  const fill = (id: string, bytes: number) => sql`insert into assets (project_id, mime, data, thumb, width, height, bytes, hash)
    values (${id}, 'image/webp', '\\x00'::bytea, '\\x00'::bytea, 1, 1, ${bytes}, '1111111111111111')`;
  await fill(A.id, ASSET_LIMITS.bytes);
  assert.equal((await upload(A.token, await png(20, 20))).json.error.code, "limit_assets");
  assert.equal((await upload(B.token, await png(20, 20))).status, 201);
  await fill(A.id, ASSET_LIMITS.total - ASSET_LIMITS.bytes);
  assert.equal((await upload(B.token, await png(20, 20))).json.error.code, "limit_assets");
  await sql`delete from assets where hash = '1111111111111111' or id = ${fits.json.asset}`;
  await sql`insert into assets (project_id, mime, data, thumb, width, height, bytes, hash)
    select ${A.id}, 'image/webp', '\\x00'::bytea, '\\x00'::bytea, 1, 1, 1, '0000000000000000' from generate_series(1, ${ASSET_LIMITS.count})`;
  // the filler rows are unreferenced: young ones survive, old ones go
  assert.equal(await pruneAssets(sql, A.id, 24), 0);
  await sql`update assets set created_at = now() - interval '2 days' where project_id = ${A.id}`;
  const removed = await pruneAssets(sql, A.id, 24);
  assert.equal(removed, ASSET_LIMITS.count);
  const [{ c }] = await sql`select count(*)::int as c from assets where project_id = ${A.id}`;
  assert.equal(c, 1); // the one referenced by i-a and d-a stays
  // dropping the referencing items frees it (old enough)
  await call(A.token, "POST", "/items/d-a/set", { status: "dropped" });
  await call(A.token, "PUT", "/items", [{ key: "i-a", kind: "idea", status: "dropped" }]);
  assert.equal((await sql`select count(*)::int as c from assets where project_id = ${A.id}`)[0].c, 0);
});

test("ideas: Udělat wakes the session, Později and Nedělat do not; claim, done, take back, stale page", async () => {
  await call(A.token, "PUT", "/items", [
    { key: "i1", kind: "idea", grp: "Rychlé výhry", title: "Návrh 1", body: { skore: 9, pracnost: "S", prinos: "Věta." } },
    { key: "i2", kind: "idea", title: "Návrh 2", body: { skore: 5 } },
    { key: "i3", kind: "idea", title: "Návrh 3", body: { skore: 3 } },
  ]);
  // ideas are not in the first load (backlog, not "Čeká na tebe"); they load with the tab
  const dash = await loadDashboard(sql);
  assert.ok(!dash.projects.find((p) => p.project.id === A.id)!.items.some((i) => i.kind === "idea"));
  const list = await projectIdeas(sql, A.id);
  assert.deepEqual(list.map((i) => i.key).sort(), ["i1", "i2", "i3"]);
  assert.equal(list.find((i) => i.key === "i1")!.body.prinos, "Věta.");
  const [r1, r2, r3] = await Promise.all(["i1", "i2", "i3"].map(row));
  await assert.rejects(answerDecision(sql, r1.id, "udelat", null, "2020-01-01T00:00:00.000000Z", null), (e: unknown) => e instanceof KokpitError && e.message === STALE);
  await assert.rejects(answerDecision(sql, r1.id, "other", "jinak", r1.updated_at, null), /Udělat, Později, nebo Nedělat/);
  await assert.rejects(answerDecision(sql, r1.id, "ano", null, r1.updated_at, null));
  const a1 = await answerDecision(sql, r1.id, "udelat", "nejdřív tohle", r1.updated_at, null);
  await answerDecision(sql, r2.id, "pozdeji", null, r2.updated_at, null);
  await answerDecision(sql, r3.id, "nedelat", null, r3.updated_at, null);
  const pend = (await call(A.token, "GET", "/pending")).json.pending as { key: string; type: string; answer_label: string; answered_at: string }[];
  assert.deepEqual(pend.map((p) => p.key), ["i1"]);
  assert.deepEqual([pend[0].type, pend[0].answer_label], ["idea", "Udělat"]);
  // Později / Nedělat cannot be claimed
  const r2b = await row("i2");
  assert.equal((await call(A.token, "POST", "/items/i2/claim", { answered_at: r2b.answered_at })).status, 409);
  // take back and change are possible while not claimed
  const back = await answerDecision(sql, r2.id, null, null, (await row("i2")).updated_at, null);
  assert.equal(back.status, "open");
  // claim with the right time, then done; wording locked while working
  assert.equal((await call(A.token, "POST", "/items/i1/claim", { answered_at: "2026-01-01T00:00:00Z" })).status, 409);
  const c = await call(A.token, "POST", "/items/i1/claim", { answered_at: pend[0].answered_at });
  assert.equal(c.status, 200);
  assert.deepEqual([c.json.answer, c.json.answer_note], ["udelat", "nejdřív tohle"]);
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "i1", kind: "idea", title: "Jiné znění" }])).status, 409);
  // a status note is not wording: allowed while working
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "i1", kind: "idea", body: { skore: 9, pracnost: "S", prinos: "Věta.", stav_poznamka: "Rozpracováno." } }])).status, 200);
  assert.equal((await call(A.token, "POST", "/items/i1/done", { result: "Nasazeno." })).status, 200);
  const done = await row("i1");
  assert.deepEqual([done.status, done.answer, done.result], ["done", "udelat", "Nasazeno."]);
  void a1;
});

test("ideas: rewording drops Martin's answer; the session cannot make one", async () => {
  await call(A.token, "PUT", "/items", [{ key: "i4", kind: "idea", title: "Návrh 4", body: { skore: 6 } }]);
  const r = await row("i4");
  await answerDecision(sql, r.id, "nedelat", "ne", r.updated_at, null);
  const re = await call(A.token, "PUT", "/items", [{ key: "i4", kind: "idea", title: "Návrh 4 upřesněný", body: { skore: 6 } }]);
  assert.equal(re.json.results[0].action, "reopened");
  const after = await row("i4");
  assert.deepEqual([after.status, after.answer], ["open", null]);
  // no API path writes an answer
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "i4", kind: "idea", status: "answered" }])).status, 400);
  assert.equal((await call(A.token, "POST", "/items/i4/set", { status: "answered" })).status, 409);
  await assert.rejects(sql.begin(async (tx) => {
    await tx`select set_config('kokpit.actor', 'token:epsilon', true)`;
    await tx`update items set status = 'answered', answer = 'udelat', answered_at = now() where key = 'i4'`;
  }), /Martin/);
  // an idea created as done is fine (already implemented)
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "i5", kind: "idea", title: "Už hotové", status: "done", body: { skore: 4 } }])).status, 200);
});
