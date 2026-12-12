/**
 * Jira tickets through the session API (kind 'ticket'): created, listed, validated, closed by /set; project tabs:
 * the data function and the database constraint.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject, setProjectTabs } from "../../src/lib/data/projects.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let P: { id: string; token: string };
let n = 0;
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.70.0.${++n % 250}`, authorization: `Bearer ${P.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const ticket = { key: "j-WEB-1234", kind: "ticket", title: "Polsko naživo na mapě tras", body: { jira: "WEB-1234", stav: "review", priorita: "High", odkaz: "https://jira.example/browse/WEB-1234", pr: "https://github.com/example/x/pull/12", zmeneno: "2026-12-01" } };

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "kappa", name: "Projekt Kappa", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  P = { id: a.project.id, token: a.token };
});
after(async () => { await sql.end(); });

test("a ticket is written, listed and in the first load; unchanged = no write", async () => {
  const r = await call("PUT", "/items", [ticket]);
  assert.equal(r.status, 200);
  assert.equal(r.json.results[0].action, "created");
  assert.equal((await call("PUT", "/items", [ticket])).json.results[0].action, "unchanged");
  const list = (await call("GET", "/items?kind=ticket")).json.items as { key: string; body: Record<string, unknown> }[];
  assert.deepEqual(list.map((i) => i.key), ["j-WEB-1234"]);
  assert.equal(list[0].body.stav, "review");
  const d = await loadDashboard(sql);
  const it = d.projects.find((p) => p.project.id === P.id)!.items.find((i) => i.kind === "ticket")!;
  assert.equal(it.body.jira, "WEB-1234");
  // moved in Jira: the session upserts the new state
  assert.equal((await call("PUT", "/items", [{ ...ticket, body: { ...ticket.body, stav: "moje" } }])).json.results[0].action, "updated");
});

test("validation: all or nothing, https only, known states", async () => {
  const bad = await call("PUT", "/items", [
    { ...ticket, key: "j-1", body: { ...ticket.body, odkaz: "javascript:alert(1)" } },
    { ...ticket, key: "j-2", body: { ...ticket.body, stav: "hotovo" } },
    { ...ticket, key: "j-3", body: { ...ticket.body, jira: "nic" } },
    { ...ticket, key: "j-4", body: { ...ticket.body, pr: "http://github.com/x" } },
  ]);
  assert.equal(bad.status, 400);
  const p = (bad.json.error.details as { path: string }[]).map((d) => d.path).sort();
  assert.deepEqual(p, ["items[0].body.odkaz", "items[1].body.stav", "items[2].body.jira", "items[3].body.pr"]);
  const [{ c }] = await sql`select count(*)::int as c from items where project_id = ${P.id} and kind = 'ticket'`;
  assert.equal(c, 1);
});

test("done or dropped closes it (gone from the tab)", async () => {
  const r = await call("POST", "/items/j-WEB-1234/set", { status: "done" });
  assert.equal(r.status, 200);
  assert.equal(r.json.item.status, "done");
  assert.equal((await call("POST", "/items/j-WEB-1234/set", { status: "working" })).status, 400);
  assert.equal((await call("POST", "/items/j-WEB-1234/set", { status: "dropped" })).json.item.status, "dropped");
});

test("project tabs: cleaned, saved, the database refuses unknown ones", async () => {
  assert.deepEqual(await setProjectTabs(sql, P.id, ["jira", "zpravy", "ukoly", "xx"], null), ["ted", "zpravy", "ukoly", "jira"]);
  const d = await loadDashboard(sql);
  assert.deepEqual(d.projects.find((p) => p.project.id === P.id)!.project.tabs, ["ted", "zpravy", "ukoly", "jira"]);
  await assert.rejects(sql`update projects set tabs = array['ted', 'tajne'] where id = ${P.id}`);
  await sql`update projects set tabs = null where id = ${P.id}`;
  assert.equal((await loadDashboard(sql)).projects.find((p) => p.project.id === P.id)!.project.tabs, null);
});
