-- 016: how the work on something Martin wrote is going ("stav práce u zprávy", zakladatel 4. 12. 2026). The project's
-- session reports it (POST /api/v1/progress, the project's own token, only for its own items): a state, one short
-- sentence, an optional percentage (an estimate) and a few steps. One message can carry several pieces of work
-- (Martin often writes three things at once): one row per (item, slot). Shown under the message in Zprávy and
-- gathered in "Právě se dělá". Additive: nothing else reads or changes it.
create table progress (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  item_id     uuid not null references items(id) on delete cascade,
  slot        text not null default '1' check (slot ~ '^[a-z0-9][a-z0-9-]{0,23}$'),
  stav        text not null check (stav in ('ceka', 'dela', 'hotovo', 'ceka-na-tebe', 'odlozeno')),
  veta        text not null check (char_length(veta) between 1 and 120),
  pct         smallint check (pct between 0 and 100),
  kroky       jsonb not null default '[]'::jsonb
              check (jsonb_typeof(kroky) = 'array' and jsonb_array_length(kroky) <= 12 and octet_length(kroky::text) <= 4000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (item_id, slot)
);
create index progress_project_recent on progress (project_id, updated_at desc);
