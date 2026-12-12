-- 026: a project the owner just added is "being set up" until its session has looked through it and set its icon and
-- cards (owner, 9. 12. 2026: an hourglass instead of the icon and one calm panel instead of empty cards).
-- `projects.setup_done_at`, read against the current time (no scheduler):
--   null          = added, the session has not checked in yet (waits for it, however long);
--   a future time = the session checked in (first heartbeat + 30 minutes): done by itself at that time at the latest;
--   a past time   = done (the session said so, wrote its first content, the owner tapped "Zobrazit projekt i tak", or
--                   the 30 minutes ran out).
-- Every existing project counts as done; only the owner's "add a project" paths insert null (createProject, connect).
alter table projects add column setup_done_at timestamptz default now();
