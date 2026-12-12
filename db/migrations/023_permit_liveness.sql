-- 023: a permission request waits until the owner answers it — no two-minute limit any more. Instead of a deadline,
-- liveness: every poll of the hook (`GET /api/v1/permits/{id}`) sets `seen_at`; a pending request not seen for 45 s
-- is gone (the terminal prompt was answered there, Claude exited, the computer sleeps): not shown, not answerable,
-- until its hook asks again. `expires_at` stays only as a far backstop (7 days, as long as a row is kept at all).
alter table permit_requests add column seen_at timestamptz not null default now();
alter table permit_requests alter column expires_at set default now() + interval '7 days';
-- rows of the old protocol already past their two minutes count as expired; the column says so too
update permit_requests set status = 'expired' where status in ('pending', 'answered') and expires_at <= now();
