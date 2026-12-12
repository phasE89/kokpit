-- 021: Kokpit as one of its own projects. Every installation has one project marked is_self ("Kokpit"): the channel
-- to the Claude working in Kokpit's own folder — the owner writes there what to change in Kokpit (look, cards, fixes,
-- updates) and that session does it in the code. Made by the app on first load (lib/data/self.ts), removable like any
-- project. A connect request from Kokpit's folder (`self`) gives its token to that project instead of making a new one.
alter table projects add column is_self boolean not null default false;
create unique index projects_one_self on projects (is_self) where is_self;
alter table connect_requests add column self boolean not null default false;
