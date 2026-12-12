-- 007: push notifications (web push to Martin's devices).
--
-- push_subscriptions: one row per device that turned notifications on (endpoint + keys from the browser's
-- PushSubscription). Only Martin's session writes them (/push/odber); a project token never reaches them.
-- visible_until: the device has Kokpit open and visible until then (it pings while visible) — nothing is sent to it.
-- push_throttle: at most one notification per device and project in 2 minutes; what comes in between is counted
-- (held) and goes out with the next one as „N nové věci“.
-- projects.push: Martin's switch per project (for all devices), default on.

create table push_subscriptions (
  id             uuid primary key default gen_random_uuid(),
  endpoint       text not null unique check (char_length(endpoint) between 10 and 1000),
  p256dh         text not null check (char_length(p256dh) between 20 and 200),
  auth           text not null check (char_length(auth) between 8 and 100),
  label          text not null default '' check (char_length(label) <= 80),
  created_at     timestamptz not null default now(),
  last_sent_at   timestamptz,
  visible_until  timestamptz
);

create table push_throttle (
  subscription_id uuid not null references push_subscriptions(id) on delete cascade,
  project_id      uuid not null references projects(id) on delete cascade,
  last_at         timestamptz not null,
  held            int not null default 0 check (held >= 0),
  primary key (subscription_id, project_id)
);

alter table projects add column push boolean not null default true;
