-- 030: a second factor at login (owner, 13. 12. 2026 — a reader of the public repository: "one password without 2FA
-- on a public address"). A code from an authenticator app (TOTP) and one-time recovery codes; docs/bezpecnost.md.
--
-- settings.totp_secret     the app's secret, encrypted (src/lib/auth/totp.ts `seal`); null = the second factor is off
-- settings.totp_pending    a secret being set up, not confirmed by a code yet
-- settings.totp_on_at      since when it is on
-- settings.totp_last_step  the last 30-second step a code was accepted for: a code is good once
-- second_factor_codes      recovery codes as hashes; `used_at` set = spent
-- login_attempts.code_fail the password was right and the code was not: counted by the brake of the second factor
alter table settings
  add column totp_secret    text check (char_length(totp_secret) <= 500),
  add column totp_pending   text check (char_length(totp_pending) <= 500),
  add column totp_on_at     timestamptz,
  add column totp_last_step bigint not null default 0;

create table second_factor_codes (
  id         bigint generated always as identity primary key,
  code_hash  text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  used_at    timestamptz
);

alter table login_attempts add column code_fail boolean not null default false;
create index login_attempts_code_fail on login_attempts (at desc) where code_fail;
