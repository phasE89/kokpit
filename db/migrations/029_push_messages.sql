-- 029: a push notification for every message from the session, with a switch (owner, 12. 12. 2026: he works through
-- Zprávy and the phone stayed silent when Claude answered — until now only a message that offers answers was pushed).
--
-- `settings.push_messages`: on = a plain message from a session is pushed too ("<Projekt>: Claude píše"); off = only
-- what waits on the owner, as before (docs/upozorneni.md). Settings → Upozornění → "Zprávy od Clauda".
alter table settings add column push_messages boolean not null default true;
