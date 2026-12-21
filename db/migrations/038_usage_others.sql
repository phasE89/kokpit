-- Plan usage of other AI tools (Codex, Gemini CLI) rides in settings.claude_usage beside Claude's (`others`, one figure
-- per tool): the row may grow past the 4000 bytes migration 010 allowed.
alter table settings drop constraint if exists settings_claude_usage_check;
alter table settings add constraint settings_claude_usage_check
  check (claude_usage is null or (jsonb_typeof(claude_usage) = 'object' and octet_length(claude_usage::text) <= 16000));
