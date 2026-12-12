/**
 * Local only: project "zatez" filled to the API limits (300 open items, ~5 MB of bodies, 2 000 log rows,
 * 200 metric series with ~3 years of daily history) — to measure how big the first page load gets.
 *   node scripts/stress-fill.ts
 */
import postgres from "postgres";
import { randomBytes } from "node:crypto";
import { loadEnv } from "./env.ts";

loadEnv();
const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) { console.error("jen lokálně"); process.exit(1); }
const sql = postgres(url, { max: 1, onnotice: () => {} });
const words = "rozhodnutí vedoucí oddíl výlet trasa termín chata sraz souhlas návrh důvod".split(" ");
const text = (n: number) => Array.from({ length: n }, (_, i) => words[i % words.length]).join(" ").slice(0, n);
const img = () => `data:image/jpeg;base64,${randomBytes(15_000).toString("base64")}`;
await sql.begin(async (tx) => {
  await tx`delete from projects where slug = 'zatez'`;
  const [p] = await tx`insert into projects (slug, name, color, areas) values ('zatez', 'Zátěž', '#884422',
    ${tx.json([{ code: "A", label: "A", flag: null }, { code: "B", label: "B", flag: null }] as never)}) returning id`;
  const items: Record<string, unknown>[] = [];
  for (let i = 0; i < 100; i++) items.push({ kind: "decision", key: `d${i}`, title: `Rozhodnutí ${i} ${text(200)}`.slice(0, 300),
    body: { dopad: text(280), co: text(3000), navrh: text(3000), proc: text(3000), text: text(8000), obrazky: [{ popis: "a", src: img() }, { popis: "b", src: img() }],
      options: [{ id: "a", label: "Ano", tone: "primary" }, { id: "b", label: "Ne" }] } });
  for (let i = 0; i < 200; i++) items.push({ kind: i % 2 ? "todo" : "event", key: `t${i}`, owner: "martin", title: `Úkol ${i} ${text(200)}`.slice(0, 300),
    due: "2026-12-01", body: { poznamka: text(1800) } });
  await tx`insert into items (project_id, kind, key, owner, title, body, due)
    select ${p.id}, x.kind, x.key, case when x.kind = 'todo' then 'martin' end, x.title, x.body, x.due
    from jsonb_to_recordset(${tx.json(items as never)}) as x(kind text, key text, title text, body jsonb, due date)`;
  await tx`insert into items (project_id, kind, title, result, status)
    select ${p.id}, 'log', 'Záznam č. ' || g || ' ' || ${text(200)}, ${text(400)}, 'done' from generate_series(1, 2000) g`;
  await tx`insert into metrics (project_id, key, area, label, value, sort)
    select ${p.id}, 'm' || (g / 3), (array['', 'A', 'B'])[g % 3 + 1], 'Číslo ' || (g / 3), g, g / 3 from generate_series(0, 199) g`;
  await tx`insert into metric_points (project_id, key, area, day, value)
    select ${p.id}, m.key, m.area, current_date - d, d from metrics m, generate_series(0, 1095) d where m.project_id = ${p.id}`;
  const [s] = await tx`select pg_size_pretty(sum(octet_length(body::text))) as b, count(*) as n from items where project_id = ${p.id} and kind <> 'log'`;
  console.log(`zatez: ${s.n} položek, body ${s.b}`);
});
await sql.end();
void randomBytes;
