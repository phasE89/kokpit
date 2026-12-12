-- 017: "Čísla · Přehled" (zakladatel 5. 12. 2026: a project's own dashboard inside Kokpit) — one ready-made board per
-- project sent by the session (PUT /api/v1/board): aggregates only (counts, per-day series, hex cells of the coverage
-- map, page names), never names of people, contacts or message text. Replaced whole on every send. Additive.
create table number_boards (
  project_id  uuid primary key references projects(id) on delete cascade,
  body        jsonb not null check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 262144),
  updated_at  timestamptz not null default now()
);
