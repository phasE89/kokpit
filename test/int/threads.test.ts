/**
 * Messages about an item (`souvisi`): only an item of the same project, an unknown key = 400 (session and Martin),
 * /pending carries the item's key and title with Martin's message, the item's thread has both sides in order.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { itemThread, listMessages, postMartinMessage } from "../../src/lib/data/messages.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let B: { id: string; token: string };
let n = 0;
const call = async (tok: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.80.0.${++n % 250}`, authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const status400 = async (p: Promise<unknown>) => {
  await assert.rejects(p, (e: unknown) => e instanceof KokpitError && e.status === 400);
};

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "lambda", name: "Projekt Lambda", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  const b = await createProject(sql, { slug: "mu", name: "Projekt Mu", color: "#665522", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
  B = { id: b.project.id, token: b.token };
  assert.equal((await call(A.token, "PUT", "/items", [
    { key: "j-WEB-1144", kind: "ticket", title: "Export tras do GPX", body: { jira: "WEB-1144", stav: "moje" } },
    { key: "t-1", kind: "todo", owner: "martin", title: "Zavolat Evě" },
  ])).status, 200);
  assert.equal((await call(B.token, "PUT", "/items", [{ key: "jen-v-b", kind: "todo", owner: "martin", title: "Cizí" }])).status, 200);
});
after(async () => { await sql.end(); });

test("Martin writes about an item: same project only, unknown key = 400", async () => {
  const m = await postMartinMessage(sql, A.id, "Je tohle hotové?", null, [], "j-WEB-1144");
  assert.equal(m.body.souvisi, "j-WEB-1144");
  await status400(postMartinMessage(sql, A.id, "x", null, [], "neni"));
  await status400(postMartinMessage(sql, A.id, "x", null, [], "jen-v-b"));
  await status400(postMartinMessage(sql, A.id, "x", null, [], "špatný klíč"));
  const [{ c }] = await sql`select count(*)::int as c from items where kind = 'msg' and created_by = 'martin'`;
  assert.equal(c, 1);
});

test("/pending carries the item; the session answers into the thread", async () => {
  const pend = (await call(A.token, "GET", "/pending")).json.pending as { type: string; id: string; souvisi?: { key: string; title: string; kind: string } }[];
  const msg = pend.find((p) => p.type === "msg")!;
  assert.deepEqual(msg.souvisi, { key: "j-WEB-1144", title: "Export tras do GPX", kind: "ticket" });
  // the session's answer: unknown key / another project's key = 400, the item's key = 201
  assert.equal((await call(A.token, "POST", "/messages", { text: "x", souvisi: "neni" })).status, 400);
  assert.equal((await call(A.token, "POST", "/messages", { text: "x", souvisi: "jen-v-b" })).status, 400);
  assert.equal((await call(B.token, "POST", "/messages", { text: "x", souvisi: "j-WEB-1144" })).status, 400);
  assert.equal((await call(A.token, "POST", "/messages", { text: "Ano, v review.", souvisi: "j-WEB-1144" })).status, 201);
  await call(A.token, "POST", "/messages", { text: "Jiná věc." });
  const thread = await itemThread(sql, A.id, "j-WEB-1144");
  assert.deepEqual(thread.map((m) => [m.createdBy, m.body.text]), [["martin", "Je tohle hotové?"], ["claude", "Ano, v review."]]);
  assert.equal((await itemThread(sql, A.id, "t-1")).length, 0);
  // Zprávy: the linked messages carry the item for the chip
  const list = (await listMessages(sql, A.id)).items;
  const linked = list.filter((m) => m.body._rel);
  assert.equal(linked.length, 2);
  assert.deepEqual((linked[0].body._rel as { jira: string; title: string }).jira, "WEB-1144");
  assert.ok(!list.find((m) => m.body.text === "Jiná věc.")!.body._rel);
});
