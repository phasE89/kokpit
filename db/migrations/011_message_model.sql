-- 011: "kdo to má udělat" — the model Martin picks when he writes to a session (Auto = null, the orchestrator decides).
--
-- items.model: 'sonnet' | 'opus' | 'fable' or null. Meaning by kind:
--   * msg (Martin's message), todo (Martin's task for Claude): the model for that message / task;
--   * decision, idea: the model that goes with Martin's answer — it lives and dies with the answer (cleared together).
-- It is an instruction to the orchestrator (which model to hand the work to; 'fable' = explicit permission), so it is
-- Martin's word like an answer: a project session (actor token:<slug>) may never write it, only clear it with an answer.
-- Additive: the column is nullable, old code never touches it; the two trigger functions gain the model rules only.

alter table items add column model text
  check (model is null or model in ('sonnet', 'opus', 'fable'));
alter table items add constraint items_model_kind check (model is null or kind in ('msg', 'todo', 'decision', 'idea'));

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
         or new.grp is distinct from old.grp or new.sort is distinct from old.sort or new.model is distinct from old.model then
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
    if new.model is distinct from old.model and new.model is not null then
      raise exception 'Model smí zvolit jen Martin.' using errcode = 'P0001';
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
    -- the model of a decision / idea belongs to the answer; a todo's model is its own and stays
    if new.kind in ('decision', 'idea') then
      new.model := null;
    end if;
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
    if new.model is not null then
      raise exception 'Model smí zvolit jen Martin.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
