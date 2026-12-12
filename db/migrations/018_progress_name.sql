-- 018: a short, steady name of each piece of work ("Ročníky při přidávání týmu", zakladatel 7. 12. 2026: "chybí mi tam
-- název tasku"). Sent once (`kokpit.py prubeh … --nazev`), kept by later reports. Additive.
alter table progress add column nazev text check (char_length(nazev) between 1 and 80);
