/**
 * POST /api/v1/progress: the project's session reports how the work on one of its own items goes; several pieces of
 * work per message; another project's token cannot touch it; the page reads it with the work-settings poll.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { closeWaiting, listProgress } from "../../src/lib/data/progress.ts";
import { postMartinMessage } from "../../src/lib/data/messages.ts";
import { answerDecision } from "../../src/lib/data/board.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: string, B: string, msgId: string;
let n = 0;
const post = async (tok: string | null, body: unknown) => {
  const r = await fetch(`${BASE}/api/v1/progress`, {
    method: "POST", headers: { "x-real-ip": `10.83.0.${++n % 250}`, ...(tok ? { authorization: `Bearer ${tok}` } : {}), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "pi", name: "Projekt Pí", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  A = a.token;
  B = (await createProject(sql, { slug: "rho", name: "Projekt Ró", color: "#665522", color2: null, description: "", areas: [], links: [] }, null)).token;
  const [pa] = await sql`select id from projects where slug = 'pi'`;
  const [m] = await sql`insert into items (project_id, kind, title, body, created_by, status) values (${pa.id}, 'msg', 'Zpráva', ${sql.json({ text: "Udělej tři věci: A, B a C." })}, 'martin', 'done') returning id::text`;
  msgId = m.id;
  await sql`insert into items (project_id, kind, key, title, owner) values (${pa.id}, 'todo', 'u-1', 'Úkol', 'claude')`;
});
after(async () => { await sql.end(); });

test("first report needs a sentence; later ones change only what they send; steps tick by name", async () => {
  assert.equal((await post(null, { item: msgId, veta: "x" })).status, 401);
  assert.equal((await post(A, { item: msgId, stav: "dela" })).status, 400); // no sentence yet
  let r = await post(A, { item: msgId, veta: "Převzato, dělám A", stav: "dela", pct: 10, krok: ["A", "B", "C"] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.progress.kroky, [{ nazev: "A", hotovo: false }, { nazev: "B", hotovo: false }, { nazev: "C", hotovo: false }]);
  r = await post(A, { item: msgId, krok_hotovo: "a", pct: 40 });
  assert.equal(r.json.progress.veta, "Převzato, dělám A");
  assert.equal(r.json.progress.pct, 40);
  assert.equal(r.json.progress.kroky[0].hotovo, true);
  // a second piece of work on the same message; a task by its key
  assert.equal((await post(A, { item: msgId, prace: "2", veta: "Nasazení čeká na tebe", stav: "ceka-na-tebe" })).status, 200);
  assert.equal((await post(A, { item: "u-1", veta: "Dělám úkol" })).status, 200);
  const rows = (await listProgress(sql)).filter((p) => p.itemId === msgId).sort((a, b) => a.slot.localeCompare(b.slot));
  assert.deepEqual(rows.map((p) => [p.slot, p.stav, p.pct]), [["1", "dela", 40], ["2", "ceka-na-tebe", null]]);
  assert.equal(rows[0].itemTitle, "Udělej tři věci: A, B a C.");
});

test("another project's token cannot see or touch it; logs and unknown items are 404; bad input 400", async () => {
  assert.equal((await post(B, { item: msgId, veta: "cizí" })).status, 404);
  assert.equal((await post(A, { item: "neni-takovy", veta: "x" })).status, 404);
  assert.equal((await post(A, { item: msgId, veta: "x", pct: 140 })).status, 400);
  assert.equal((await post(A, { item: msgId, veta: "x", heslo: "y" })).status, 400);
  const [{ c }] = await sql`select count(*)::int as c from progress where veta = 'cizí'`;
  assert.equal(c, 0);
});

test("a name sent once stays; later reports without it keep it", async () => {
  assert.equal((await post(A, { item: msgId, prace: "jmeno", veta: "Začínám", nazev: "Ročníky při přidávání týmu" })).status, 200);
  const r = await post(A, { item: msgId, prace: "jmeno", veta: "Dál" });
  assert.equal(r.json.progress.nazev, "Ročníky při přidávání týmu");
  assert.equal((await post(A, { item: msgId, prace: "jmeno", nazev: "x".repeat(81) })).status, 400);
  const row = (await listProgress(sql)).find((p) => p.slot === "jmeno");
  assert.equal(row?.nazev, "Ročníky při přidávání týmu");
  // no name: made from the message (long enough)
  assert.equal((await listProgress(sql)).find((p) => p.slot === "1" && p.itemId === msgId)?.nazev, "Udělej tři věci: A, B a C.");
});


// "Čeká na tebe" settles itself when the owner writes in the project (or answers the item), and by hand ("Vyřízeno")
const rowOf = async (itemId: string, slot: string) =>
  (await sql`select id::text, stav, veta, pct, kroky, nazev, updated_at::text as at from progress where item_id = ${itemId} and slot = ${slot}`)[0];
const status = (code: number) => (e: unknown) => e instanceof KokpitError && e.status === code;

test("the owner's message settles what waits on him in that project only; the rest is kept", async () => {
  const [pa] = await sql`select id::text from projects where slug = 'pi'`;
  const [pb] = await sql`select id::text from projects where slug = 'rho'`;
  const [mb] = await sql`insert into items (project_id, kind, title, body, created_by, status) values (${pb.id}, 'msg', 'Jinde', ${sql.json({ text: "Zpráva v projektu Ró." })}, 'martin', 'done') returning id::text`;
  assert.equal((await post(A, { item: msgId, prace: "cekam", veta: "Čekám na tvé ano", stav: "ceka-na-tebe", pct: 80, nazev: "Nasazení", krok: ["Build", "Nasadit"], krok_hotovo: "Build" })).status, 200);
  assert.equal((await post(A, { item: msgId, prace: "bezi", veta: "Dělám B", stav: "dela" })).status, 200);
  assert.equal((await post(B, { item: mb.id, veta: "Ró čeká na tebe", stav: "ceka-na-tebe" })).status, 200);
  const before = await rowOf(msgId, "cekam");
  await postMartinMessage(sql, pa.id, "Ano, nasaď to.", null);
  const after = await rowOf(msgId, "cekam");
  assert.equal(after.stav, "hotovo");
  assert.deepEqual([after.veta, after.pct, after.kroky, after.nazev], [before.veta, before.pct, before.kroky, before.nazev]);
  assert.ok(Date.parse(after.at) > Date.parse(before.at));
  assert.equal((await rowOf(msgId, "bezi")).stav, "dela");
  assert.equal((await rowOf(mb.id, "1")).stav, "ceka-na-tebe"); // another project's is untouched
  // the session can raise it again with a new report
  assert.equal((await post(A, { item: msgId, prace: "cekam", stav: "ceka-na-tebe" })).status, 200);
  assert.equal((await rowOf(msgId, "cekam")).stav, "ceka-na-tebe");
});

test("answering an idea settles only that item's waiting work; taking it back settles nothing", async () => {
  const [pa] = await sql`select id::text from projects where slug = 'pi'`;
  const [idea] = await sql`insert into items (project_id, kind, key, title, owner) values (${pa.id}, 'idea', 'n-1', 'Návrh', 'claude') returning id::text`;
  assert.equal((await post(A, { item: "n-1", veta: "Návrh čeká na tvůj verdikt", stav: "ceka-na-tebe" })).status, 200);
  assert.equal((await rowOf(msgId, "cekam")).stav, "ceka-na-tebe");
  const seen = async () => (await sql`select updated_at::text as at from items where id = ${idea.id}`)[0].at as string;
  await answerDecision(sql, idea.id, "udelat", null, await seen(), null);
  assert.equal((await rowOf(idea.id, "1")).stav, "hotovo");
  assert.equal((await rowOf(msgId, "cekam")).stav, "ceka-na-tebe"); // the message's work is not this item's
  assert.equal((await post(A, { item: "n-1", stav: "ceka-na-tebe" })).status, 200);
  await answerDecision(sql, idea.id, null, null, await seen(), null);
  assert.equal((await rowOf(idea.id, "1")).stav, "ceka-na-tebe");
});

test("Vyřízeno closes one row by hand, only from waiting; done again is a no-op; unknown is 404", async () => {
  const [mb] = await sql`select i.id::text from items i join projects p on p.id = i.project_id where p.slug = 'rho' and i.kind = 'msg'`;
  const waiting = await rowOf(mb.id, "1");
  assert.equal(waiting.stav, "ceka-na-tebe");
  const other = await rowOf(msgId, "cekam");
  const r = await closeWaiting(sql, waiting.id, null);
  assert.equal(r.stav, "hotovo");
  assert.equal(r.veta, "Ró čeká na tebe");
  assert.equal((await rowOf(msgId, "cekam")).stav, other.stav); // one row only
  const [{ n }] = await sql`select count(*)::int as n from audit_log where action = 'progress.close'`;
  assert.equal(n, 1);
  // already done (another device, a message): the row as it is, nothing written
  const at = (await rowOf(mb.id, "1")).at;
  assert.equal((await closeWaiting(sql, waiting.id, null)).stav, "hotovo");
  assert.equal((await rowOf(mb.id, "1")).at, at);
  // only from "ceka-na-tebe": a running one stays
  const running = await rowOf(msgId, "bezi");
  await assert.rejects(closeWaiting(sql, running.id, null), status(409));
  assert.equal((await rowOf(msgId, "bezi")).stav, "dela");
  await assert.rejects(closeWaiting(sql, "neni", null), status(404));
  await assert.rejects(closeWaiting(sql, "00000000-0000-4000-8000-000000000000", null), status(404));
});

test("GET lists what the session still has open — its own project's only, the oldest report first", async () => {
  const get = async (tok: string) => {
    const r = await fetch(`${BASE}/api/v1/progress`, { headers: { "x-real-ip": `10.83.1.${++n % 250}`, authorization: `Bearer ${tok}` } });
    return { status: r.status, json: (await r.json()) as { progress: { item: string; key: string | null; prace: string; stav: string; nazev: string | null; minutes: number }[] } };
  };
  await sql`delete from progress`;
  assert.deepEqual((await get(A)).json.progress, []);
  assert.equal((await post(A, { item: msgId, veta: "Dělám A", nazev: "Tři věci", stav: "dela" })).status, 200);
  assert.equal((await post(A, { item: msgId, prace: "2", veta: "B čeká ve frontě", stav: "ceka" })).status, 200);
  assert.equal((await post(A, { item: "u-1", veta: "Úkol čeká na tebe", stav: "ceka-na-tebe" })).status, 200);
  // one of them has had no report for 47 minutes
  await sql`update progress set updated_at = now() - interval '47 minutes' where item_id = ${msgId} and slot = '1'`;
  const open = (await get(A)).json.progress;
  assert.deepEqual(open.map((p) => [p.item === msgId ? "msg" : p.key, p.prace, p.stav]), [["msg", "1", "dela"], ["msg", "2", "ceka"], ["u-1", "1", "ceka-na-tebe"]]);
  assert.equal(open[0].minutes, 47);
  assert.equal(open[0].nazev, "Tři věci");
  // closed and put-aside lines are not open; the other project sees none of them
  assert.equal((await post(A, { item: msgId, stav: "hotovo" })).status, 200);
  assert.equal((await post(A, { item: msgId, prace: "2", stav: "odlozeno" })).status, 200);
  assert.deepEqual((await get(A)).json.progress.map((p) => p.key), ["u-1"]);
  assert.deepEqual((await get(B)).json.progress, []);
  assert.equal((await fetch(`${BASE}/api/v1/progress`)).status, 401);
  await sql`delete from progress`;
});
