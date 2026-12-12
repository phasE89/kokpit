-- 005: messages between Martin and the project's Claude session (kind 'msg').
--
-- A message is an item: body.text, author = created_by. Claude's messages are stored closed (status 'done') so they
-- never count as open work; Martin's stay 'open' until the session marks them seen ('done'), which is what /pending
-- reads. The session guard of 002 already refuses a session inserting created_by = 'martin' and changing anything on
-- Martin's rows but status/result; this migration adds that a session cannot delete his rows either.
-- projects.messages_seen_at = when Martin last opened the Zprávy tab (unread = Claude's messages after it).

alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('decision', 'todo', 'plan', 'event', 'tile', 'log', 'idea', 'msg'));
create index items_project_msgs on items (project_id, created_at desc) where kind = 'msg';

alter table projects add column messages_seen_at timestamptz;

create or replace function items_before_delete() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('kokpit.actor', true), '') like 'token:%' and old.created_by = 'martin' then
    raise exception 'Položku zadal Martin — relace ji nesmí smazat.' using errcode = 'P0001';
  end if;
  return old;
end $$;
create trigger items_before_delete before delete on items for each row execute function items_before_delete();
