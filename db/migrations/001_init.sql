-- Kokpit: initial schema. Docs: docs/datovy-model.md
-- Runs inside one transaction from scripts/migrate.ts.

-- ---------------------------------------------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------------------------------------------
create table projects (
  id               uuid primary key default gen_random_uuid(),
  slug             text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$'),
  name             text not null check (char_length(name) between 1 and 80),
  color            text not null default '#4B55C8' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  color2           text check (color2 ~ '^#[0-9A-Fa-f]{6}$'),
  description      text not null default '' check (char_length(description) <= 300),
  sort             integer not null default 0,
  -- [{code, label, flag?}] — "oblasti" of the project (e.g. countries); empty = one plan for everything
  areas            jsonb not null default '[]'::jsonb
                   check (jsonb_typeof(areas) = 'array' and jsonb_array_length(areas) <= 12 and octet_length(areas::text) <= 4000),
  -- [{label, href}]
  links            jsonb not null default '[]'::jsonb
                   check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 30 and octet_length(links::text) <= 8000),
  primary_metric   text check (char_length(primary_metric) <= 60),
  -- API token of the project's Claude session: only sha256(token) is stored; the token itself is shown once.
  token_hash       text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint       text check (char_length(token_hint) <= 8),
  token_created_at timestamptz,
  heartbeat_at     timestamptz,
  archived_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------------------------
-- Items: decision | todo | plan | event | tile | log
-- ---------------------------------------------------------------------------------------------------------------
create table items (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references projects(id) on delete cascade,
  kind         text not null check (kind in ('decision', 'todo', 'plan', 'event', 'tile', 'log')),
  key          text check (key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$'),
  owner        text check (owner in ('martin', 'claude')),
  area         text check (area ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$'),
  grp          text check (char_length(grp) between 1 and 80),
  title        text not null check (char_length(title) between 1 and 300),
  body         jsonb not null default '{}'::jsonb
               check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 307200),
  status       text not null default 'open' check (status in ('open', 'answered', 'working', 'done', 'dropped')),
  priority     smallint not null default 0 check (priority between 0 and 2),
  due          date,
  sort         integer not null default 0,
  answer       text check (char_length(answer) between 1 and 80),
  answer_note  text check (char_length(answer_note) <= 2000),
  answered_at  timestamptz,
  result       text check (char_length(result) <= 4000),
  done_at      timestamptz,
  created_by   text not null default 'claude' check (created_by in ('martin', 'claude')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint items_answered_is_decision check (status <> 'answered' or kind = 'decision'),
  constraint items_answered_has_answer check (status <> 'answered' or (answer is not null and answered_at is not null)),
  constraint items_todo_has_owner check (kind <> 'todo' or owner is not null)
);
create unique index items_project_key on items (project_id, key) where key is not null;
create index items_project_kind_status on items (project_id, kind, status);
create index items_pending on items (project_id, status) where status in ('answered', 'open');

-- Every write moves updated_at (Martin's page sends it back with an answer — a stale page is refused).
-- Decisions: a changed wording of an answered decision drops the answer (the old answer must not stay with new
-- wording); a changed wording of a decision Claude is executing or has finished is refused.
create function items_before_update() returns trigger language plpgsql as $$
begin
  if new.kind = 'decision' and (new.title is distinct from old.title or new.body is distinct from old.body) then
    if old.status in ('working', 'done') then
      raise exception 'Rozhodnutí už Claude provádí nebo je hotové — znění měnit nejde, založ novou položku.'
        using errcode = 'P0001';
    elsif old.status = 'answered' and new.status = 'answered' then
      new.status := 'open';
      new.answer := null;
      new.answer_note := null;
      new.answered_at := null;
    end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger items_before_update before update on items for each row execute function items_before_update();

create function touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger projects_touch before update on projects for each row execute function touch_updated_at();

-- ---------------------------------------------------------------------------------------------------------------
-- Metrics: current values + daily history
-- ---------------------------------------------------------------------------------------------------------------
create table metrics (
  project_id  uuid not null references projects(id) on delete cascade,
  key         text not null check (key ~ '^[a-z0-9][a-z0-9_.-]{0,59}$'),
  -- '' = the whole project; otherwise an area code
  area        text not null default '' check (area = '' or area ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$'),
  label       text not null check (char_length(label) between 1 and 80),
  grp         text not null default '' check (char_length(grp) <= 60),
  value       double precision not null,
  unit        text not null default '' check (char_length(unit) <= 16),
  -- which direction is good (colour of the change): up | down | none
  good        text not null default 'up' check (good in ('up', 'down', 'none')),
  sort        integer not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (project_id, key, area)
);

create table metric_points (
  project_id  uuid not null references projects(id) on delete cascade,
  key         text not null check (key ~ '^[a-z0-9][a-z0-9_.-]{0,59}$'),
  area        text not null default '' check (area = '' or area ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$'),
  day         date not null,
  value       double precision not null,
  primary key (project_id, key, area, day)
);

-- ---------------------------------------------------------------------------------------------------------------
-- Auth: session epoch ("odhlásit všude"), login attempts, generic rate buckets
-- ---------------------------------------------------------------------------------------------------------------
create table settings (
  id             integer primary key default 1 check (id = 1),
  session_epoch  integer not null default 1,
  updated_at     timestamptz not null default now()
);
insert into settings default values;

create table login_attempts (
  id   bigint generated always as identity primary key,
  at   timestamptz not null default now(),
  ip   text not null check (char_length(ip) <= 64),
  ok   boolean not null
);
create index login_attempts_at on login_attempts (at desc);
create index login_attempts_ip_at on login_attempts (ip, at desc);

create table rate_buckets (
  bucket        text not null check (char_length(bucket) <= 120),
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (bucket, window_start)
);

-- ---------------------------------------------------------------------------------------------------------------
-- Audit log: who (martin / project:<slug> / anon), when, what
-- ---------------------------------------------------------------------------------------------------------------
create table audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       text not null check (actor ~ '^(martin|anon|project:[a-z0-9-]{1,40})$'),
  project_id  uuid references projects(id) on delete set null,
  action      text not null check (char_length(action) between 1 and 60),
  item_key    text check (char_length(item_key) <= 200),
  detail      jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 4000),
  ip          text check (char_length(ip) <= 64)
);
create index audit_log_at on audit_log (at desc);
