/**
 * A text an agent writes that looks like a secret is answered 400 `looks_secret` and nothing of it is stored
 * (src/lib/secrets.ts, `content()` in src/lib/api.ts) — the server's half of the net; the client's is in kokpit.py.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: string;
let n = 0;
// written in parts: no line of this file is a token-shaped text itself
const TOKEN = ["kk", "_", "aB3".repeat(10)].join("");
const NAMED = ["DB_PASSWORD=", "hunter2", "hunter"].join("");
const call = async (method: string, path: string, body: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.84.0.${++n % 250}`, authorization: `Bearer ${A}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text || "{}") as { error?: { code: string; message: string; details?: { path: string; message: string }[] } } };
};
const stored = async () => {
  const [{ c }] = await sql`select (select count(*) from items)::int + (select count(*) from progress)::int as c`;
  const [{ hit }] = await sql`select count(*)::int as hit from items where title || body::text || coalesce(result, '') like ${"%" + TOKEN + "%"} or title || body::text || coalesce(result, '') like '%hunter2hunter%'`;
  return { c: c as number, hit: hit as number };
};

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  A = (await createProject(sql, { slug: "sigma", name: "Projekt Sigma", color: "#225566", color2: null, description: "", areas: [], links: [] }, null)).token;
});
after(async () => { await sql.end(); });

test("a message, an item, a result, a log line and a progress report with a secret are refused and nothing is stored", async () => {
  assert.equal((await call("PUT", "/items", [{ key: "u-1", kind: "todo", title: "Úkol", owner: "claude" }])).status, 200);
  const before = await stored();
  const tries: [string, string, unknown, string][] = [
    ["POST", "/messages", { text: `Token je ${TOKEN}` }, "text"],
    ["POST", "/messages", { text: "ok", odpovedi: ["Ano", NAMED] }, "odpovedi[1]"],
    ["PUT", "/items", [{ key: "d-1", kind: "tile", grp: "Stav", title: "Dlaždice", body: { value: "ok", note: `viz ${TOKEN}` } }], "[0].body.note"],
    ["POST", "/items/u-1/done", { result: NAMED }, "result"],
    ["POST", "/items/u-1/set", { result: `Bearer ${"abcDEF0123456789"}${"abcDEF012"}` }, "result"],
    ["POST", "/log", { title: `nasazeno s ${TOKEN}` }, "title"],
    ["POST", "/progress", { item: "u-1", veta: "Dělám", krok: [["postgres://app:", "Xy7pqr9zzQ", "@db.example.com/app"].join("")] }, "krok[0]"],
    ["PUT", "/board", { poznamka: TOKEN }, "poznamka"],
    ["PUT", "/metrics", { metrics: [{ key: "a", label: NAMED }] }, "metrics[0].label"],
  ];
  for (const [method, path, body, where] of tries) {
    const r = await call(method, path, body);
    assert.equal(r.status, 400, `${method} ${path}: ${r.text}`);
    assert.equal(r.json.error?.code, "looks_secret", path);
    assert.deepEqual(r.json.error?.details?.map((d) => d.path), [where], path);
    // the answer names the place and the kind, never the text
    for (const secret of [TOKEN, "hunter2hunter", "Xy7pqr9zzQ", "abcDEF0123456789abcDEF012"]) assert.ok(!r.text.includes(secret), path);
  }
  assert.deepEqual(await stored(), { ...before, hit: 0 });
});

test("a text without one goes through as before; a shortened example is not a secret", async () => {
  const r = await call("POST", "/messages", { text: "Hotovo: commit 4d79864. Token (kk_…) se ukáže jednou, heslo si nastavíš sám." });
  assert.equal(r.status, 201, r.text);
  assert.equal((await call("POST", "/items/u-1/done", { result: "Nasazeno, databáze postgres://kokpit:kokpit@localhost:57470/kokpit běží." })).status, 200);
  assert.equal((await call("POST", "/log", { title: "KOKPIT_SESSION_SECRET=<32+ znaků> je v návodu" })).status, 201);
});

test("a permit: its random nonce is not read as a secret, a secret in what the owner would see is", async () => {
  const ok = await call("POST", "/permits", { nonce: TOKEN.slice(0, 32), tool: "Bash", kind: "command", summary: "npm test" });
  assert.notEqual(ok.json.error?.code, "looks_secret", ok.text);
  assert.ok([201, 403].includes(ok.status), ok.text);
  const bad = await call("POST", "/permits", { nonce: "n".repeat(32), tool: "Bash", kind: "command", summary: `curl -H 'x-api-key: ${"0123abcd"}${"4567efgh"}' https://example.com` });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error?.code, "looks_secret");
  assert.equal((await call("POST", "/heartbeat", { agent: "claude" })).status, 200);
});
