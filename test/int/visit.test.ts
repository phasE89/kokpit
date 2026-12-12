/**
 * "Od tvé poslední návštěvy" (migration 024): the mark in `settings`, set on the first load and moved only by "Mám
 * přečteno"; what is before it stays out, after it comes in; archived projects never; work the owner settled himself is
 * not Claude's finished work.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";
import { VISIT_DAYS, VISIT_MAX, loadVisit, markVisit } from "../../src/lib/data/visit.ts";
import { closeWaiting, listProgress, reportProgress, settleWaiting } from "../../src/lib/data/progress.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const sql = getSql();
const ids: Record<string, string> = {};
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const MARK = 600; // the mark: ten hours ago

const item = (pid: string, kind: string, title: string, min: number, x: { owner?: string; by?: string; status?: string; body?: unknown; done?: number } = {}) =>
  sql`insert into items (project_id, kind, title, owner, created_by, status, body, created_at, done_at, answer, answered_at)
      values (${pid}, ${kind}, ${title}, ${x.owner ?? null}, ${x.by ?? "claude"}, ${x.status ?? "open"}, ${sql.json((x.body ?? {}) as never)},
              ${ago(min)}, ${x.done === undefined ? null : ago(x.done)},
              ${x.status === "answered" ? "ano" : null}, ${x.status === "answered" ? ago(min - 1) : null}) returning id::text`;

before(async () => {
  await sql`delete from projects`;
  for (const [slug, name] of [["mu", "Projekt Mí"], ["nu", "Projekt Ný"], ["xi", "Projekt Ksí"]]) {
    ids[slug] = (await createProject(sql, { slug, name, color: "#225566", color2: null, description: "", areas: [], links: [] }, null)).project.id;
  }
  const { mu, nu, xi } = ids;
  // before the mark: nothing of this is new
  await item(mu, "decision", "Staré rozhodnutí", MARK + 60);
  await item(mu, "msg", "Stará zpráva", MARK + 30, { status: "done", body: { text: "Stará zpráva" } });
  await item(mu, "decision", "Dávno hotové", MARK + 600, { status: "done", done: MARK + 120 });
  // after it
  await item(mu, "decision", "Nové rozhodnutí", 120);
  await item(mu, "decision", "Nové, už zodpovězené", 110, { status: "answered" });
  await item(mu, "todo", "Úkol od Clauda pro tebe", 100, { owner: "martin" });
  await item(mu, "todo", "Můj vlastní úkol", 90, { owner: "martin", by: "martin" });
  await item(mu, "idea", "Nový nápad", 80);
  // an old idea Claude built and now wants a verdict on: waits since its change
  const [built] = await item(mu, "idea", "Hotovo k posouzení", MARK + 3000, { body: { volby: { udelat: "Nasadit" } } });
  await sql`update items set title = title where id = ${built.id}`; // updated_at: now (the trigger)
  await item(mu, "decision", "Claude dokončil rozhodnutí", MARK + 900, { status: "done", done: 60 });
  await item(mu, "todo", "Claudův úkol hotový", MARK + 900, { owner: "claude", status: "done", done: 50 });
  await item(mu, "todo", "Můj úkol hotový", MARK + 900, { owner: "martin", by: "martin", status: "done", done: 40 });
  for (let k = 0; k < 3; k++) await item(mu, "msg", `Nová zpráva ${k}`, 30 - k, { status: "done", body: { text: "Nová" } });
  await item(mu, "msg", "Moje zpráva", 20, { by: "martin", status: "done", body: { text: "Moje" } });
  await item(nu, "msg", "Zpráva z Ný", 10, { status: "done", body: { text: "Ný" } });
  // archived: never
  await item(xi, "decision", "Archivní rozhodnutí", 5);
  await item(xi, "msg", "Archivní zpráva", 5, { status: "done", body: { text: "Archiv" } });
  await sql`update projects set archived_at = now() where id = ${xi}`;
});
after(async () => { await sql.end(); });

test("visit: no mark yet → nothing, and the mark is set to now", async () => {
  await sql`update settings set visit_mark = null`;
  const v = await loadVisit(sql);
  assert.equal(v.since, null);
  assert.deepEqual([v.waiting, v.done, v.messages], [[], [], []]);
  const [s] = await sql`select visit_mark from settings`;
  assert.ok(s.visit_mark);
  assert.ok(Date.now() - Date.parse(String(s.visit_mark)) < 60_000);
  assert.equal(v.mark, String(s.visit_mark));
  // a page load never moves it further
  await loadVisit(sql);
  assert.equal(String((await sql`select visit_mark from settings`)[0].visit_mark), v.mark);
});

test("visit: before the mark out, after it in; still waiting only; Claude's finished work; messages per project; no archive", async () => {
  await sql`update settings set visit_mark = ${ago(MARK)}`;
  const v = await loadVisit(sql);
  assert.equal(v.capped, false);
  assert.deepEqual(v.waiting.map((i) => i.title), ["Hotovo k posouzení", "Nový nápad", "Úkol od Clauda pro tebe", "Nové rozhodnutí"]);
  assert.equal(v.waitingTotal, 4);
  assert.deepEqual(v.waiting[0].body, { volby: { udelat: "Nasadit" } });
  assert.deepEqual(v.done.map((i) => i.title), ["Claudův úkol hotový", "Claude dokončil rozhodnutí"]);
  assert.equal(v.doneTotal, 2);
  assert.deepEqual(v.messages.map((m) => [m.projectId, m.n]), [[ids.nu, 1], [ids.mu, 3]]);
  // the dashboard carries it
  const d = await loadDashboard(sql);
  assert.deepEqual(d.visit?.waiting.map((i) => i.id), v.waiting.map((i) => i.id));
});

test("visit: a long absence looks back VISIT_DAYS at most; lists are bounded, the total counts all", async () => {
  await sql`update settings set visit_mark = ${ago(60 * 24 * (VISIT_DAYS + 3))}`;
  const v = await loadVisit(sql);
  assert.equal(v.capped, true);
  assert.ok(Math.abs(Date.parse(v.since as string) - (Date.now() - VISIT_DAYS * 86_400_000)) < 60_000);
  assert.ok(v.waiting.some((i) => i.title === "Staré rozhodnutí"));
  const [{ id }] = await sql`select id::text from projects where slug = 'nu'`;
  for (let k = 0; k < VISIT_MAX + 3; k++) await item(id, "decision", `Hromada ${k}`, 5);
  const w = await loadVisit(sql);
  assert.equal(w.waiting.length, VISIT_MAX);
  assert.equal(w.waitingTotal, VISIT_MAX + 3 + 5);
  await sql`delete from items where title like 'Hromada %'`;
});

test("Mám přečteno: the mark moves to what the page showed — never into the future, never back; bad input refused", async () => {
  await sql`update settings set visit_mark = ${ago(MARK)}`;
  await new Promise((r) => setTimeout(r, 20));
  const seen = new Date().toISOString();
  assert.ok(Math.abs(Date.parse(await markVisit(sql, seen)) - Date.parse(seen)) < 1000);
  const mark = String((await sql`select visit_mark from settings`)[0].visit_mark);
  const v = await loadVisit(sql);
  assert.deepEqual([v.waiting, v.done, v.messages], [[], [], []]);
  // an older page on another device does not move it back
  assert.equal(await markVisit(sql, ago(300)), mark);
  // a time in the future counts as now
  const future = new Date(Date.now() + 86_400_000).toISOString();
  assert.ok(Date.parse(await markVisit(sql, future)) <= Date.now() + 1000);
  for (const bad of ["", "včera", 42, null]) await assert.rejects(markVisit(sql, bad), (e) => e instanceof KokpitError && e.status === 400);
});

test("progress: work the owner settled is marked so (not Claude's); a new report of the session clears it", async () => {
  const pid = ids.mu;
  const [m] = await item(pid, "msg", "Udělej to", 3, { by: "martin", status: "done", body: { text: "Udělej to" } });
  await reportProgress(sql, pid, { item: m.id, veta: "Čeká na tvůj souhlas", stav: "ceka-na-tebe" });
  await reportProgress(sql, pid, { item: m.id, prace: "2", veta: "Čeká taky", stav: "ceka-na-tebe" });
  const row = async (slot: string) => (await listProgress(sql)).find((p) => p.itemId === m.id && p.slot === slot)!;
  assert.equal((await row("1")).settled, false);
  await closeWaiting(sql, (await row("1")).id, null);
  assert.deepEqual([(await row("1")).stav, (await row("1")).settled], ["hotovo", true]);
  await settleWaiting(sql, { projectId: pid });
  assert.deepEqual([(await row("2")).stav, (await row("2")).settled], ["hotovo", true]);
  // Claude reports it finished after all: his now
  await reportProgress(sql, pid, { item: m.id, veta: "Hotovo", stav: "hotovo" });
  assert.deepEqual([(await row("1")).stav, (await row("1")).settled], ["hotovo", false]);
});
