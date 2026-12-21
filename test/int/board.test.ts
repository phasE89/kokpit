/** PUT /api/v1/board: the project's token stores its own board whole; no token = 401; bad = 400; read back for the tab. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { getAnalyses, getBoard } from "../../src/lib/data/numbersBoard.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A = "", B = "", pidA = "";
let n = 0;
const put = async (tok: string | null, body: unknown, path = "board") => {
  const r = await fetch(`${BASE}/api/v1/${path}`, { method: "PUT", headers: { "x-real-ip": `10.84.0.${++n % 250}`, ...(tok ? { authorization: `Bearer ${tok}` } : {}), "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const board = (k: number) => ({ stav_k: new Date().toISOString(), prirustky: { radky: [{ nazev: "Trasy", celkem: k, dnes: 1, d7: 2, d30: 3 }] } });

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  A = (await createProject(sql, { slug: "nu", name: "Projekt Ný", color: "#225566", color2: null, description: "", areas: [], links: [] }, null)).token;
  B = (await createProject(sql, { slug: "xi", name: "Projekt Ksí", color: "#665522", color2: null, description: "", areas: [], links: [] }, null)).token;
  pidA = String((await sql`select id from projects where slug = 'nu'`)[0].id);
});
after(async () => { await sql.end(); });

test("board: own project only, replaced whole, read back", async () => {
  assert.equal((await put(null, board(1))).status, 401);
  assert.equal((await put(A, { ...board(1), heslo: "x" })).status, 400);
  assert.equal((await put(A, board(1450))).status, 200);
  assert.equal((await put(B, board(9))).status, 200);
  assert.equal((await getBoard(sql, pidA))?.prirustky?.radky[0].celkem, 1450);
  assert.equal((await put(A, { stav_k: new Date().toISOString() })).status, 200);
  assert.equal((await getBoard(sql, pidA))?.prirustky, undefined);
});

test("rozbor: one a day per project, the same day replaces it, newest first, 14 shown, 60 days kept", async () => {
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await put(null, { den: day(0), nadpis: "x" }, "rozbor")).status, 401);
  assert.equal((await put(A, { den: day(0), nadpis: "x", telefon: "1" }, "rozbor")).status, 400);
  const r = await put(A, { den: day(0), nadpis: "První", body: ["a"] }, "rozbor");
  assert.equal(r.status, 200);
  assert.equal(r.json.den, day(0));
  assert.equal((await put(A, { den: day(0), nadpis: "Opravený", doporuceni: "b" }, "rozbor")).status, 200);
  assert.equal((await put(B, { den: day(0), nadpis: "Cizí" }, "rozbor")).status, 200);
  let list = await getAnalyses(sql, pidA);
  assert.deepEqual(list.map((a) => a.nadpis), ["Opravený"]);
  assert.equal(list[0].doporuceni, "b");
  for (let i = 1; i <= 16; i++) await sql`insert into number_analyses (project_id, den, body) values (${pidA}, ${day(i)}, ${sql.json({ den: day(i), nadpis: `D${i}`, body: [] })})`;
  await sql`insert into number_analyses (project_id, den, body) values (${pidA}, ${day(70)}, ${sql.json({ den: day(70), nadpis: "Staré", body: [] })})`;
  list = await getAnalyses(sql, pidA);
  assert.equal(list.length, 14);
  assert.deepEqual(list.slice(0, 3).map((a) => a.nadpis), ["Opravený", "D1", "D2"]);
  assert.equal((await put(A, { den: day(1), nadpis: "Včera znovu" }, "rozbor")).status, 200);
  assert.equal((await sql`select count(*)::int n from number_analyses where project_id = ${pidA} and den < current_date - 60`)[0].n, 0);
});
