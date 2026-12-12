-- 014: appearance kept with the account (one user), not only on the device: look (Klasický / Klubovna), light / dark /
-- system, and the app icon. The device copies (cookie kokpit-look, localStorage kokpit-theme) stay as quick copies:
-- Safari caps cookies written by JavaScript at 7 days, so the look used to fall back to Klasický on a phone.
-- {look?, theme?, icon?}: a missing key = not chosen yet (the device copy, or the default). Additive.
alter table settings add column appearance jsonb
  check (appearance is null or (jsonb_typeof(appearance) = 'object' and octet_length(appearance::text) <= 1000));
