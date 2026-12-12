-- 022: answering Claude Code's permission prompts from Kokpit. The `PermissionRequest` hook on the owner's computer
-- (`kokpit.py permit`) builds what the owner sees (`summary`: the exact command, or a file path with a diff) and asks
-- here; the owner allows once or denies on the page; the hook takes the answer exactly once (answered → consumed).
-- Its own table and protocol — never an item: a session's token creates and reads its project's requests, it can
-- never answer one. Every transition is one conditional UPDATE; a row past `expires_at` counts as expired everywhere.
create table permit_requests (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references projects(id) on delete cascade,
  nonce        text not null check (nonce ~ '^[A-Za-z0-9_-]{22,64}$'),
  tool         text not null check (char_length(tool) between 1 and 80),
  summary      text not null check (char_length(summary) between 1 and 8000),
  kind         text not null check (kind in ('command', 'edit', 'other')),
  status       text not null default 'pending' check (status in ('pending', 'answered', 'consumed', 'withdrawn', 'expired')),
  answer       text check (answer in ('allow', 'deny')),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '120 seconds',
  answered_at  timestamptz,
  consumed_at  timestamptz,
  check (status <> 'pending' or answer is null),
  check (status not in ('answered', 'consumed') or (answer is not null and answered_at is not null))
);
create index permit_requests_project_status on permit_requests (project_id, status);

-- The owner's switch (Nastavení): off = no request is accepted and none can be answered.
alter table settings add column remote_permits boolean not null default true;

-- The checkbox on the connect confirmation: its value goes back to `kokpit.py connect` (the local opt-in).
alter table connect_requests add column permits boolean not null default false;
