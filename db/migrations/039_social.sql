-- 039: a social-network desk beside Příspěvky (22. 12. 2026, the owner: "aby jsem tady neměl jen Příspěvky, ale víc
-- karet": messages to the page with our replies, what we wrote into which groups, whom we commented, and who is
-- looking for an opponent). Four item kinds, each with its tab (src/lib/social.ts):
--   thread  — one conversation with the page (tab 'fb'): title = who (a role, never a name or a contact),
--             body.stav (ceka | odpovezeno | uzavreno), body.sit, body.zpravy [{kdo: oni | my, kdy, text}]
--   group   — one group we write into (tab 'skupiny'): title = its name, body.odkaz, body.zeme, body.clenu,
--             body.prispevky [{kdy, text, odkaz, stav: plan | vyslo | smazano, reakce, komentare, poznamka}]
--   comment — one comment of the page under somebody's post (tab 'komentare'): title = whose post,
--             body.kdy, body.odkaz, body.text, body.reakce, body.odpovedi, body.odpoved
--   lead    — somebody in a group looks for an opponent or a tournament (tab 'poptavky'): title = what,
--             body.stav (nove | predano | vyrizeno), body.u_nas, body.kdy, body.skupina, body.text, body.odkaz
-- Tab 'rust' (followers by day and how the posts did) reads the metrics and the posts' numbers: no data of its own.

alter table items drop constraint items_kind_check;
alter table items add constraint items_kind_check
  check (kind in ('decision', 'todo', 'plan', 'event', 'tile', 'log', 'idea', 'msg', 'ticket', 'post', 'thread', 'group', 'comment', 'lead'));
create index items_project_social on items (project_id, kind) where kind in ('thread', 'group', 'comment', 'lead');

alter table projects drop constraint projects_tabs_check;
alter table projects add constraint projects_tabs_check
  check (tabs is null or (cardinality(tabs) <= 16
    and tabs <@ array['ted', 'zpravy', 'ukoly', 'jira', 'prispevky', 'fb', 'skupiny', 'komentare', 'poptavky', 'rust', 'plan', 'navrhy', 'cisla', 'terminy', 'stav', 'zaznam']::text[]));
