-- 009: Jira tickets on Teď (Martin's choice per project; default off). On, Teď shows a separate "Jira" panel with the
-- open tickets by state — never inside "Čeká na tebe", and no push notifications because of it.
alter table projects add column now_tickets boolean not null default false;
