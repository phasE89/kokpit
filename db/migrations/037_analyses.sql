-- 037: "Rozbor dne" on top of the Čísla tab (21. 12. 2026): one short written analysis a day per project, sent by its
-- session (PUT /api/v1/rozbor, src/lib/board.ts validateAnalysis) — the same day again replaces it; the page shows
-- the last 14, the server keeps 60 days. Text only, never names of people or contacts. Additive.
create table number_analyses (
  project_id  uuid not null references projects(id) on delete cascade,
  den         date not null,
  body        jsonb not null check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 16384),
  updated_at  timestamptz not null default now(),
  primary key (project_id, den)
);
