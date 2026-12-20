-- 033: a permission prompt that may not be allowed from afar no longer stays unseen. The hook (`kokpit.py permit`)
-- decides on the owner's computer that a prompt is for the terminal only (a command that looks like it holds a
-- secret, `rm` through a variable, `git push` …). Until now it then said nothing, and the owner — away from the
-- computer — never learnt that the session waits. Now it files such a prompt too, with `terminal` = why: the page
-- shows it with one button, "Zamítnout". A deny is safe from anywhere; an allow can never be stored for such a row.
alter table permit_requests add column terminal text
  check (terminal in ('secret', 'hidden', 'long', 'sensitive', 'local', 'rm', 'other'));
alter table permit_requests add constraint permit_terminal_never_allowed
  check (terminal is null or answer is distinct from 'allow');
