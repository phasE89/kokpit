-- 035: a sound when a new message comes (owner, 20. 12. 2026: the sound his terminal played when Claude finished
-- should play in Kokpit whenever a message comes to any of his projects).
--
-- `sound*`: the owner's own sound file (WAV, MP3 or OGG, ≤ 1 MB, src/lib/sound.ts), served only to him (/media/zvuk);
-- null = the built-in chime. On or off is each device's own choice (the loudspeaker button, kept in the browser);
-- a device that has not chosen sounds only when there is a file here.
alter table settings
  add column sound bytea check (octet_length(sound) between 1 and 1048576),
  add column sound_type text check (sound_type in ('audio/wav', 'audio/mpeg', 'audio/ogg')),
  add column sound_hash text check (sound_hash ~ '^[0-9a-f]{16}$'),
  add constraint settings_sound_whole check ((sound is null) = (sound_type is null) and (sound is null) = (sound_hash is null));
