-- 028: the agent working in a project — Claude, Codex or another (owner, 10. 12. 2026: a project shows the name of the
-- agent that connected; where it is not known, the wording is generic).
--
-- `projects.agent` = the name the project's client sends with every heartbeat (`POST /api/v1/heartbeat {agent}`),
-- cleaned in src/lib/agent.ts (`cleanAgent`: letters, digits, space and `.-_+`, at most 24 characters; anything else
-- is stored as ""). null = never reported (a client from before this column: read as Claude when the project ever sent
-- a heartbeat, else not known yet); "" = a client that could not tell (worded generically). A heartbeat without the
-- key leaves the value as it is.
alter table projects add column agent text check (agent is null or char_length(agent) <= 24);
