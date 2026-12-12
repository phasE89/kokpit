-- 010: Claude plan usage (the 5-hour and the weekly limit) for the left panel. client/kokpit.py measures it on Martin's
-- computer and sends it with any project's token (POST /api/v1/usage); the figure is shared by the whole Kokpit, so it
-- lives in the one settings row: {five_hour, week, account, source, measured_at, received_at, accounts}.
-- `account` / `accounts` are short neutral fingerprints, never an e-mail or a token (docs/bezpecnost.md).
alter table settings add column claude_usage jsonb
  check (claude_usage is null or (jsonb_typeof(claude_usage) = 'object' and octet_length(claude_usage::text) <= 4000));
