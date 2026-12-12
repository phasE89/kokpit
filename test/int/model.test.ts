/**
 * "Kdo to udělá" (items.model, migration 011): Martin's message, his answer to a decision / idea and his task for
 * Claude carry an optional model; /pending and claim pass it on only when set; anything outside the list is refused;
 * a session can never send, set or fake it (API 400, database guard); it dies with the answer it came with.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { postMartinMessage } from "../../src/lib/data/messages.ts";
import { addTodo, answerDecision, editTodo } from "../../src/lib/data/board.ts";
import { listWorkSettings, setWorkSettings } from "../../src/lib/data/projects.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let n = 0;
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.81.0.${++n % 250}`, authorization: `Bearer ${A.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const row = async (key: string) => (await sql`select * from items where project_id = ${A.id} and key = ${key}`)[0];
const pending = async () => (await call("GET", "/pending")).json.pending as Record<string, unknown>[];
const invalidModel = (e: unknown) => e instanceof KokpitError && e.status === 400 && /Auto, Sonnet, Opus nebo Fable/.test(e.message);
const DEC = { options: [{ id: "a", label: "Ano", tone: "primary" }, { id: "b", label: "Ne" }] };

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "omikron", name: "Projekt Omikron", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
});
after(async () => { await sql.end(); });

test("Martin's message: the model goes with it to /pending; Auto = no field; other values refused", async () => {
  const m1 = await postMartinMessage(sql, A.id, "Udělej to pořádně.", null, [], null, { model: "opus" });
  assert.equal(m1.model, "opus");
  const m2 = await postMartinMessage(sql, A.id, "Drobnost.", null, [], null, { model: null });
  assert.equal(m2.model, null);
  const m3 = await postMartinMessage(sql, A.id, "Taky Auto.", null, [], null, { model: "auto" });
  assert.equal(m3.model, null);
  const m4 = await postMartinMessage(sql, A.id, "Bez nastavení.", null);
  assert.equal(m4.model, null);
  for (const bad of ["gpt-5", "Opus", "OPUS", 5, true, ["opus"], { x: 1 }])
    await assert.rejects(postMartinMessage(sql, A.id, "x", null, [], null, { model: bad }), invalidModel);
  await assert.rejects(postMartinMessage(sql, A.id, "x", null, [], null, { model: "opus", spech: true }), (e: unknown) => e instanceof KokpitError && e.status === 400);
  const [{ c }] = await sql`select count(*)::int as c from items where project_id = ${A.id} and kind = 'msg'`;
  assert.equal(c, 4); // nothing written by the refused ones
  const msgs = (await pending()).filter((p) => p.type === "msg");
  const by = new Map(msgs.map((p) => [p.text, p]));
  assert.equal(by.get("Udělej to pořádně.")!.model, "opus");
  for (const t of ["Drobnost.", "Taky Auto.", "Bez nastavení."]) assert.ok(!("model" in by.get(t)!), `${t}: no model field for Auto`);
});

test("a session cannot send or set a model (API 400)", async () => {
  assert.equal((await call("POST", "/messages", { text: "Ahoj", model: "fable" })).status, 400);
  assert.equal((await call("PUT", "/items", [{ key: "s-1", kind: "decision", title: "R", model: "fable", body: DEC }])).status, 400);
  assert.equal((await call("PUT", "/items", [{ key: "s-1", kind: "decision", title: "R", body: DEC }])).status, 200);
  assert.equal((await call("POST", "/items/s-1/set", { model: "fable" })).status, 400);
  assert.equal((await row("s-1")).model, null);
});

test("decision: the model goes with the answer, claim returns it, take back and rewording clear it", async () => {
  await call("PUT", "/items", [{ key: "d-1", kind: "decision", title: "Nasadit?", body: DEC }, { key: "d-2", kind: "decision", title: "Smazat?", body: DEC }]);
  let r = await row("d-1");
  await assert.rejects(answerDecision(sql, r.id, "a", null, r.updated_at, null, { model: "haiku" }), invalidModel);
  assert.equal((await row("d-1")).status, "open");
  const a1 = await answerDecision(sql, r.id, "a", null, r.updated_at, null, { model: "fable" });
  assert.equal(a1.model, "fable");
  r = await row("d-2");
  await answerDecision(sql, r.id, "other", "Jinak: nejdřív záloha.", r.updated_at, null, null);
  const pend = await pending();
  const p1 = pend.find((p) => p.key === "d-1")!;
  assert.deepEqual([p1.answer, p1.model], ["a", "fable"]);
  assert.ok(!("model" in pend.find((p) => p.key === "d-2")!));
  // claim carries it (the answer being executed)
  const c = await call("POST", "/items/d-1/claim", { answered_at: p1.answered_at });
  assert.equal(c.status, 200);
  assert.equal(c.json.model, "fable");
  assert.equal((await row("d-1")).model, "fable"); // answered → working keeps the answer and its model
  // take back clears it with the answer
  r = await row("d-2");
  await answerDecision(sql, r.id, "a", null, r.updated_at, null, { model: "sonnet" });
  r = await row("d-2");
  assert.equal(r.model, "sonnet");
  await answerDecision(sql, r.id, null, null, r.updated_at, null);
  assert.equal((await row("d-2")).model, null);
  // re-answer with Auto replaces the model
  r = await row("d-2");
  await answerDecision(sql, r.id, "b", null, r.updated_at, null, { model: "opus" });
  r = await row("d-2");
  await answerDecision(sql, r.id, "a", null, r.updated_at, null, {});
  assert.equal((await row("d-2")).model, null);
  // the session rewords an answered decision: answer and model gone, Martin answers again
  r = await row("d-2");
  await answerDecision(sql, r.id, "b", null, r.updated_at, null, { model: "opus" });
  assert.equal((await call("PUT", "/items", [{ key: "d-2", kind: "decision", title: "Smazat všechno?", body: DEC }])).json.results[0].action, "reopened");
  const d2 = await row("d-2");
  assert.deepEqual([d2.status, d2.answer, d2.model], ["open", null, null]);
  // GET /items shows it too
  const items = (await call("GET", "/items?kind=decision")).json.items as { key: string; model: string | null }[];
  assert.equal(items.find((i) => i.key === "d-1")!.model, "fable");
});

test("idea: the model is kept only with Udělat (Později / Nedělat give no work)", async () => {
  await call("PUT", "/items", [{ key: "n-1", kind: "idea", title: "Návrh 1", body: { skore: 8 } }, { key: "n-2", kind: "idea", title: "Návrh 2", body: { skore: 4 } }]);
  let r = await row("n-1");
  await answerDecision(sql, r.id, "udelat", null, r.updated_at, null, { model: "sonnet" });
  r = await row("n-2");
  await answerDecision(sql, r.id, "pozdeji", null, r.updated_at, null, { model: "fable" });
  assert.equal((await row("n-2")).model, null);
  const p = (await pending()).find((x) => x.key === "n-1")!;
  assert.deepEqual([p.type, p.model], ["idea", "sonnet"]);
});

test("Martin's task for Claude: model with the task, none for his own; edit keeps or changes it", async () => {
  await addTodo(sql, A.id, { title: "Přepsat import", owner: "claude", model: "opus" }, null);
  await addTodo(sql, A.id, { title: "Bez modelu", owner: "claude" }, null);
  await addTodo(sql, A.id, { title: "Zavolat", owner: "martin", model: "opus" }, null);
  await assert.rejects(addTodo(sql, A.id, { title: "x", owner: "claude", model: "o1" }, null), (e: unknown) => e instanceof KokpitError && e.status === 400);
  const [t1] = await sql`select id, key, model from items where project_id = ${A.id} and title = 'Přepsat import'`;
  const [t3] = await sql`select model from items where project_id = ${A.id} and title = 'Zavolat'`;
  assert.equal(t1.model, "opus");
  assert.equal(t3.model, null);
  const todos = (await pending()).filter((x) => x.type === "todo");
  assert.equal(todos.find((x) => x.title === "Přepsat import")!.model, "opus");
  assert.ok(!("model" in todos.find((x) => x.title === "Bez modelu")!));
  // an edit without the field keeps it, with null clears it, to Martin clears it
  await editTodo(sql, t1.id, { title: "Přepsat import CSV", owner: "claude", area: null, due: null, note: null }, null);
  assert.equal((await row(t1.key)).model, "opus");
  await editTodo(sql, t1.id, { title: "Přepsat import CSV", owner: "claude", area: null, due: null, note: null, model: "fable" }, null);
  assert.equal((await row(t1.key)).model, "fable");
  await editTodo(sql, t1.id, { title: "Přepsat import CSV", owner: "martin", area: null, due: null, note: null }, null);
  assert.equal((await row(t1.key)).model, null);
  // the session may move Martin's task (status), the model stays his
  await editTodo(sql, t1.id, { title: "Přepsat import CSV", owner: "claude", area: null, due: null, note: null, model: "sonnet" }, null);
  assert.equal((await call("POST", `/items/${t1.key}/set`, { status: "working" })).status, 200);
  assert.equal((await row(t1.key)).model, "sonnet");
});

test("database guard: the token actor never writes a model, may only lose it with an answer", async () => {
  const asToken = (fn: (tx: typeof sql) => Promise<unknown>) =>
    sql.begin(async (tx) => { await tx`select set_config('kokpit.actor', 'token:omikron', true)`; await fn(tx as unknown as typeof sql); });
  const [mine] = await sql`select id from items where project_id = ${A.id} and kind = 'msg' and model = 'opus' limit 1`;
  await assert.rejects(asToken((tx) => tx`update items set model = 'fable' where id = ${mine.id}`), /zadal Martin|Martin/);
  await assert.rejects(asToken((tx) => tx`update items set model = null where id = ${mine.id}`), /zadal Martin/);
  await assert.rejects(asToken((tx) => tx`update items set model = 'fable' where project_id = ${A.id} and key = 's-1'`), /Model smí zvolit jen Martin/);
  await assert.rejects(asToken((tx) => tx`insert into items (project_id, kind, key, title, model) values (${A.id}, 'todo', 's-x', 'x', 'opus')`), /Model smí zvolit jen Martin/);
  // only known values and only on kinds that carry an instruction
  await assert.rejects(sql`update items set model = 'haiku' where id = ${mine.id}`, /check/);
  await assert.rejects(sql`insert into items (project_id, kind, key, title, model) values (${A.id}, 'tile', 't-x', 'x', 'opus')`, /items_model_kind/);
});

test("effort: travels with the model (message, decision, idea, task), Auto = no field, refused from a session", async () => {
  await postMartinMessage(sql, A.id, "Důkladně prosím.", null, [], null, { model: "opus", effort: "high" });
  await postMartinMessage(sql, A.id, "Jen úsilí.", null, [], null, { effort: "max" });
  for (const bad of ["High", "ultra", 3, ["low"]])
    await assert.rejects(postMartinMessage(sql, A.id, "x", null, [], null, { effort: bad }), (e: unknown) => e instanceof KokpitError && e.status === 400 && /^Effort:/.test(e.message));
  const msgs = new Map((await pending()).filter((p) => p.type === "msg").map((p) => [p.text, p]));
  assert.deepEqual([msgs.get("Důkladně prosím.")!.model, msgs.get("Důkladně prosím.")!.effort], ["opus", "high"]);
  assert.equal(msgs.get("Jen úsilí.")!.effort, "max");
  assert.ok(!("model" in msgs.get("Jen úsilí.")!));
  assert.ok(!("effort" in msgs.get("Udělej to pořádně.")!));
  // decision: with the answer, claim returns it, take back clears it
  await call("PUT", "/items", [{ key: "d-e", kind: "decision", title: "Přepsat?", body: DEC }]);
  let r = await row("d-e");
  await answerDecision(sql, r.id, "a", null, r.updated_at, null, { effort: "xhigh" });
  const p = (await pending()).find((x) => x.key === "d-e")!;
  assert.deepEqual([p.effort, "model" in p], ["xhigh", false]);
  r = await row("d-e");
  await answerDecision(sql, r.id, null, null, r.updated_at, null);
  r = await row("d-e");
  assert.deepEqual([r.model, r.effort], [null, null]);
  await answerDecision(sql, r.id, "a", null, r.updated_at, null, { model: "sonnet", effort: "low" });
  const c = await call("POST", "/items/d-e/claim", { answered_at: (await pending()).find((x) => x.key === "d-e")!.answered_at });
  assert.deepEqual([c.json.model, c.json.effort], ["sonnet", "low"]);
  // idea: only with Udělat
  await call("PUT", "/items", [{ key: "n-e", kind: "idea", title: "Návrh E", body: { skore: 5 } }]);
  r = await row("n-e");
  await answerDecision(sql, r.id, "nedelat", null, r.updated_at, null, { effort: "high" });
  assert.equal((await row("n-e")).effort, null);
  // task for Claude: stored, kept by an edit without the field
  await addTodo(sql, A.id, { title: "Úkol s úsilím", owner: "claude", effort: "medium" }, null);
  const [t] = await sql`select id, key, effort from items where project_id = ${A.id} and title = 'Úkol s úsilím'`;
  assert.equal(t.effort, "medium");
  await editTodo(sql, t.id, { title: "Úkol s úsilím", owner: "claude", area: null, due: null, note: null, model: "opus" }, null);
  assert.deepEqual([(await row(t.key)).model, (await row(t.key)).effort], ["opus", "medium"]);
  assert.equal((await pending()).find((x) => x.title === "Úkol s úsilím")!.effort, "medium");
  // a session cannot send or set it
  assert.equal((await call("POST", "/messages", { text: "Ahoj", effort: "max" })).status, 400);
  assert.equal((await call("PUT", "/items", [{ key: "s-e", kind: "todo", owner: "claude", title: "x", effort: "max" }])).status, 400);
  assert.equal((await call("POST", "/items/s-1/set", { effort: "max" })).status, 400);
  const asToken = (fn: (tx: typeof sql) => Promise<unknown>) =>
    sql.begin(async (tx) => { await tx`select set_config('kokpit.actor', 'token:omikron', true)`; await fn(tx as unknown as typeof sql); });
  await assert.rejects(asToken((tx) => tx`update items set effort = 'max' where project_id = ${A.id} and key = 's-1'`), /Důkladnost smí zvolit jen Martin/);
  await assert.rejects(asToken((tx) => tx`insert into items (project_id, kind, key, title, effort) values (${A.id}, 'todo', 's-y', 'x', 'low')`), /Důkladnost smí zvolit jen Martin/);
  await assert.rejects(asToken((tx) => tx`update items set effort = null where id = ${t.id}`), /zadal Martin/);
  await assert.rejects(sql`update items set effort = 'ultra' where id = ${t.id}`, /check/);
  await assert.rejects(sql`insert into items (project_id, kind, key, title, effort) values (${A.id}, 'tile', 't-e', 'x', 'low')`, /items_effort_kind/);
});

test("project work settings: a lasting state on the server, API reads it, /pending carries it beside the list", async () => {
  // never changed: auto, no time
  let g = await call("GET", "/settings");
  assert.equal(g.status, 200);
  assert.deepEqual(g.json.settings, { model: "auto", effort: "auto", changed_at: null });
  const p0 = await call("GET", "/pending");
  assert.ok(Array.isArray(p0.json.pending));
  assert.deepEqual(p0.json.settings, { model: "auto", effort: "auto", changed_at: null });
  // Martin switches: stored with a time; the same value again keeps the time (no false "change" for the watcher)
  const w1 = await setWorkSettings(sql, A.id, { model: "fable", effort: "max" }, null);
  assert.deepEqual([w1.model, w1.effort, typeof w1.at], ["fable", "max", "string"]);
  const w2 = await setWorkSettings(sql, A.id, { model: "fable", effort: "max" }, null);
  assert.equal(w2.at, w1.at);
  g = await call("GET", "/settings");
  assert.deepEqual([g.json.settings.model, g.json.settings.effort], ["fable", "max"]);
  assert.equal(Date.parse(g.json.settings.changed_at), Date.parse(w1.at!));
  assert.deepEqual((await call("GET", "/pending")).json.settings.model, "fable");
  // back to Auto: a new time
  await new Promise((ok) => setTimeout(ok, 20));
  const w3 = await setWorkSettings(sql, A.id, { model: null, effort: "high" }, null);
  assert.ok(Date.parse(w3.at!) > Date.parse(w1.at!));
  assert.deepEqual((await listWorkSettings(sql))[A.id], w3);
  // refused values, unknown keys, unknown project
  for (const bad of [{ model: "gpt" }, { effort: "turbo" }, { model: "opus", spech: 1 }, "opus"])
    await assert.rejects(setWorkSettings(sql, A.id, bad, null), (e: unknown) => e instanceof KokpitError && e.status === 400);
  await assert.rejects(setWorkSettings(sql, "00000000-0000-0000-0000-000000000000", {}, null), (e: unknown) => e instanceof KokpitError && e.status === 404);
  assert.deepEqual((await listWorkSettings(sql))[A.id], w3, "a refused switch changed nothing");
  // a session cannot switch them (no writing route; the column has its own check)
  assert.ok([404, 405].includes((await call("POST", "/settings", { model: "opus" })).status));
  assert.ok([404, 405].includes((await call("PUT", "/settings", { model: "opus" })).status));
  await assert.rejects(sql`update projects set work_effort = 'ultra' where id = ${A.id}`, /check/);
  const [a] = await sql`select action, detail from audit_log where project_id = ${A.id} and action = 'project.work' order by id desc limit 1`;
  assert.deepEqual(a.detail, { model: "auto", effort: "high" });
});
