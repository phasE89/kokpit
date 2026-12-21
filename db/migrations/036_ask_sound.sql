-- 036: another sound when something waits on the owner (owner, 20. 12. 2026: "nějaký speciální zvuk, pokud mi pošleš
-- zprávu, na kterou musím reagovat" — a question with quick replies, a new decision, a permission prompt).
--
-- `ask_tone`: which built-in sound (src/lib/sound.ts ASK_TONES); `ask_sound*`: his own file instead of it, as in 035.
alter table settings
  add column ask_tone text not null default 'zvonek' check (ask_tone in ('zvonek', 'tukani', 'pipnuti')),
  add column ask_sound bytea check (octet_length(ask_sound) between 1 and 1048576),
  add column ask_sound_type text check (ask_sound_type in ('audio/wav', 'audio/mpeg', 'audio/ogg')),
  add column ask_sound_hash text check (ask_sound_hash ~ '^[0-9a-f]{16}$'),
  add constraint settings_ask_sound_whole check ((ask_sound is null) = (ask_sound_type is null) and (ask_sound is null) = (ask_sound_hash is null));
