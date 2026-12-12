-- 015: Claude plan limits that ran out and came back — a quiet system line in every project's Zprávy and one push.
-- The watcher on Martin's computer reports them (POST /api/v1/limit, any project's token, fixed kinds only — no text);
-- Kokpit writes the wording itself. One row per (kind, window, reset time): two watchers or a restart cannot double it.
-- warning (90 %) is stored always, shown and pushed only when settings.limit_warn is on (default off).
create table limit_events (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('exhausted', 'restored', 'warning')),
  win         text not null check (win in ('five_hour', 'week')),
  resets_at   timestamptz,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index limit_events_once on limit_events (kind, win, coalesce(resets_at, 'epoch'::timestamptz))
  where kind <> 'restored';
create index limit_events_recent on limit_events (created_at desc);

alter table settings add column limit_warn boolean not null default false;
