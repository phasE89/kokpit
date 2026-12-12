/**
 * Přehled's feed in the first load (`loadOverviewFeed`): bounded per project and in all, only Claude's messages, only
 * active projects, ideas only while they await review, bodies cut short (no images, no long texts).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { FEED_MAX, FEED_PER_PROJECT, loadDashboard, loadOverviewFeed } from "../../src/lib/data/load.ts";

const sql = getSql();
const ids: Record<string, string> = {};
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

before(async () => {
  await sql`delete from projects`;
  for (const [slug, name] of [["iota", "Projekt Iota"], ["kappa", "Projekt Kappa"], ["lambda", "Projekt Lambda"]]) {
    const p = await createProject(sql, { slug, name, color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
    ids[slug] = p.project.id;
  }
  const msg = (pid: string, who: "claude" | "martin", text: string, min: number, extra: Record<string, unknown> = {}) =>
    sql`insert into items (project_id, kind, title, body, status, created_by, created_at) values
      (${pid}, 'msg', ${text.slice(0, 120)}, ${sql.json({ text, ...extra } as never)}, 'done', ${who}, ${ago(min)})`;
  // Iota: ten of Claude's messages (more than one project may bring), one long with an image, Martin's newest of all
  for (let k = 0; k < 10; k++) await msg(ids.iota, "claude", `Zpráva ${k}`, 100 - k);
  await msg(ids.iota, "claude", `**Dlouhá** zpráva: ${"slovo ".repeat(80)}`, 50, { obrazky: [{ asset: "00000000-0000-0000-0000-000000000000", popis: "x" }] });
  await msg(ids.iota, "martin", "Moje vlastní zpráva", 1);
  // Kappa: a few, Lambda (archived below): the newest of all
  for (let k = 0; k < 9; k++) await msg(ids.kappa, "claude", `Kappa ${k}`, 60 - k);
  await msg(ids.lambda, "claude", "Z archivu", 0);
  for (let k = 0; k < 8; k++)
    await sql`insert into items (project_id, kind, title, result, status, created_at) values (${ids.iota}, 'log', ${`Záznam ${k}`}, ${"výsledek ".repeat(40)}, 'done', ${ago(200 - k)})`;
  await sql`insert into items (project_id, kind, title, status, created_at) values (${ids.lambda}, 'log', 'Archivní záznam', 'done', ${ago(0)})`;
  // ideas: eight await review in Iota, one without own captions (a plain proposal), one already answered
  for (let k = 0; k < 8; k++)
    await sql`insert into items (project_id, kind, key, grp, title, body, status) values (${ids.iota}, 'idea', ${`p-${k}`}, 'Hotovo k posouzení', ${`Návrh ${k}`},
      ${sql.json({ skore: 7, prinos: "přínos ".repeat(60), volby: { udelat: "Nasadit", nedelat: "Zahodit" }, oddily: [{ nadpis: "A", text: "dlouhý text" }] } as never)}, 'open')`;
  await sql`insert into items (project_id, kind, key, title, body, status) values (${ids.iota}, 'idea', 'n-1', 'Obyčejný návrh', ${sql.json({ skore: 5 } as never)}, 'open')`;
  await sql`insert into items (project_id, kind, key, title, body, status, answer, answered_at) values (${ids.kappa}, 'idea', 'n-2', 'Zodpovězený', ${sql.json({ volby: { udelat: "Nasadit" } } as never)}, 'answered', 'udelat', now())`;
  await sql`update projects set archived_at = now() where id = ${ids.lambda}`;
});
after(async () => { await sql.end(); });

test("overview feed: Claude's messages only, bounded per project and in all, newest first, no archived project", async () => {
  const f = await loadOverviewFeed(sql);
  assert.ok(f.messages.length <= FEED_MAX);
  assert.equal(f.messages.length, Math.min(FEED_MAX, 2 * FEED_PER_PROJECT));
  assert.ok(f.messages.every((m) => m.kind === "msg" && m.createdBy === "claude"));
  assert.ok(!f.messages.some((m) => m.projectId === ids.lambda));
  for (const pid of [ids.iota, ids.kappa]) assert.ok(f.messages.filter((m) => m.projectId === pid).length <= FEED_PER_PROJECT);
  const times = f.messages.map((m) => m.createdAt);
  assert.deepEqual(times, [...times].sort().reverse());
  // the body: only the start of the text, as one plain line — no images, no Markdown
  const long = f.messages.find((m) => String(m.body.text).startsWith("Dlouhá"));
  assert.ok(long);
  assert.deepEqual(Object.keys(long.body), ["text"]);
  assert.ok(String(long.body.text).length <= 160 && String(long.body.text).endsWith("…"));
  assert.ok(f.messages.every((m) => m.title.length <= 140));
});

test("overview feed: log lines bounded and cut short; ideas only while awaiting review, with the count per project", async () => {
  const f = await loadOverviewFeed(sql);
  assert.equal(f.log.length, FEED_PER_PROJECT);
  assert.ok(f.log.every((l) => l.kind === "log" && l.projectId === ids.iota && (l.result ?? "").length <= 160));
  assert.equal(f.log[0].title, "Záznam 7");
  assert.equal(f.ideas.length, FEED_PER_PROJECT);
  assert.ok(f.ideas.every((i) => i.projectId === ids.iota && i.key?.startsWith("p-")));
  assert.deepEqual(f.ideasWaiting, { [ids.iota]: 8 });
  // the card's few fields only: no sections, the benefit cut short
  assert.ok(f.ideas.every((i) => i.body.oddily === undefined && String(i.body.prinos).length <= 160 && i.body.skore === 7));
  assert.deepEqual(f.ideas[0].body.volby, { udelat: "Nasadit", nedelat: "Zahodit" });
});

test("overview feed: comes with the dashboard, and messages still stay out of the projects' items", async () => {
  const d = await loadDashboard(sql);
  assert.ok(d.overview);
  assert.equal(d.overview.messages.length, (await loadOverviewFeed(sql)).messages.length);
  assert.ok(!d.projects.flatMap((p) => p.items).some((i) => i.kind === "msg" || i.kind === "log" || i.kind === "idea"));
});
