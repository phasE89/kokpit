-- 002: database guard for what a project session (API token) may do, and answers that never outlive their decision.
--
-- The API runs every write in a transaction that first sets `kokpit.actor` = 'token:<slug>' (set_config(..., true),
-- transaction-local). For that actor the trigger below refuses:
--   * inserting a row with created_by = 'martin' (a session must never be able to fake "Martin's instruction");
--   * changing anything on a row created by Martin except status (open / working / done) and result;
--   * changing created_by, kind, key or project_id of any row;
--   * writing an answer (answer, answer_note, answered_at) — only clearing it is allowed;
--   * setting status 'answered' other than giving back a claimed decision (working → answered).
-- Martin's own actions and direct SQL by the operator run without the setting and are not limited here.
--
-- Answers: whenever a decision leaves 'answered' for anything but being claimed ('working'), or becomes 'open', the
-- answer is cleared. answered → working → done keeps it (the record of what was executed).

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

  if new.kind = 'decision' and (new.title is distinct from old.title or new.body is distinct from old.body) then
    if old.status in ('working', 'done') then
      raise exception 'Rozhodnutí už Claude provádí nebo je hotové — znění měnit nejde, založ novou položku.'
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

create or replace function items_before_insert() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('kokpit.actor', true), '') like 'token:%' then
    if new.created_by = 'martin' then
      raise exception 'Relace nesmí zakládat položky za Martina.' using errcode = 'P0001';
    end if;
    if new.answer is not null or new.answered_at is not null or new.status = 'answered' then
      raise exception 'Odpověď smí zapsat jen Martin.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger items_before_insert before insert on items for each row execute function items_before_insert();

-- login attempts: NULL ok = being verified right now (counted against the IP, not as a global failure)
alter table login_attempts alter column ok drop not null;
create index login_attempts_pending on login_attempts (at) where ok is null;
