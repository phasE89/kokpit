/** PUT /api/v1/board: the project's token stores its own board whole; no token = 401; bad = 400; read back for the tab. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { getBoard } from "../../src/lib/data/numbersBoard.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A = "", B = "", pidA = "";
let n = 0;
const put = async (tok: string | null, body: unknown) => {
  const r = await fetch(`${BASE}/api/v1/board`, { method: "PUT", headers: { "x-real-ip": `10.84.0.${++n % 250}`, ...(tok ? { authorization: `Bearer ${tok}` } : {}), "content-type": "application/json" }, body: JSON.stringify(body) });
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
