-- 013: the project's work settings — "Kdo to udělá" (model) and "Effort" — as a lasting state of the project, not of one
-- message: what Martin picks applies on every device and to all further messages, answers and tasks until he switches
-- it back. The session reads it (GET /api/v1/settings, /pending → `settings`) and hands work to helpers with it; the
-- running main session itself is switched only by Martin (/model, /effort in its terminal).
-- items.model / items.effort (011, 012) stay: each message / answer / task keeps the value valid when it was sent.
-- Additive: nullable columns; null = auto. work_settings_at = when Martin last changed it (the watcher reports it once).

alter table projects add column work_model text check (work_model is null or work_model in ('sonnet', 'opus', 'fable'));
alter table projects add column work_effort text check (work_effort is null or work_effort in ('low', 'medium', 'high', 'xhigh', 'max'));
alter table projects add column work_settings_at timestamptz;
