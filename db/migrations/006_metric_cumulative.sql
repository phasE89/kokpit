-- 006: a metric can say it is a running total (teams, coaches, matches …). Only those get the daily increments of
-- the Čísla tab (increment = value on a day − value the day before). Levels (visits per day, queue length) stay
-- false. Sent as `cumulative` in PUT /metrics; a request that leaves it out keeps the stored flag.

alter table metrics add column cumulative boolean not null default false;
