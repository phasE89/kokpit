-- 032: a session closes its own question once it has judged the owner's message an answer (owner, 15. 12. 2026:
-- "má u té zprávy viset, dokud agent nevyhodnotí, že jsem mu odpověděl, ať už zprávou, nebo tlačítkem").
--
-- Since 031 a question (a session's message with `body.odpovedi`) waits until `items.answered_at` is set, and only the
-- owner could set it (the actor guard, 002): with a reply to it. But he also answers in his own words, in a message
-- that is no reply to anything — and whether such a message answers the question only its reader can tell. For a few
-- hours the page guessed ("typed while the question is the last message = an answer") and closed questions he had not
-- answered. So the page no longer guesses, and the session that asked says when it has its answer
-- (POST /api/v1/messages/{id}/answered).
--
-- The guard therefore lets a session write `answered_at` on exactly one kind of row: a question of its own project
-- that still waits (kind msg, written by the session, non-empty body.odpovedi, answered_at null), changing nothing
-- else of it — the whole row but `answered_at` (and `updated_at`, which this function sets) must stay as it was. On such a row the column means "stopped waiting on him", not his word. Everything that is his word stays
-- his alone, as before: `answer`, `answer_note`, the state `answered` and `answered_at` of a decision or an idea.
-- That he wrote in the project at all since the question was asked is checked by the code (markAnsweredByClaude) —
-- a session cannot take a question back unanswered.
--
-- The function is the one of 012 with that one condition added.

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
         or new.grp is distinct from old.grp or new.sort is distinct from old.sort or new.model is distinct from old.model
         or new.effort is distinct from old.effort then
        raise exception 'Položku zadal Martin — relace smí měnit jen stav a výsledek.' using errcode = 'P0001';
      end if;
      if new.status is distinct from old.status and new.status not in ('open', 'working', 'done') then
        raise exception 'Položku zadal Martin — relace ji nesmí zrušit.' using errcode = 'P0001';
      end if;
    end if;
    if (new.answer is distinct from old.answer and new.answer is not null)
       or (new.answer_note is distinct from old.answer_note and new.answer_note is not null)
       or (new.answered_at is distinct from old.answered_at and new.answered_at is not null
           -- 032: its own question that still waits, and nothing but the time it stopped waiting (no other column
           -- of the row may change in the same update)
           and not (old.kind = 'msg' and old.created_by = 'claude' and old.answered_at is null
                    and old.body->'odpovedi'->0 is not null
                    and (to_jsonb(new) - 'answered_at' - 'updated_at') = (to_jsonb(old) - 'answered_at' - 'updated_at')
                    and exists (select 1 from projects p where p.id = old.project_id and 'token:' || p.slug = actor))) then
      raise exception 'Odpověď smí zapsat jen Martin.' using errcode = 'P0001';
    end if;
    if new.model is distinct from old.model and new.model is not null then
      raise exception 'Model smí zvolit jen Martin.' using errcode = 'P0001';
    end if;
    if new.effort is distinct from old.effort and new.effort is not null then
      raise exception 'Důkladnost smí zvolit jen Martin.' using errcode = 'P0001';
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
    -- the model and effort of a decision / idea belong to the answer; a todo's are its own and stay
    if new.kind in ('decision', 'idea') then
      new.model := null;
      new.effort := null;
    end if;
  end if;

  new.updated_at := clock_timestamp();
  return new;
end $$;
