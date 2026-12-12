-- 004: ideas (kind 'idea' — the project's backlog of proposals, answered like decisions: udelat | pozdeji | nedelat)
-- and image assets stored as files (uploaded by a project session, served only to the signed-in owner).

alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('decision', 'todo', 'plan', 'event', 'tile', 'log', 'idea'));
alter table items drop constraint items_answered_is_decision;
alter table items add constraint items_answered_is_decision check (status <> 'answered' or kind in ('decision', 'idea'));
create index items_project_ideas on items (project_id) where kind = 'idea';

create or replace function items_before_update() returns trigger language plpgsql as $$
declare
  actor text := coalesce(current_setting('kokpit.actor', true), '');
begin
  if actor like 'token:%' then
    if new.created_by is distinct from old.created_by or new.kind is distinct from old.kind
       or new.key is distinct from old.key or new.project_id is distinct from old.project_id then
      raise exception 'Relace nesmí měnit autora, druh ani klíč položky.' using errcode = 'P0001';
    end if;
    if old.created_by = 'martin' then
      if new.title is distinct from old.title or new.body is distinct from old.body or new.owner is distinct from old.owner
         or new.area is distinct from old.area or new.due is distinct from old.due or new.priority is distinct from old.priority
         or new.grp is distinct from old.grp or new.sort is distinct from old.sort then
        raise exception 'Položku zadal Martin — relace smí měnit jen stav a výsledek.' using errcode = 'P0001';
      end if;
      if new.status is distinct from old.status and new.status not in ('open', 'working', 'done') then
        raise exception 'Položku zadal Martin — relace ji nesmí zrušit.' using errcode = 'P0001';
      end if;
    end if;
    if (new.answer is distinct from old.answer and new.answer is not null)
       or (new.answer_note is distinct from old.answer_note and new.answer_note is not null)
       or (new.answered_at is distinct from old.answered_at and new.answered_at is not null) then
      raise exception 'Odpověď smí zapsat jen Martin.' using errcode = 'P0001';
    end if;
    if new.status = 'answered' and old.status not in ('answered', 'working') then
      raise exception 'Do stavu answered jde jen vrátit převzaté rozhodnutí.' using errcode = 'P0001';
    end if;
  end if;

  -- wording of a decision or an idea; an idea's `stav_poznamka` is a status note, not wording
  if (new.kind = 'decision' and (new.title is distinct from old.title or new.body is distinct from old.body))
     or (new.kind = 'idea' and (new.title is distinct from old.title or (new.body - 'stav_poznamka') is distinct from (old.body - 'stav_poznamka'))) then
    if old.status in ('working', 'done') then
      raise exception '% už Claude provádí nebo je hotové — znění měnit nejde, založ novou položku.', (case when new.kind = 'idea' then 'Návrh' else 'Rozhodnutí' end)
        using errcode = 'P0001';
    elsif old.status = 'answered' and new.status = 'answered' then
      new.status := 'open';
    end if;
  end if;

  if (old.status = 'answered' and new.status not in ('answered', 'working')) or (new.status = 'open' and old.status <> 'open') then
    new.answer := null;
    new.answer_note := null;
    new.answered_at := null;
  end if;

  new.updated_at := clock_timestamp();
  return new;
end $$;


create table assets (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  mime        text not null check (mime = 'image/webp'),
  data        bytea not null check (octet_length(data) <= 409600),
  thumb       bytea not null check (octet_length(thumb) <= 65536),
  width       integer not null check (width between 1 and 4096),
  height      integer not null check (height between 1 and 4096),
  bytes       integer not null,
  hash        text not null check (hash ~ '^[0-9a-f]{16}$'),
  created_at  timestamptz not null default now()
);
create index assets_project on assets (project_id, created_at);
