-- 031: a question in Zprávy stays open until the owner answers it (owner, 15. 12. 2026: "stává se mi, že přehlédnu,
-- že po mě něco chceš").
--
-- A session's message with quick replies (`body.odpovedi`) is a question. Until now the page offered the replies only
-- while that message was the last one of the thread: one more message from the session and the question was a plain
-- bubble among the others. From now on `items.answered_at` says when the owner answered such a message (a reply to it)
-- or put it aside ("Jinak…"); null = it still waits, wherever it is in the thread. No new column: `answered_at` is
-- there since 001 and only the owner may write it (the actor guard, 002) — a session can ask, never answer for him.
--
-- Questions asked before this migration: all but the last message of a project are closed, which is exactly what the
-- page showed until now (replies only under the last message).
update items q set answered_at = now()
 where q.kind = 'msg' and q.created_by = 'claude' and q.answered_at is null and q.body->'odpovedi'->0 is not null
   and exists (select 1 from items n where n.project_id = q.project_id and n.kind = 'msg' and n.created_at > q.created_at);

-- the open questions of a project (asked with every poll of an open Zprávy tab): a handful of rows by this index
create index items_open_questions on items (project_id, created_at)
  where kind = 'msg' and created_by = 'claude' and answered_at is null and body->'odpovedi'->0 is not null;
