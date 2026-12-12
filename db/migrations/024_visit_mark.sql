-- 024: "Od tvé poslední návštěvy" in Přehled (owner's approved idea, 9. 12. 2026). `settings.visit_mark` = the moment
-- the owner last said "Mám přečteno": the block shows what newly waits on him, what Claude finished and Claude's
-- messages after it. One value for the whole installation (phone and computer agree); it moves only on his tap, never
-- on a page load. Null = not set yet: the first load sets it to now and shows nothing.
alter table settings add column visit_mark timestamptz;
update settings set visit_mark = now() where visit_mark is null;

-- A piece of work the owner settled himself ("Vyřízeno", his message or answer: `ceka-na-tebe` → `hotovo`) is not
-- work Claude finished. `settled_at` says so; a new report of the session clears it.
alter table progress add column settled_at timestamptz;
