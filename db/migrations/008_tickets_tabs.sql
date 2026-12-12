-- 008: Jira tickets as items (kind 'ticket', the Jira tab) and per-project tabs.
--
-- A ticket mirrors one Jira issue the session reads: body.jira (key), body.stav (rozdelane | review | moje | volne),
-- body.priorita, body.odkaz (https), optional poznamka, pr, zmeneno. Closed (done/dropped) = gone from the tab.
-- projects.tabs: the tabs the project shows; null = the default (all but Jira, Jira only while open tickets exist).
-- Teď is always shown (the app adds it; a hidden tab's address goes to Teď).

alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('decision', 'todo', 'plan', 'event', 'tile', 'log', 'idea', 'msg', 'ticket'));
create index items_project_tickets on items (project_id) where kind = 'ticket';

alter table projects add column tabs text[]
  check (tabs is null or (cardinality(tabs) <= 10
    and tabs <@ array['ted', 'zpravy', 'ukoly', 'jira', 'plan', 'navrhy', 'cisla', 'terminy', 'stav', 'zaznam']::text[]));
