-- 034: posts for a social network as items (kind 'post', the Příspěvky tab) — 18. 12. 2026, the owner: "tab FB, kde budou
-- všechny plánovaný příspěvky a čísla".
--
-- A post: body.stav (navrh | ceka | naplanovano | zverejneno), body.sit (the network, "Facebook"), body.text, body.obrazky
-- (assets), body.cas (HH:MM with `due` as the day), body.odkaz (the published post), body.schvaleni (key of the decision
-- the owner approves it with), body.cisla (reach and the like of a published post), body.zmereno, body.poznamka.
-- projects.tabs may name 'prispevky' (one more tab: at most 11).

alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check check (kind in ('decision', 'todo', 'plan', 'event', 'tile', 'log', 'idea', 'msg', 'ticket', 'post'));
create index items_project_posts on items (project_id) where kind = 'post';

alter table projects drop constraint projects_tabs_check;
alter table projects add constraint projects_tabs_check
  check (tabs is null or (cardinality(tabs) <= 11
    and tabs <@ array['ted', 'zpravy', 'ukoly', 'jira', 'prispevky', 'plan', 'navrhy', 'cisla', 'terminy', 'stav', 'zaznam']::text[]));
