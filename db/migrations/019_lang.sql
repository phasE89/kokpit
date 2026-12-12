-- 019: the language of an installation (settings.appearance.lang: "cs" | "en"). A new installation starts in English
-- (or KOKPIT_LANG); one that already has projects was Czech until now and stays Czech.
update settings set appearance = coalesce(appearance, '{}'::jsonb) || '{"lang": "cs"}'::jsonb
 where id = 1 and (appearance is null or not appearance ? 'lang') and exists (select 1 from projects);
