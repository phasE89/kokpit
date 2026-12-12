/**
 * The project's agent (migration 028): `POST /api/v1/heartbeat {agent}` stores the name the client reports, cleaned;
 * "" too. A heartbeat without the key, without a body or with a body that is not JSON (an older client) leaves it as
 * it is and works exactly as before.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";
import { agentOf } from "../../src/lib/agent.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();

/** A heartbeat with `body` sent as it is (a string = raw text, undefined = no body at all, like an older client). */
async function beat(token: string, body?: unknown) {
  const raw = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  const r = await fetch(`${BASE}/api/v1/heartbeat`, {
    method: "POST",
    headers: { "x-real-ip": "10.41.0.1", authorization: `Bearer ${token}`, ...(raw === undefined ? {} : { "content-type": "application/json" }) },
    body: raw,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const agentIn = async (id: string) => (await sql`select agent from projects where id = ${id}`)[0].agent as string | null;

let id = "";
let token = "";
before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const p = await createProject(sql, { slug: "agent-a", name: "Agent A", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  id = p.project.id;
  token = p.token;
});
after(async () => { await sql.end(); });

test("agent: an older client (no body) works as before and reports nothing; the project reads as Claude", async () => {
  const r = await beat(token);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ["heartbeat_at", "setup"]);
  assert.equal(await agentIn(id), null);
  const d = await loadDashboard(sql);
  const p = d.projects.find((x) => x.project.id === id)!.project;
  assert.equal(p.agent, null);
  assert.deepEqual(agentOf(p), { kind: "named", name: "Claude" });
});

test("agent: a name is stored; no key, no body or a body that is not JSON keep it", async () => {
  assert.equal((await beat(token, { agent: "Codex" })).status, 200);
  assert.equal(await agentIn(id), "Codex");
  assert.equal((await beat(token)).status, 200);
  assert.equal(await agentIn(id), "Codex", "no body");
  assert.equal((await beat(token, {})).status, 200);
  assert.equal(await agentIn(id), "Codex", "no key");
  assert.equal((await beat(token, { other: "x" })).status, 200);
  assert.equal(await agentIn(id), "Codex", "other keys");
  assert.equal((await beat(token, "this is not JSON")).status, 200);
  assert.equal(await agentIn(id), "Codex", "not JSON");
  assert.equal((await beat(token, ["Claude"])).status, 200);
  assert.equal(await agentIn(id), "Codex", "an array");
  const d = await loadDashboard(sql);
  assert.equal(d.projects.find((x) => x.project.id === id)!.project.agent, "Codex");
});

test("agent: \"\" is stored (the client could not tell); cleaned names; a bad value is stored as \"\"", async () => {
  await beat(token, { agent: "" });
  assert.equal(await agentIn(id), "");
  assert.deepEqual(agentOf({ agent: await agentIn(id), heartbeatAt: "x" }), { kind: "generic" });
  await beat(token, { agent: "  Gemini   2.5 " });
  assert.equal(await agentIn(id), "Gemini 2.5");
  for (const bad of ["<script>alert(1)</script>", "x".repeat(25), "a/b", 42, null, { name: "Codex" }]) {
    await beat(token, { agent: "Claude" });
    assert.equal(await agentIn(id), "Claude");
    assert.equal((await beat(token, { agent: bad })).status, 200);
    assert.equal(await agentIn(id), "", JSON.stringify(bad));
  }
});
